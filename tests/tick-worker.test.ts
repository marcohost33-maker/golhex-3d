// ROADMAP-#6 "Web Worker fuer den Tick-Loop": the worker-side handler must
// reproduce the main-thread TickEngine bit for bit (R3 within one engine),
// transfer its frame buffers, reuse recycled buffers, and fail closed on every
// malformed message without touching its state.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { fvmStateHash } from '../src/replay/event-log.js';
import { instanceFrameHash, referenceTickInit } from '../src/object/instance-evidence.js';
import {
  MAX_STEPS_PER_ADVANCE, TICK_PROTOCOL, TickEngine, createTickHandler,
  type TickFrame, type TickInit, type TickReply,
} from '../src/worker/tick-engine.js';

type Request = Record<string, unknown>;

class WorkerClient {
  private readonly worker = new Worker(new URL('./support/node-tick-worker.js', import.meta.url));
  private readonly queue: TickReply[] = [];
  private waiting: ((reply: TickReply) => void) | null = null;

  constructor() {
    this.worker.on('message', (reply: TickReply) => {
      if (this.waiting) { const w = this.waiting; this.waiting = null; w(reply); } else this.queue.push(reply);
    });
  }

  request(message: Request, transfer: ArrayBuffer[] = []): Promise<TickReply> {
    this.worker.postMessage(message, transfer);
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve) => { this.waiting = resolve; });
  }

  post(message: Request, transfer: ArrayBuffer[] = []): void {
    this.worker.postMessage(message, transfer);
  }

  close(): Promise<number> {
    return this.worker.terminate();
  }
}

function assertSameFrame(actual: TickFrame, expected: TickFrame, label: string): void {
  assert.equal(actual.tick, expected.tick, label);
  assert.ok(actual.field instanceof Float64Array && actual.matrices instanceof Float32Array && actual.colors instanceof Float32Array, label);
  assert.deepEqual(Buffer.from(actual.field.buffer), Buffer.from(expected.field.buffer), `${label}: field`);
  assert.deepEqual(Buffer.from(actual.matrices.buffer), Buffer.from(expected.matrices.buffer), `${label}: matrices`);
  assert.deepEqual(Buffer.from(actual.colors.buffer), Buffer.from(expected.colors.buffer), `${label}: colors`);
}

function asFrame(reply: TickReply): TickFrame {
  assert.equal(reply.type, 'frame', reply.type === 'error' ? reply.message : '');
  return reply as TickFrame;
}

function smallInit(overrides: Partial<TickInit> = {}): TickInit {
  return {
    width: 3, height: 2, edgeLength: 1, layerHeight: 1, diffusivity: 1, dt: 0.25,
    heights: Float64Array.from([1, 0, 4, 2, 0.5, 3]), colorDomain: { min: 0, max: 4 }, ...overrides,
  };
}

test('worker thread reproduces the main-thread engine bit for bit (field, matrices, colours)', async () => {
  const reference = new TickEngine(referenceTickInit());
  const client = new WorkerClient();
  try {
    const heights = referenceTickInit().heights;
    const init = { type: 'init', protocol: TICK_PROTOCOL, init: { ...referenceTickInit(), heights } };
    const first = asFrame(await client.request(init, [heights.buffer as ArrayBuffer]));
    assert.equal(heights.byteLength, 0, 'the init heights buffer was transferred, not copied');
    assertSameFrame(first, reference.frame(), 'tick 0');
    for (const steps of [1, 9, 90, 900]) {
      const frame = asFrame(await client.request({ type: 'advance', protocol: TICK_PROTOCOL, steps }));
      const expected = reference.advance(steps);
      assertSameFrame(frame, expected, `tick ${expected.tick}`);
    }
    // The pinned evidence hashes, recomputed from the frames that crossed the thread boundary.
    const last = reference.frame();
    assert.equal(fvmStateHash(last.field, reference.shape), '29875af6009d94876dcd2399337c80641f32511db35069457faa95409f621e1d');
    assert.equal(instanceFrameHash(last, 144), '4798297298b189976e44a85bdc0279aa6208ba7d10dabdfd53e23cffe49bb9e1');
  } finally {
    await client.close();
  }
});

test('frames are transferred (zero copy) and recycled buffers are reused with identical output', async () => {
  const posted: { reply: TickReply; transfer: ArrayBuffer[] }[] = [];
  const handle = createTickHandler((reply, transfer) => posted.push({ reply, transfer }));
  handle({ type: 'init', protocol: TICK_PROTOCOL, init: smallInit() });
  const f0 = asFrame(posted[0]!.reply);
  assert.deepEqual(posted[0]!.transfer, [f0.field.buffer, f0.matrices.buffer, f0.colors.buffer]);

  // Engine-level: a recycled buffer object is the one the next frame is written into.
  const fresh = new TickEngine(smallInit());
  const reused = new TickEngine(smallInit());
  const a1 = reused.advance(1);
  reused.recycle(a1.matrices, a1.colors);
  const a2 = reused.advance(1);
  assert.equal(a2.matrices, a1.matrices, 'recycled matrices buffer reused');
  assert.equal(a2.colors, a1.colors, 'recycled colors buffer reused');
  fresh.advance(1);
  assertSameFrame(a2, fresh.advance(1), 'recycled vs fresh');
  // Spares are consumed once; the next frame allocates again.
  assert.notEqual(reused.advance(1).matrices, a1.matrices);
});

test('the engine owns a private copy of the initial heights', () => {
  const init = smallInit();
  const engine = new TickEngine(init);
  const before = engine.frame();
  init.heights.fill(7);
  assertSameFrame(engine.frame(), before, 'caller mutation after init');
});

test('malformed messages get an error reply and leave the engine untouched', () => {
  const replies: TickReply[] = [];
  const handle = createTickHandler((reply) => replies.push(reply));
  const errorFor = (message: unknown): string => {
    const count = replies.length;
    handle(message);
    assert.equal(replies.length, count + 1);
    const reply = replies[count]!;
    assert.equal(reply.type, 'error', JSON.stringify(message));
    return (reply as { message: string }).message;
  };

  assert.match(errorFor({ type: 'advance', protocol: TICK_PROTOCOL, steps: 1 }), /before a successful init/);
  assert.match(errorFor({ type: 'init', init: smallInit() }), /protocol/);
  assert.match(errorFor(null), /protocol/);
  assert.match(errorFor({ type: 'warp', protocol: TICK_PROTOCOL }), /unknown message type/);
  const badInits: [Partial<TickInit>, RegExp][] = [
    [{ dt: 0.31 }, /stability bound/],
    [{ dt: Number.NaN }, /finite/],
    [{ diffusivity: -1 }, />= 0|finite/],
    [{ heights: Float64Array.from([1, 0, 4, 2, 0.5, Number.NaN]) }, /finite/],
    [{ heights: Float64Array.from([1, 0, 4, 2, 0.5, -3]) }, />= 0/],
    [{ heights: new Float64Array(5) }, /length/],
    [{ heights: [1, 0, 4, 2, 0.5, 3] as unknown as Float64Array }, /Float64Array/],
    [{ heights: Float64Array.from([1e39, 0, 0, 0, 0, 0]) }, /float32/],
    [{ colorDomain: { min: 2, max: 2 } }, /colour domain/],
    [{ width: 0 }, /width/],
    [{ width: 1.5 }, /width/],
    [{ edgeLength: -1 }, /edgeLength/],
  ];
  for (const [override, pattern] of badInits) {
    assert.match(errorFor({ type: 'init', protocol: TICK_PROTOCOL, init: smallInit(override) }), pattern, JSON.stringify(override));
  }

  handle({ type: 'init', protocol: TICK_PROTOCOL, init: smallInit() });
  assert.equal(replies.at(-1)!.type, 'frame');
  for (const steps of [0, -1, 1.5, Number.NaN, MAX_STEPS_PER_ADVANCE + 1, '3']) {
    assert.match(errorFor({ type: 'advance', protocol: TICK_PROTOCOL, steps }), /steps must be/);
  }
  assert.match(errorFor({ type: 'recycle', protocol: TICK_PROTOCOL, matrices: new Float32Array(5), colors: new Float32Array(18) }), /matrices/);
  assert.match(errorFor({ type: 'recycle', protocol: TICK_PROTOCOL, matrices: new Float32Array(96), colors: new Float64Array(18) }), /colors/);

  // State untouched by all of the above: the next advance is exactly tick 1 of a fresh engine.
  handle({ type: 'advance', protocol: TICK_PROTOCOL, steps: 1 });
  const reference = new TickEngine(smallInit());
  assertSameFrame(asFrame(replies.at(-1)!), reference.advance(1), 'after rejected messages');

  // A failed re-init drops the engine instead of leaving stale state behind an error.
  errorFor({ type: 'init', protocol: TICK_PROTOCOL, init: smallInit({ dt: 1 }) });
  assert.match(errorFor({ type: 'advance', protocol: TICK_PROTOCOL, steps: 1 }), /before a successful init/);
});

test('work per advance is bounded by cell-steps, not only by steps', () => {
  const width = 512;
  const height = 256;
  const engine = new TickEngine({
    width, height, edgeLength: 1, layerHeight: 1, diffusivity: 1, dt: 0.25,
    heights: new Float64Array(width * height), colorDomain: { min: 0, max: 1 },
  });
  assert.throws(() => engine.advance(100), /cell-steps/);
  assert.equal(engine.tick, 0);
});

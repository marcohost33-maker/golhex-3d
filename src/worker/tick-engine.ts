// Tick loop for the L1 viewer (ROADMAP-#6 "Web Worker fuer den Tick-Loop").
//
// The same TickEngine runs on the main thread (reference) and inside a Web
// Worker / Node worker thread (createTickHandler). The worker owns the state;
// the main thread only receives frames: the field, the instance matrices and
// the instance colours, as transferable buffers (zero copy). A renderer may
// hand spent frame buffers back ('recycle') so steady-state ticks allocate no
// new instance buffers.
//
// Dynamics: the verified FVM diffusion (src/core/fvm.ts, ROADMAP-#8) on one
// planar layer, explicit step under the exact CFL/maximum-principle predicate.
// It is NOT the golhex CA/rval engine: simulation.ts::step() stays PLACEHOLDER
// until ROADMAP-#5 passes (Issue #22). Nothing here claims golhex parity.
//
// Browser-safe: no node:* imports, no DOM types. Every message is validated and
// the handler fails closed with an 'error' reply instead of guessing.
import { diffusionStep, maxStableTimeStep, type DiffusionParameters } from '../core/fvm.js';
import { validateShape, type GridShape } from '../hex/grid.js';
import {
  COLOR_STRIDE, MATRIX_STRIDE, createInstanceLayout, validateColorDomain, writeInstanceColors, writeInstanceMatrices,
  type ColorDomain, type InstanceLayout,
} from '../object/instances.js';

export const TICK_PROTOCOL = 'golhex-tick-protocol-v1' as const;
/** Steps per 'advance' message; keeps one message's latency bounded. */
export const MAX_STEPS_PER_ADVANCE = 10_000;
/** Cell-steps per 'advance' message (same order as MAX_REPLAY_WORK). */
export const MAX_WORK_PER_ADVANCE = 10_000_000;

export interface TickInit {
  readonly width: number;
  readonly height: number;
  /** Hexagon circumradius, shared by the FVM geometry and the instances. */
  readonly edgeLength: number;
  /** Prism height of the FVM cell (enters the CFL bound through c_z). */
  readonly layerHeight: number;
  readonly diffusivity: number;
  readonly dt: number;
  /** Initial field = column heights, length width*height, finite and >= 0. */
  readonly heights: Float64Array;
  readonly colorDomain: ColorDomain;
}

export interface TickFrame {
  readonly tick: number;
  readonly field: Float64Array;
  readonly matrices: Float32Array;
  readonly colors: Float32Array;
}

/**
 * Optional correlation id (safe integer >= 0). Every reply to a request that
 * carried an id echoes it, errors included, so a client that pipelines
 * requests can tell which one failed. 'recycle' replies only on error.
 */
interface Correlated { readonly id?: number }

export type TickRequest =
  | ({ readonly type: 'init'; readonly protocol: typeof TICK_PROTOCOL; readonly init: TickInit } & Correlated)
  | ({ readonly type: 'advance'; readonly protocol: typeof TICK_PROTOCOL; readonly steps: number } & Correlated)
  | ({ readonly type: 'recycle'; readonly protocol: typeof TICK_PROTOCOL; readonly matrices: Float32Array; readonly colors: Float32Array } & Correlated);

export type TickReply =
  | ({ readonly type: 'frame'; readonly protocol: typeof TICK_PROTOCOL } & TickFrame & Correlated)
  | ({ readonly type: 'error'; readonly protocol: typeof TICK_PROTOCOL; readonly message: string } & Correlated);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function finiteNumber(name: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`);
  return value;
}

function validateInit(init: unknown): TickInit {
  if (!isRecord(init)) throw new TypeError('init must be an object');
  const width = finiteNumber('width', init['width']);
  const height = finiteNumber('height', init['height']);
  const shape: GridShape = { width, height, depth: 1 };
  validateShape(shape);
  const edgeLength = finiteNumber('edgeLength', init['edgeLength']);
  const layerHeight = finiteNumber('layerHeight', init['layerHeight']);
  const diffusivity = finiteNumber('diffusivity', init['diffusivity']);
  const dt = finiteNumber('dt', init['dt']);
  const given = init['heights'];
  if (!(given instanceof Float64Array)) throw new TypeError('heights must be a Float64Array');
  // Copy FIRST, then validate the copy: a SharedArrayBuffer-backed array could
  // be rewritten by another thread between a check and a later copy (TOCTOU).
  // `new Float64Array(typedArray)` reads the internal slots, so neither an
  // overridden slice/iterator/length of a subclass nor a shared buffer can make
  // the validated values differ from the stored ones.
  const heights = new Float64Array(given);
  if (heights.length !== width * height) throw new RangeError('heights must be a Float64Array of length width*height');
  for (const value of heights) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError('heights must be finite and >= 0');
  }
  const domain = init['colorDomain'];
  if (!isRecord(domain)) throw new TypeError('colorDomain must be an object');
  const colorDomain = { min: finiteNumber('colorDomain.min', domain['min']), max: finiteNumber('colorDomain.max', domain['max']) };
  validateColorDomain(colorDomain);
  if (!(diffusivity >= 0) || !(dt >= 0)) throw new RangeError('diffusivity and dt must be >= 0');
  // Same exact predicate as diffusionStep, checked once up front so a bad init
  // is refused before any frame exists.
  const bound = maxStableTimeStep({ edgeLength, height: layerHeight }, diffusivity);
  if (!(dt <= bound)) throw new RangeError(`dt exceeds explicit diffusion stability bound: ${dt} > ${bound}`);
  return { width, height, edgeLength, layerHeight, diffusivity, dt, heights, colorDomain };
}

export class TickEngine {
  readonly shape: GridShape;
  private readonly parameters: DiffusionParameters;
  private readonly layout: InstanceLayout;
  private readonly colorDomain: ColorDomain;
  private field: Float64Array;
  private tickCount = 0;
  private spareMatrices: Float32Array | null = null;
  private spareColors: Float32Array | null = null;

  constructor(init: TickInit) {
    const valid = validateInit(init);
    this.shape = Object.freeze({ width: valid.width, height: valid.height, depth: 1 });
    this.parameters = Object.freeze({
      edgeLength: valid.edgeLength, height: valid.layerHeight, diffusivity: valid.diffusivity, dt: valid.dt,
    });
    this.layout = createInstanceLayout(this.shape, valid.edgeLength);
    this.colorDomain = valid.colorDomain;
    this.field = valid.heights; // already a private, validated copy (validateInit)
    // Fail closed at init if the initial field cannot be rendered (float32 overflow).
    this.frame();
  }

  get tick(): number {
    return this.tickCount;
  }

  private get cells(): number {
    return this.shape.width * this.shape.height;
  }

  /**
   * Advances the field by `steps` explicit diffusion steps, all-or-nothing:
   * the new state is committed only after `deliver` returned. If delivery
   * throws (e.g. postMessage refuses the transfer), the engine stays at the
   * old tick, so a client never misses a tick it was not told about.
   */
  advance(steps: number, deliver: (frame: TickFrame) => void = () => undefined): TickFrame {
    if (!Number.isSafeInteger(steps) || steps < 1 || steps > MAX_STEPS_PER_ADVANCE) {
      throw new RangeError(`steps must be an integer in [1, ${MAX_STEPS_PER_ADVANCE}]`);
    }
    if (steps * this.cells > MAX_WORK_PER_ADVANCE) {
      throw new RangeError(`advance exceeds ${MAX_WORK_PER_ADVANCE} cell-steps`);
    }
    let next = this.field;
    for (let s = 0; s < steps; s += 1) next = diffusionStep(next, this.shape, this.parameters);
    const frame = { ...this.frameOf(next), tick: this.tickCount + steps }; // may throw: nothing committed
    deliver(frame); // may throw: nothing committed
    this.field = next;
    this.tickCount += steps;
    return frame;
  }

  /** The current state as a frame, without advancing. */
  frame(): TickFrame {
    return { ...this.frameOf(this.field), tick: this.tickCount };
  }

  /**
   * Accepts spent frame buffers for reuse. Each must own its whole, unshared
   * ArrayBuffer and the two must differ: the next frame transfers both
   * buffers, and a view into a larger buffer, two views of one buffer
   * (duplicate transferable, probe P2) or a SharedArrayBuffer (not
   * transferable) would make that transfer fail.
   */
  recycle(matrices: Float32Array, colors: Float32Array): void {
    // Owning the WHOLE buffer (byteLength = length * 4) already implies
    // byteOffset 0, and since 16n != 3n the two arrays cannot own the same
    // buffer; mutation probe 2026-11-09 showed both extra checks equivalent.
    const owned = (view: Float32Array, length: number): boolean =>
      view instanceof Float32Array && view.length === length
      && view.buffer instanceof ArrayBuffer && view.buffer.byteLength === length * 4;
    if (!owned(matrices, this.cells * MATRIX_STRIDE)) {
      throw new RangeError('recycled matrices must be a Float32Array of the frame length owning its whole ArrayBuffer');
    }
    if (!owned(colors, this.cells * COLOR_STRIDE)) {
      throw new RangeError('recycled colors must be a Float32Array of the frame length owning its whole ArrayBuffer');
    }
    this.spareMatrices = matrices;
    this.spareColors = colors;
  }

  private frameOf(field: Float64Array): Omit<TickFrame, 'tick'> {
    // Take the spares and clear them BEFORE writing (Issue #39 F1): on the main
    // thread a caller may detach a recycled buffer after recycle() (e.g. by
    // transferring it elsewhere). A detached view has length 0; it is dropped
    // and a fresh buffer is allocated instead of blocking the engine for good.
    const spareM = this.spareMatrices;
    const spareC = this.spareColors;
    this.spareMatrices = null;
    this.spareColors = null;
    const matrices = spareM !== null && spareM.length === this.cells * MATRIX_STRIDE ? spareM : new Float32Array(this.cells * MATRIX_STRIDE);
    const colors = spareC !== null && spareC.length === this.cells * COLOR_STRIDE ? spareC : new Float32Array(this.cells * COLOR_STRIDE);
    writeInstanceMatrices(field, this.layout, matrices);
    writeInstanceColors(field, this.colorDomain, colors);
    return { field: field.slice(), matrices, colors };
  }
}

/** Posts a reply; `transfer` lists the ArrayBuffers handed over (zero copy). */
export type PostReply = (reply: TickReply, transfer: ArrayBuffer[]) => void;

function frameReply(frame: TickFrame, post: PostReply, id: number | undefined): void {
  post(
    { type: 'frame', protocol: TICK_PROTOCOL, ...(id === undefined ? {} : { id }), ...frame },
    [frame.field.buffer as ArrayBuffer, frame.matrices.buffer as ArrayBuffer, frame.colors.buffer as ArrayBuffer],
  );
}

function requestId(data: Record<string, unknown>): number | undefined {
  const id = data['id'];
  if (id === undefined) return undefined;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) throw new RangeError('id must be a safe integer >= 0');
  return id;
}

/**
 * Message handler for a worker scope. 'init' replies with the tick-0 frame,
 * 'advance' with the new frame, 'recycle' silently (or with an error). Any
 * malformed message gets an 'error' reply and leaves the engine untouched;
 * a failed 'init' drops the previous engine (no stale state behind an error).
 */
export function createTickHandler(post: PostReply): (data: unknown) => void {
  let engine: TickEngine | null = null;
  return (data: unknown): void => {
    let id: number | undefined;
    try {
      if (!isRecord(data)) throw new TypeError(`expected protocol ${TICK_PROTOCOL}`);
      // The id is read before the protocol check so that a wrong-protocol error
      // still echoes it (Issue #39 F2). An invalid id itself is reported without one.
      id = requestId(data);
      if (data['protocol'] !== TICK_PROTOCOL) throw new TypeError(`expected protocol ${TICK_PROTOCOL}`);
      switch (data['type']) {
        case 'init': {
          engine = null;
          const created = new TickEngine(data['init'] as TickInit);
          frameReply(created.frame(), post, id);
          engine = created; // only an engine whose tick-0 frame was delivered becomes current
          return;
        }
        case 'advance': {
          if (engine === null) throw new Error('advance before a successful init');
          engine.advance(data['steps'] as number, (frame) => frameReply(frame, post, id));
          return;
        }
        case 'recycle':
          if (engine === null) throw new Error('recycle before a successful init');
          engine.recycle(data['matrices'] as Float32Array, data['colors'] as Float32Array);
          return;
        default:
          throw new TypeError(`unknown message type ${String(data['type'])}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      post({ type: 'error', protocol: TICK_PROTOCOL, ...(id === undefined ? {} : { id }), message }, []);
    }
  };
}

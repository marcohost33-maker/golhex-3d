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

export type TickRequest =
  | { readonly type: 'init'; readonly protocol: typeof TICK_PROTOCOL; readonly init: TickInit }
  | { readonly type: 'advance'; readonly protocol: typeof TICK_PROTOCOL; readonly steps: number }
  | { readonly type: 'recycle'; readonly protocol: typeof TICK_PROTOCOL; readonly matrices: Float32Array; readonly colors: Float32Array };

export type TickReply =
  | ({ readonly type: 'frame'; readonly protocol: typeof TICK_PROTOCOL } & TickFrame)
  | { readonly type: 'error'; readonly protocol: typeof TICK_PROTOCOL; readonly message: string };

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
  const heights = init['heights'];
  if (!(heights instanceof Float64Array) || heights.length !== width * height) {
    throw new RangeError('heights must be a Float64Array of length width*height');
  }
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
    this.field = valid.heights.slice(); // own copy: the caller's buffer may be transferred or reused
    // Fail closed at init if the initial field cannot be rendered (float32 overflow).
    this.frame();
  }

  get tick(): number {
    return this.tickCount;
  }

  private get cells(): number {
    return this.shape.width * this.shape.height;
  }

  /** Advances the field by `steps` explicit diffusion steps (all-or-nothing). */
  advance(steps: number): TickFrame {
    if (!Number.isSafeInteger(steps) || steps < 1 || steps > MAX_STEPS_PER_ADVANCE) {
      throw new RangeError(`steps must be an integer in [1, ${MAX_STEPS_PER_ADVANCE}]`);
    }
    if (steps * this.cells > MAX_WORK_PER_ADVANCE) {
      throw new RangeError(`advance exceeds ${MAX_WORK_PER_ADVANCE} cell-steps`);
    }
    let next = this.field;
    for (let s = 0; s < steps; s += 1) next = diffusionStep(next, this.shape, this.parameters);
    const frame = this.frameOf(next); // may throw (float32 overflow): state stays at the old tick
    this.field = next;
    this.tickCount += steps;
    return { ...frame, tick: this.tickCount };
  }

  /** The current state as a frame, without advancing. */
  frame(): TickFrame {
    return { ...this.frameOf(this.field), tick: this.tickCount };
  }

  /** Accepts spent frame buffers for reuse; wrong sizes are refused. */
  recycle(matrices: Float32Array, colors: Float32Array): void {
    if (!(matrices instanceof Float32Array) || matrices.length !== this.cells * MATRIX_STRIDE) {
      throw new RangeError('recycled matrices have the wrong type or length');
    }
    if (!(colors instanceof Float32Array) || colors.length !== this.cells * COLOR_STRIDE) {
      throw new RangeError('recycled colors have the wrong type or length');
    }
    this.spareMatrices = matrices;
    this.spareColors = colors;
  }

  private frameOf(field: Float64Array): Omit<TickFrame, 'tick'> {
    const matrices = this.spareMatrices ?? new Float32Array(this.cells * MATRIX_STRIDE);
    const colors = this.spareColors ?? new Float32Array(this.cells * COLOR_STRIDE);
    writeInstanceMatrices(field, this.layout, matrices);
    writeInstanceColors(field, this.colorDomain, colors);
    this.spareMatrices = null;
    this.spareColors = null;
    return { field: field.slice(), matrices, colors };
  }
}

/** Posts a reply; `transfer` lists the ArrayBuffers handed over (zero copy). */
export type PostReply = (reply: TickReply, transfer: ArrayBuffer[]) => void;

function frameReply(frame: TickFrame, post: PostReply): void {
  post(
    { type: 'frame', protocol: TICK_PROTOCOL, ...frame },
    [frame.field.buffer as ArrayBuffer, frame.matrices.buffer as ArrayBuffer, frame.colors.buffer as ArrayBuffer],
  );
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
    try {
      if (!isRecord(data) || data['protocol'] !== TICK_PROTOCOL) throw new TypeError(`expected protocol ${TICK_PROTOCOL}`);
      switch (data['type']) {
        case 'init':
          engine = null;
          engine = new TickEngine(data['init'] as TickInit);
          frameReply(engine.frame(), post);
          return;
        case 'advance':
          if (engine === null) throw new Error('advance before a successful init');
          frameReply(engine.advance(data['steps'] as number), post);
          return;
        case 'recycle':
          if (engine === null) throw new Error('recycle before a successful init');
          engine.recycle(data['matrices'] as Float32Array, data['colors'] as Float32Array);
          return;
        default:
          throw new TypeError(`unknown message type ${String(data['type'])}`);
      }
    } catch (error) {
      post({ type: 'error', protocol: TICK_PROTOCOL, message: error instanceof Error ? error.message : String(error) }, []);
    }
  };
}

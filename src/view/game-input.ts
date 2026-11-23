// Playable file v0.1.0: input timing for game/app.ts, DOM-free so node:test can drive it.
//
// TempoClock (Codex P2 on PR #45 at 2dd1fa0): the loop used to reset `lastTickAt = now` on
// every tick. A frame that arrives slightly after the deadline then loses the remainder, and
// timestamp rounding makes the next frame miss the threshold: ideal 60 Hz frames for 10 s
// gave 204 ticks at 30/s and 397 at 60/s. The clock now counts steps against a fixed anchor,
// steps_due(now) = floor((now - anchor) * tempo / 1000) + 1, so no remainder is lost.
// Catch-up is bounded to MAX_FRAMES_BEHIND frames' worth of steps; a longer stall (busy
// engine, background tab) re-anchors instead of replaying the backlog.
//
// PointerGate (Codex P2 on PR #45): a second touch joining a gesture (pinch zoom with one
// finger still) must not leave the first finger's stroke eligible for a tap toggle. Once a
// second pointer is down, no stroke may start or finish until every pointer is up.

export interface TempoClock {
  /** Forget the anchor; the next take() starts a new cadence with one immediate step. */
  reset(): void;
  /** Steps to advance at frame time `now` (ms) for `tempo` steps per second. */
  take(now: number, tempo: number): number;
}

export const MAX_FRAMES_BEHIND = 2;
// floor() of an exact multiple can land one below under binary rounding (k * 1000/60 * 60/1000).
const ROUNDING_SLACK = 1e-6;

export function createTempoClock(): TempoClock {
  let anchor: number | null = null;
  let anchorTempo = 0;
  let done = 0;
  return {
    reset() { anchor = null; },
    take(now, tempo) {
      if (!(tempo > 0) || !Number.isFinite(now)) return 0;
      if (anchor === null || tempo !== anchorTempo || now < anchor) {
        anchor = now;
        anchorTempo = tempo;
        done = 0;
      }
      const due = Math.floor(((now - anchor) * tempo) / 1000 + ROUNDING_SLACK) + 1;
      const owed = due - done;
      if (owed <= 0) return 0;
      const cap = Math.max(1, Math.ceil(tempo / 60)) * MAX_FRAMES_BEHIND;
      if (owed > cap) {
        anchor = now;
        done = 1;
        return cap;
      }
      done = due;
      return owed;
    },
  };
}

export interface PointerGate {
  /** Register a pointer; true only if it is the sole pointer of a fresh gesture. */
  down(id: number): boolean;
  /** Pointer released or cancelled anywhere; the gesture ends when none is left. */
  up(id: number): void;
}

export function createPointerGate(): PointerGate {
  const active = new Set<number>();
  let multi = false;
  return {
    down(id) {
      active.add(id);
      if (active.size > 1) multi = true;
      return !multi;
    },
    up(id) {
      active.delete(id);
      if (active.size === 0) multi = false;
    },
  };
}

// Board start (Codex P2 on PR #45 at 0fa0976): startCa() used to await the init reply and only
// then post a separate random request. A clear or an edit the user triggered in between was
// queued before that random request, so the worker ran init -> clear -> random and the board
// came back full despite "Feld geleert". The new board and its random fill now travel in ONE
// init message (the worker applies both or neither), so every later user request lands after
// the complete start and nothing posted afterwards is overwritten by an earlier start.
export const START_DENSITY = 0.3;

export interface CaStart {
  readonly profileId: string;
  readonly rows: number;
  readonly cols: number;
  /** Seed of the random fill, or null for an empty board. */
  readonly seed: number | null;
}

export type CaSend = (message: Record<string, unknown>) => Promise<unknown>;

/** The single init request of a board start (DOM-free, so node:test can drive the ordering). */
export function caStartMessage(start: CaStart): Record<string, unknown> {
  return {
    type: 'init', profileId: start.profileId, rows: start.rows, cols: start.cols,
    ...(start.seed === null ? {} : { random: { seed: start.seed, density: START_DENSITY } }),
  };
}

/** Starts a board with exactly one request; resolves when its frame arrived. */
export async function startCaBoard(send: CaSend, start: CaStart): Promise<void> {
  await send(caStartMessage(start));
}

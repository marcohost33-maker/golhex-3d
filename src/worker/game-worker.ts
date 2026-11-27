// Web Worker entry of the playable file: one worker, three engines, routed by protocol.
//   golhex-ca-protocol-v1    -> ca-engine.ts   (HexGol rules, parity-gated)
//   golhex-tick-protocol-v1  -> tick-engine.ts (verified FVM diffusion, unchanged)
//   golhex-water-protocol-v1 -> water-engine.ts (HexGol water, parity-gated, opt-in adapter)
// Typed structurally (no DOM lib, no node:*), like tick-worker.ts.
import { createGameHandler } from './game-handler.js';

interface DedicatedScope {
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
  addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void;
}

const scope = globalThis as unknown as DedicatedScope;
const handle = createGameHandler((reply, transfer) => scope.postMessage(reply, transfer));
scope.addEventListener('message', (event) => handle(event.data));

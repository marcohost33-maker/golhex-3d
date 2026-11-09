// Browser Web Worker entry for the L1 tick loop (ROADMAP-#6):
//   new Worker(new URL('./tick-worker.js', import.meta.url), { type: 'module' })
// The scope is typed structurally so this file compiles without the DOM lib
// and stays free of node:* imports. All logic lives in tick-engine.ts, which
// the Node test drives through worker_threads with the identical handler.
import { createTickHandler } from './tick-engine.js';

interface DedicatedScope {
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
  addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void;
}

const scope = globalThis as unknown as DedicatedScope;
const handle = createTickHandler((reply, transfer) => scope.postMessage(reply, transfer));
scope.addEventListener('message', (event) => handle(event.data));

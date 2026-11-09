// Node worker_threads host for the tick handler (test support, not a test).
// Same handler as the browser entry src/worker/tick-worker.ts; only the
// transport differs (parentPort instead of the dedicated worker scope).
import { parentPort } from 'node:worker_threads';
import { createTickHandler } from '../../src/worker/tick-engine.js';

if (parentPort === null) throw new Error('node-tick-worker must run inside a worker thread');
const port = parentPort;
const handle = createTickHandler((reply, transfer) => port.postMessage(reply, transfer));
port.on('message', handle);

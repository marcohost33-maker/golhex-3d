// GolHex 3D viewer (ROADMAP-#4/#6): the L1 reference scene as ONE fixed
// THREE.InstancedMesh, ticked by the verified FVM diffusion inside a Web Worker
// (golhex-tick-protocol-v1). Offline single-file build: tools/build-viewer.mjs
// inlines this bundle and the worker bundle under a hash-only CSP with
// Trusted Types enforced.
//
// Controls: drag = orbit, wheel/pinch = zoom, right-drag = pan, arrow keys pan
// while the canvas has focus; buttons for play/pause, single step, reset view,
// back to tick 0 and close.
//
// Robustness (review 2026-11-10): every request settles (error replies and
// close reject it), a worker that fails to LOAD asynchronously falls back to
// the identical handler on the main thread, and a lost WebGL context is
// redrawn after restore (three re-creates its buffers; the viewer renders only
// on demand, so it must ask for a frame).
//
// window.golhexViewer is a small read-only diagnostics API used by the browser
// gate (tools/viewer-check.mjs): it returns copies, never live buffers.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { referenceTickInit } from '../src/object/reference-scene.js';
import { createInstanceLayout } from '../src/object/instances.js';
import { TICK_PROTOCOL, createTickHandler, type TickFrame, type TickReply } from '../src/worker/tick-engine.js';
import { applyFrame, createInstancedPrisms, framePoints, homeView } from '../src/view/instanced-frame.js';

type Mode = 'worker' | 'main-thread';
interface Port { post(message: unknown, transfer?: Transferable[]): void; close(): void }
interface Pending { resolve(frame: TickFrame): void; reject(error: Error): void }

const FOV = 45;
const init = referenceTickInit();
const cells = init.width * init.height;
let maxHeight = 0;
for (const h of init.heights) if (h > maxHeight) maxHeight = h; // no spread: safe for any field size

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---------------------------------------------------------------- Trusted Types
// The CSP requires Trusted Types for script sinks; `new Worker(url)` is one.
// The only URL this policy ever admits is the Blob URL created for the
// embedded worker source, immediately before use.
interface TrustedTypesFactory { createPolicy(name: string, rules: { createScriptURL(input: string): string }): { createScriptURL(input: string): unknown } }
let admittedWorkerUrl: string | null = null;
const trustedTypes = (globalThis as { trustedTypes?: TrustedTypesFactory }).trustedTypes;
const workerPolicy = trustedTypes?.createPolicy('golhex-worker', {
  createScriptURL(input) {
    if (admittedWorkerUrl === null || input !== admittedWorkerUrl || !input.startsWith('blob:')) {
      throw new TypeError('golhex-worker policy: only the embedded worker Blob URL is admitted');
    }
    admittedWorkerUrl = null; // single use
    return input;
  },
});

// ---------------------------------------------------------------- DOM
const root = document.getElementById('app')!;
const stage = el('div', 'stage');
const bar = el('div', 'bar');
const status = el('div', 'status');
const announcer = el('div', 'sr-only');
announcer.setAttribute('role', 'status'); // polite live region: discrete events only, never every tick
const buttons = {
  play: el('button', 'primary', 'Start'),
  step: el('button', '', 'Schritt'),
  reset: el('button', '', 'Ansicht zurücksetzen'),
  back: el('button', '', 'Zurück (Tick 0)'),
  fullscreen: el('button', '', 'Vollbild'),
  close: el('button', 'danger', 'Schliessen'),
};
for (const [name, button] of Object.entries(buttons)) {
  button.type = 'button';
  button.dataset['action'] = name;
  bar.append(button);
}
buttons.play.setAttribute('aria-pressed', 'false');
buttons.fullscreen.setAttribute('aria-pressed', 'false');
const tickLabel = el('span', 'tick', 'Tick 0');
const modeLabel = el('span', 'mode');
status.append(tickLabel, modeLabel);
const legend = el('div', 'legend');
const ramp = el('span', 'ramp');
ramp.setAttribute('aria-hidden', 'true');
legend.append(el('span', '', 'Höhe/Farbe:'), el('span', '', `${init.colorDomain.min}`), ramp, el('span', '', `${init.colorDomain.max}`));
const note = el('p', 'note',
  'Höhe = Zahlenfeld v2(3n+1), 12×12; Dynamik = verifizierte FVM-Diffusion (ROADMAP-#8), nicht die golhex-CA/rval-Engine. '
  + 'Ziehen = drehen, Rad = zoomen, Rechtsklick-Ziehen = verschieben; mit Fokus auf der Fläche verschieben die Pfeiltasten.');
const build = el('p', 'note build', __GOLHEX_BUILD__);
root.append(bar, stage, status, legend, note, build, announcer);

function announce(text: string): void {
  announcer.textContent = text;
}

// ---------------------------------------------------------------- scene
const dark = matchMedia('(prefers-color-scheme: dark)').matches;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
const canvas = renderer.domElement;
canvas.tabIndex = 0;
canvas.setAttribute('role', 'img');
canvas.setAttribute('aria-label', `3D-Ansicht: ${cells} Hexsäulen, Höhe und Farbe zeigen den Feldwert. Ziehen dreht, Mausrad zoomt, Pfeiltasten verschieben.`);
stage.append(canvas);
const scene = new THREE.Scene();
scene.background = new THREE.Color(dark ? 0x15171a : 0xf4f2ed);
scene.add(new THREE.HemisphereLight(0xffffff, dark ? 0x30343a : 0x8a8478, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(6, 14, 9);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 500);
const mesh = createInstancedPrisms(cells);
const homePoints = framePoints(createInstanceLayout({ width: init.width, height: init.height, depth: 1 }, init.edgeLength), maxHeight);
scene.add(mesh);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = false; // deterministic: the image depends only on input, not on frame timing
controls.listenToKeyEvents(canvas); // arrow keys pan while the canvas has focus

let tick = 0;
let playing = false;
let closed = false;
let homeSet = false;
let contextLost = false;
let nextId = 1;
let lastError: string | null = null;
const pending = new Map<number, Pending>();
let resolveFirstFrame!: () => void;
let rejectFirstFrame!: (error: Error) => void;
const firstFrame = new Promise<void>((resolve, reject) => { resolveFirstFrame = resolve; rejectFirstFrame = reject; });
firstFrame.catch(() => undefined); // observed via the diagnostics API; no unhandled rejection

const busy = (): boolean => pending.size > 0;

function setPlaying(value: boolean): void {
  playing = value;
  buttons.play.textContent = value ? 'Pause' : 'Start';
  buttons.play.setAttribute('aria-pressed', String(value));
}

function rejectAll(reason: string): void {
  const error = new Error(reason);
  for (const waiter of pending.values()) waiter.reject(error);
  pending.clear();
}

function render(): void {
  if (!closed && !contextLost) renderer.render(scene, camera);
}

function resize(): void {
  if (closed) return;
  const width = Math.max(1, stage.clientWidth);
  const height = Math.max(1, stage.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  render();
}

function setHome(): void {
  // Footprint x initial maximum height bounds every later tick: the diffusion
  // obeys the discrete maximum principle (ENG06 R28-R36).
  const view = homeView(homePoints, FOV, camera.aspect);
  camera.position.set(...view.position);
  controls.target.set(...view.target);
  controls.update();
  controls.saveState();
  homeSet = true;
}

// ---------------------------------------------------------------- tick port
let mode: Mode = 'worker';
// Set once the tick port is unusable (worker error AFTER its first reply): from then on
// every request rejects at once instead of waiting on a terminated worker (Codex review of #40).
let portFailed: string | null = null;
let modeNote = 'Web Worker';
let port: Port;

function onReply(reply: TickReply): void {
  if (closed) return;
  const waiter = reply.id === undefined ? undefined : pending.get(reply.id);
  if (reply.id !== undefined) pending.delete(reply.id);
  if (reply.type === 'error') {
    lastError = reply.message;
    setPlaying(false);
    modeLabel.textContent = `Fehler: ${reply.message}`;
    announce(`Fehler: ${reply.message}`);
    waiter?.reject(new Error(reply.message));
    return;
  }
  applyFrame(mesh, reply);
  tick = reply.tick;
  tickLabel.textContent = `Tick ${tick}`;
  // Hand the spent buffers back: the next frame is written into them (no allocation).
  port.post({ type: 'recycle', protocol: TICK_PROTOCOL, matrices: reply.matrices, colors: reply.colors },
    [reply.matrices.buffer as ArrayBuffer, reply.colors.buffer as ArrayBuffer]);
  if (!homeSet) setHome();
  render();
  resolveFirstFrame();
  waiter?.resolve(reply);
}

function mainThreadPort(): Port {
  // Same handler, same bytes, on the main thread.
  let open = true;
  const handle = createTickHandler((reply) => { if (open) queueMicrotask(() => onReply(reply)); });
  return { post: (message) => { if (open) handle(message); }, close: () => { open = false; } };
}

function fallBack(reason: string): void {
  mode = 'main-thread';
  modeNote = `Hauptthread (${reason})`;
  modeLabel.textContent = modeNote;
  rejectAll(`worker unavailable: ${reason}`);
  port = mainThreadPort();
  if (!closed) void start().catch(() => undefined);
}

/**
 * The simulation state lived in the worker and is gone: fail closed instead of silently
 * restarting at tick 0. Simulation controls are disabled; view controls (reset, fullscreen,
 * close) keep working. Reloading the page starts a fresh viewer.
 */
function failPort(reason: string): void {
  if (closed) return;
  portFailed = reason;
  lastError = reason;
  setPlaying(false);
  rejectAll(reason);
  for (const button of [buttons.play, buttons.step, buttons.back]) button.disabled = true;
  modeLabel.textContent = `Fehler: ${reason} (Seite neu laden, um neu zu starten)`;
  announce(`Fehler: ${reason}`);
}

function workerPort(): Port {
  const url = URL.createObjectURL(new Blob([__GOLHEX_WORKER_SOURCE__], { type: 'text/javascript' }));
  admittedWorkerUrl = url;
  let worker: Worker;
  try {
    worker = new Worker((workerPolicy ? workerPolicy.createScriptURL(url) : url) as string);
  } finally {
    admittedWorkerUrl = null;
    URL.revokeObjectURL(url);
  }
  let heard = false;
  worker.addEventListener('message', (event: MessageEvent<TickReply>) => { heard = true; onReply(event.data); });
  worker.addEventListener('error', (event: ErrorEvent) => {
    // A worker can be constructed and still fail to load or run its script.
    // Before its first reply: restart on the main thread. After it: report.
    event.preventDefault();
    worker.terminate();
    if (closed) return;
    if (!heard) {
      fallBack(`Worker-Start fehlgeschlagen: ${event.message || 'unbekannt'}`);
    } else {
      failPort(`worker error: ${event.message || 'unbekannt'}`);
    }
  });
  worker.addEventListener('messageerror', () => {
    worker.terminate();
    failPort('worker message could not be deserialised');
  });
  return { post: (message, transfer = []) => worker.postMessage(message, transfer), close: () => worker.terminate() };
}

try {
  port = workerPort();
} catch (error) {
  port = mainThreadPort();
  mode = 'main-thread';
  modeNote = `Hauptthread (Worker nicht verfügbar: ${error instanceof Error ? error.message : String(error)})`;
}
modeLabel.textContent = modeNote;

function request(message: Record<string, unknown>, transfer: Transferable[] = []): Promise<TickFrame> {
  if (closed) return Promise.reject(new Error('viewer closed'));
  if (portFailed !== null) return Promise.reject(new Error(`tick port failed: ${portFailed}`));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    port.post({ ...message, protocol: TICK_PROTOCOL, id }, transfer);
  });
}

function start(): Promise<TickFrame> {
  const heights = Float64Array.from(init.heights);
  return request({ type: 'init', init: { ...init, heights } }, [heights.buffer]);
}

const quiet = (promise: Promise<unknown>): void => { promise.catch(() => undefined); }; // errors are shown in the UI

function loop(): void {
  if (closed) return;
  if (playing && !busy() && portFailed === null) quiet(request({ type: 'advance', steps: 1 }));
  requestAnimationFrame(loop);
}

buttons.play.addEventListener('click', () => {
  setPlaying(!playing);
  announce(playing ? 'Läuft' : `Pausiert bei Tick ${tick}`);
});
buttons.step.addEventListener('click', () => {
  if (!busy()) quiet(request({ type: 'advance', steps: 1 }).then((f) => announce(`Tick ${f.tick}`)));
});
buttons.reset.addEventListener('click', () => { setHome(); render(); announce('Ansicht zurückgesetzt'); }); // refits for the current canvas size
buttons.back.addEventListener('click', () => {
  setPlaying(false);
  quiet(start().then(() => announce('Zurück auf Tick 0')));
});
buttons.close.addEventListener('click', () => close());
controls.addEventListener('change', render);
new ResizeObserver(resize).observe(stage);

// three handles the context itself (preventDefault on loss, buffers re-created
// on restore); the viewer only has to show the state and draw again.
canvas.addEventListener('webglcontextlost', () => {
  contextLost = true;
  modeLabel.textContent = `${modeNote} · Grafikkontext verloren, warte auf Wiederherstellung`;
  announce('Grafikkontext verloren');
});
canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  mesh.instanceMatrix.needsUpdate = true; // explicit, independent of three's restore internals
  mesh.instanceColor!.needsUpdate = true;
  modeLabel.textContent = modeNote;
  render();
  announce('Grafikkontext wiederhergestellt');
});

// ---------------------------------------------------------------- fullscreen (user gesture only)
// The whole viewer (canvas AND buttons) goes fullscreen, so touch users can always leave
// it without an Escape key. Feature-detected: iPhone Safari offers element fullscreen only
// for <video>, so the button is hidden there instead of failing on tap.
type FullscreenDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };
type FullscreenEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
const fsDoc = document as FullscreenDoc;
const fsRoot = root as FullscreenEl;
const fullscreenElement = (): Element | null => document.fullscreenElement ?? fsDoc.webkitFullscreenElement ?? null;
const canFullscreen = typeof fsRoot.requestFullscreen === 'function' || typeof fsRoot.webkitRequestFullscreen === 'function';
buttons.fullscreen.hidden = !canFullscreen;
function syncFullscreen(): void {
  const on = fullscreenElement() === root;
  buttons.fullscreen.textContent = on ? 'Vollbild beenden' : 'Vollbild';
  buttons.fullscreen.setAttribute('aria-pressed', String(on));
}
async function toggleFullscreen(): Promise<void> {
  try {
    if (fullscreenElement()) {
      await (document.exitFullscreen ? document.exitFullscreen() : fsDoc.webkitExitFullscreen?.());
    } else {
      await (fsRoot.requestFullscreen ? fsRoot.requestFullscreen({ navigationUI: 'hide' }) : fsRoot.webkitRequestFullscreen?.());
    }
  } catch (error) {
    announce(`Vollbild nicht möglich: ${error instanceof Error ? error.message : String(error)}`);
  }
}
buttons.fullscreen.addEventListener('click', () => { void toggleFullscreen(); });
document.addEventListener('fullscreenchange', () => { syncFullscreen(); announce(fullscreenElement() ? 'Vollbild' : 'Vollbild beendet'); });
document.addEventListener('webkitfullscreenchange', syncFullscreen);

// ---------------------------------------------------------------- page lifecycle
// A hidden page pauses the simulation (no work nobody sees, no tick jump on return);
// it resumes only if it was running when it was hidden.
let pausedByVisibility = false;
document.addEventListener('visibilitychange', () => {
  if (closed) return;
  if (document.visibilityState === 'hidden') {
    if (playing) { pausedByVisibility = true; setPlaying(false); }
  } else if (pausedByVisibility) {
    pausedByVisibility = false;
    setPlaying(true);
    render();
  }
});

function close(): void {
  if (closed) return;
  closed = true;
  setPlaying(false);
  if (fullscreenElement()) void (document.exitFullscreen ? document.exitFullscreen() : fsDoc.webkitExitFullscreen?.());
  port.close();
  rejectAll('viewer closed');
  rejectFirstFrame(new Error('viewer closed'));
  controls.dispose();
  mesh.geometry.dispose();
  (mesh.material as THREE.Material).dispose();
  mesh.dispose();
  renderer.dispose();
  canvas.remove();
  for (const button of Object.values(buttons)) button.disabled = true;
  status.textContent = 'Viewer geschlossen (Worker beendet, GPU-Ressourcen freigegeben).';
  announce('Viewer geschlossen');
}

resize();
quiet(start());
requestAnimationFrame(loop);

// ---------------------------------------------------------------- diagnostics (read-only copies)
Object.defineProperty(window, 'golhexViewer', {
  value: Object.freeze({
    build: __GOLHEX_BUILD__,
    ready: () => firstFrame,
    advance: (steps: number) => request({ type: 'advance', steps }).then(() => undefined),
    back: () => start().then(() => undefined),
    snapshot: () => ({
      tick, mode, modeNote, closed, contextLost, lastError, pending: pending.size, playing, portFailed,
      fullscreen: fullscreenElement() === root, pausedByVisibility,
      meshId: mesh.uuid,
      geometryId: mesh.geometry.uuid,
      count: mesh.count,
      matrices: Array.from(mesh.instanceMatrix.array),
      colors: Array.from(mesh.instanceColor!.array),
      sphere: mesh.boundingSphere ? [mesh.boundingSphere.center.x, mesh.boundingSphere.center.y, mesh.boundingSphere.center.z, mesh.boundingSphere.radius] : null,
      memory: { ...renderer.info.memory },
      camera: [camera.position.x, camera.position.y, camera.position.z],
    }),
  }),
});

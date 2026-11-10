// GolHex 3D viewer (ROADMAP-#4/#6): the L1 reference scene as ONE fixed
// THREE.InstancedMesh, ticked by the verified FVM diffusion inside a Web Worker
// (golhex-tick-protocol-v1). Offline single-file build: tools/build-viewer.mjs
// inlines this bundle and the worker bundle under a hash-only CSP.
//
// Controls: drag = orbit, wheel/pinch = zoom, right-drag = pan; buttons for
// play/pause, single step, reset view, back to tick 0 and close.
//
// window.golhexViewer is a small read-only diagnostics API used by the browser
// gate (tools/viewer-check.mjs): it returns copies, never live buffers.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { referenceTickInit } from '../src/object/reference-scene.js';
import { TICK_PROTOCOL, createTickHandler, type TickFrame, type TickReply } from '../src/worker/tick-engine.js';
import { createInstanceLayout } from '../src/object/instances.js';
import { applyFrame, createInstancedPrisms, framePoints, homeView } from '../src/view/instanced-frame.js';


type Mode = 'worker' | 'main-thread';
type Port = { post(message: unknown, transfer?: Transferable[]): void; close(): void };

const FOV = 45;
const init = referenceTickInit();
const cells = init.width * init.height;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---------------------------------------------------------------- tick port
function openPort(onReply: (reply: TickReply) => void): { port: Port; mode: Mode; note: string } {
  try {
    const url = URL.createObjectURL(new Blob([__GOLHEX_WORKER_SOURCE__], { type: 'text/javascript' }));
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = (event: MessageEvent<TickReply>) => onReply(event.data);
    return {
      port: { post: (m, t = []) => worker.postMessage(m, t), close: () => worker.terminate() },
      mode: 'worker',
      note: 'Web Worker',
    };
  } catch (error) {
    // Same handler, same bytes, on the main thread (e.g. a browser that refuses blob workers).
    let open = true;
    const handle = createTickHandler((reply) => { if (open) queueMicrotask(() => onReply(reply)); });
    return {
      port: { post: (m) => handle(m), close: () => { open = false; } },
      mode: 'main-thread',
      note: `Hauptthread (Worker nicht verfuegbar: ${error instanceof Error ? error.message : String(error)})`,
    };
  }
}

// ---------------------------------------------------------------- DOM
const root = document.getElementById('app')!;
const stage = el('div', 'stage');
const bar = el('div', 'bar');
const status = el('div', 'status');
const buttons = {
  play: el('button', 'primary', 'Start'),
  step: el('button', '', 'Schritt'),
  reset: el('button', '', 'Ansicht zuruecksetzen'),
  back: el('button', '', 'Zurueck (Tick 0)'),
  close: el('button', 'danger', 'Schliessen'),
};
for (const [name, button] of Object.entries(buttons)) {
  button.type = 'button';
  button.dataset['action'] = name;
  bar.append(button);
}
const tickLabel = el('span', 'tick', 'Tick 0');
const modeLabel = el('span', 'mode');
status.append(tickLabel, modeLabel);
const legend = el('div', 'legend');
legend.append(el('span', '', `${init.colorDomain.min}`), el('span', 'ramp'), el('span', '', `${init.colorDomain.max}`));
const note = el('p', 'note',
  'Hoehe = Zahlenfeld v2(3n+1), 12x12; Dynamik = verifizierte FVM-Diffusion (ROADMAP-#8), nicht die golhex-CA/rval-Engine. Ziehen = drehen, Rad = zoomen, Rechtsklick-Ziehen = verschieben.');
root.append(bar, stage, status, legend, note);

// ---------------------------------------------------------------- scene
const dark = matchMedia('(prefers-color-scheme: dark)').matches;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
stage.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(dark ? 0x15171a : 0xf4f2ed);
scene.add(new THREE.HemisphereLight(0xffffff, dark ? 0x30343a : 0x8a8478, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(6, 14, 9);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 500);
const mesh = createInstancedPrisms(cells);
const homePoints = framePoints(createInstanceLayout({ width: init.width, height: init.height, depth: 1 }, init.edgeLength), Math.max(...init.heights));
scene.add(mesh);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = false; // deterministic: the image depends only on input, not on frame timing

let tick = 0;
let playing = false;
let inFlight = false;
let closed = false;
let homeSet = false;
let nextId = 1;
const waiters = new Map<number, (frame: TickFrame) => void>();
let lastError: string | null = null;

function render(): void {
  if (!closed) renderer.render(scene, camera);
}

function resize(): void {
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

const { port, mode, note: modeNote } = openPort((reply) => {
  if (closed) return;
  if (reply.type === 'error') {
    lastError = reply.message;
    inFlight = false;
    playing = false;
    modeLabel.textContent = `Fehler: ${reply.message}`;
    return;
  }
  applyFrame(mesh, reply);
  tick = reply.tick;
  tickLabel.textContent = `Tick ${tick}`;
  // Hand the spent buffers back: the next frame is written into them (no allocation).
  port.post({ type: 'recycle', protocol: TICK_PROTOCOL, matrices: reply.matrices, colors: reply.colors },
    [reply.matrices.buffer as ArrayBuffer, reply.colors.buffer as ArrayBuffer]);
  if (!homeSet) setHome();
  inFlight = false;
  render();
  const id = reply.id;
  if (id !== undefined) {
    const wake = waiters.get(id);
    waiters.delete(id);
    wake?.(reply);
  }
});
modeLabel.textContent = modeNote;

function request(message: Record<string, unknown>, transfer: Transferable[] = []): Promise<TickFrame> {
  const id = nextId++;
  inFlight = true;
  return new Promise((resolve) => {
    waiters.set(id, resolve);
    port.post({ ...message, protocol: TICK_PROTOCOL, id }, transfer);
  });
}

function start(): Promise<TickFrame> {
  const heights = Float64Array.from(init.heights);
  return request({ type: 'init', init: { ...init, heights } }, [heights.buffer]);
}

function loop(): void {
  if (closed) return;
  if (playing && !inFlight) void request({ type: 'advance', steps: 1 });
  requestAnimationFrame(loop);
}

buttons.play.addEventListener('click', () => {
  playing = !playing;
  buttons.play.textContent = playing ? 'Pause' : 'Start';
});
buttons.step.addEventListener('click', () => { if (!inFlight) void request({ type: 'advance', steps: 1 }); });
buttons.reset.addEventListener('click', () => { setHome(); render(); }); // refits for the current canvas size
buttons.back.addEventListener('click', () => {
  playing = false;
  buttons.play.textContent = 'Start';
  void start();
});
buttons.close.addEventListener('click', () => close());
controls.addEventListener('change', render);
new ResizeObserver(resize).observe(stage);

function close(): void {
  if (closed) return;
  closed = true;
  playing = false;
  port.close();
  controls.dispose();
  mesh.geometry.dispose();
  (mesh.material as THREE.Material).dispose();
  mesh.dispose();
  renderer.dispose();
  renderer.domElement.remove();
  for (const button of Object.values(buttons)) button.disabled = true;
  status.textContent = 'Viewer geschlossen (Worker beendet, GPU-Ressourcen freigegeben).';
}

resize();
const ready = start();
requestAnimationFrame(loop);

// ---------------------------------------------------------------- diagnostics (read-only copies)
Object.defineProperty(window, 'golhexViewer', {
  value: Object.freeze({
    build: __GOLHEX_BUILD__,
    ready: () => ready.then(() => undefined),
    advance: (steps: number) => request({ type: 'advance', steps }).then(() => undefined),
    back: () => start().then(() => undefined),
    snapshot: () => ({
      tick, mode, closed, lastError,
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

// GolHex 3D, playable offline file (version from package.json; v0.1.1 since the Codex round on #45 at 0fa0976).
//
// Mode "Spiel": HexGol's 16 totalistic hex rules (B/S) on an odd-r board, edge or torus,
// shown as 3D columns (height = age or state). Every tick runs in a Web Worker through the
// parity-gated port stepHexGolPlanar() (src/worker/ca-engine.ts); the Golden Vectors come
// from HexGol's production stepLife(). Mode "Diffusion": the verified FVM diffusion of the
// L1 viewer, unchanged (src/worker/tick-engine.ts).
//
// Single-file build: tools/build-game.mjs (hash-only CSP, connect-src 'none', Trusted Types).
// window.golhexGame is a read-only diagnostics API for the browser gate (tools/game-check.mjs);
// it returns copies, never live buffers.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { HEXGOL_PLANAR_PROFILES, HEXGOL_TOTALISTIC_RULES, type HexGolPlanarBoundary } from '../src/engines/hexgol-planar.js';
import { referenceTickInit } from '../src/object/reference-scene.js';
import { createInstanceLayout } from '../src/object/instances.js';
import { CA_PROTOCOL, CA_SIZES, type CaFrame } from '../src/worker/ca-engine.js';
import { createGameHandler, type GameReply } from '../src/worker/game-handler.js';
import { TICK_PROTOCOL, type TickFrame } from '../src/worker/tick-engine.js';
import { boardLayout, columnHeight, pickRay, writeCaInstances, writeFloorInstances, type BoardLayout, type HeightMode } from '../src/view/ca-frame.js';
import { applyFrame, createInstancedPrisms, createPrismGeometry, framePoints, homeView } from '../src/view/instanced-frame.js';
import { START_DENSITY, createPointerGate, createTempoClock, startCaBoard } from '../src/view/game-input.js';

type WorkerMode = 'worker' | 'main-thread';
type GameMode = 'ca' | 'fvm';
interface Port { post(message: unknown, transfer?: Transferable[]): void; close(): void }
interface Pending { resolve(reply: GameReply): void; reject(error: Error): void }

const VERSION = __GOLHEX_VERSION__;
const FOV = 45;
const COLUMN_MAX = 3;
const TEMPI = [1, 2, 5, 10, 20, 30, 60] as const;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fvmInit = referenceTickInit();
let fvmMaxHeight = 0;
for (const h of fvmInit.heights) if (h > fvmMaxHeight) fvmMaxHeight = h;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---------------------------------------------------------------- Trusted Types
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
const announcer = el('div', 'sr-only');
announcer.setAttribute('role', 'status'); // polite live region: discrete events only, never every tick

function button(action: string, text: string, className = ''): HTMLButtonElement {
  const b = el('button', className, text);
  b.type = 'button';
  b.dataset['action'] = action;
  return b;
}
function select(action: string, labelText: string, options: readonly (readonly [string, string])[]): { wrap: HTMLLabelElement; select: HTMLSelectElement } {
  const wrap = el('label', 'field');
  const s = el('select');
  s.dataset['action'] = action;
  for (const [value, text] of options) {
    const o = el('option', '', text);
    o.value = value;
    s.append(o);
  }
  wrap.append(el('span', '', labelText), s);
  return { wrap, select: s };
}

const buttons = {
  play: button('play', 'Start', 'primary'),
  step: button('step', 'Schritt'),
  random: button('random', 'Zufall'),
  clear: button('clear', 'Leeren'),
  paint: button('paint', 'Malen'),
  reset: button('reset', 'Ansicht zurücksetzen'),
  fullscreen: button('fullscreen', 'Vollbild'),
};
buttons.play.setAttribute('aria-pressed', 'false');
buttons.paint.setAttribute('aria-pressed', 'false');
buttons.fullscreen.setAttribute('aria-pressed', 'false');
const ruleSelect = select('rule', 'Regel', HEXGOL_TOTALISTIC_RULES.map((r, i) => [String(i), r.label] as const));
const edgeSelect = select('boundary', 'Rand', [['torus', 'Torus (umlaufend)'], ['edge', 'Rand (tote Wand)']]);
const sizeSelect = select('size', 'Grösse', CA_SIZES.map(([r, c]) => [`${r}x${c}`, `${r} × ${c}`] as const));
const heightSelect = select('height', 'Säulenhöhe', [['age', 'Alter'], ['state', 'Zustand']]);
const tempoSelect = select('tempo', 'Tempo', TEMPI.map((t) => [String(t), `${t}/s`] as const));
const modeSelect = select('mode', 'Modus', [['ca', 'Spiel (HexGol-Regeln)'], ['fvm', 'Diffusion (FVM)']]);
sizeSelect.select.value = '24x24';
tempoSelect.select.value = reducedMotion ? '2' : '10';

const barRun = el('div', 'bar');
barRun.append(buttons.play, buttons.step, buttons.random, buttons.clear, buttons.paint, tempoSelect.wrap);
const barSetup = el('div', 'bar');
barSetup.append(ruleSelect.wrap, edgeSelect.wrap, sizeSelect.wrap, heightSelect.wrap, modeSelect.wrap, buttons.reset, buttons.fullscreen);
const status = el('div', 'status');
const tickLabel = el('span', 'tick', 'Tick 0');
const popLabel = el('span', '', 'Lebend 0');
const ruleLabel = el('span');
const workerLabel = el('span', 'mode');
status.append(tickLabel, popLabel, ruleLabel, workerLabel);
const legend = el('div', 'legend');
const ramp = el('span', 'ramp');
ramp.setAttribute('aria-hidden', 'true');
legend.append(el('span', '', 'Farbe = Alter: jung'), ramp, el('span', '', 'alt (ab 32)'));
const help = el('details', 'help');
const helpSummary = el('summary', '', 'Kurzhilfe');
const helpList = el('ul');
for (const line of [
  'Zellen setzen: auf ein Feld klicken oder tippen (leer ↔ lebend). Mit „Malen“ zieht man über mehrere Felder.',
  'Start/Pause: Leertaste · Schritt: N · Zufall: R · Leeren: C · Malen: M · Höhe Alter/Zustand: H · Tempo: + und −.',
  'Tastatur auf dem Spielfeld: Pfeiltasten bewegen den Zellcursor, Eingabe schaltet die Zelle.',
  'Ansicht: ziehen dreht, Mausrad oder zwei Finger zoomen, rechte Maustaste oder zwei Finger verschieben.',
  'Regeln: B = Geburt bei so vielen lebenden Nachbarn, S = Überleben. Jede Zelle hat 6 Nachbarn. H:B2/S34 ist das klassische Hex-Leben (Carter Bays).',
  'Torus: was rechts hinausläuft, kommt links wieder herein. Rand: ausserhalb ist alles tot.',
  'Säulenhöhe „Alter“: je länger eine Zelle lebt, desto höher (bis 32 Ticks). „Zustand“: alle lebenden Zellen gleich hoch.',
  'Diffusion: der zweite Modus zeigt die geprüfte Wärmeleitung (FVM) auf einem 12×12-Zahlenfeld, ohne Zeichnen.',
]) helpList.append(el('li', '', line));
help.append(helpSummary, helpList, el('p', 'note',
  'Grenzen: Das ist das ebene HexGol-Leben als 3D-Säulen, kein dreidimensionaler Automat. '
  + 'Jeder Tick läuft durch die Engine, die gegen Golden-Vektoren aus GolHex bitgleich geprüft ist (16 Regeln × Torus/Rand).'));
const footer = el('p', 'note build', `GolHex 3D v${VERSION} · ${__GOLHEX_BUILD__}`);
root.append(barRun, stage, status, legend, help, barSetup, footer, announcer);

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
stage.append(canvas);
const scene = new THREE.Scene();
scene.background = new THREE.Color(dark ? 0x15171a : 0xf4f2ed);
scene.add(new THREE.HemisphereLight(0xffffff, dark ? 0x30343a : 0x8a8478, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(6, 14, 9);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 1000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = false; // the image depends only on input, not on frame timing

const fvmMesh = createInstancedPrisms(fvmInit.width * fvmInit.height);
fvmMesh.visible = false;
scene.add(fvmMesh);
const fvmHome = framePoints(createInstanceLayout({ width: fvmInit.width, height: fvmInit.height, depth: 1 }, fvmInit.edgeLength), fvmMaxHeight);

const floorMaterial = new THREE.MeshStandardMaterial({ color: dark ? 0x3a3f47 : 0xd8d2c4, roughness: 0.95, metalness: 0 });
const cursorMaterial = new THREE.MeshBasicMaterial({ color: dark ? 0xffffff : 0x111111, transparent: true, opacity: 0.55, depthTest: false });
const cursor = new THREE.Mesh(createPrismGeometry(), cursorMaterial);
cursor.visible = false;
cursor.renderOrder = 10;
scene.add(cursor);

let layout: BoardLayout = boardLayout(24, 24);
let floor: THREE.InstancedMesh | null = null;
let columns: THREE.InstancedMesh | null = null;
let caFrame: CaFrame | null = null;
let heightMode: HeightMode = 'age';

function buildBoard(rows: number, cols: number): void {
  if (floor) { scene.remove(floor); floor.geometry.dispose(); floor.dispose(); }
  if (columns) { scene.remove(columns); columns.geometry.dispose(); (columns.material as THREE.Material).dispose(); columns.dispose(); }
  layout = boardLayout(rows, cols);
  const n = rows * cols;
  floor = new THREE.InstancedMesh(createPrismGeometry(), floorMaterial, n);
  writeFloorInstances(layout, 0.08, floor.instanceMatrix.array as Float32Array);
  floor.instanceMatrix.needsUpdate = true;
  floor.computeBoundingSphere();
  columns = createInstancedPrisms(n);
  // A CA reply still in flight when the user switched to Diffusion must not bring the CA
  // meshes back (Codex P2 on #45): new meshes take the visibility of the current mode.
  floor.visible = columns.visible = gameMode === 'ca';
  scene.add(floor, columns);
  setCursor(Math.min(cursorIndex, n - 1));
  updateAria();
}

let cursorIndex = 0;
function setCursor(i: number): void {
  cursorIndex = i;
  cursor.position.set(layout.centres[i * 2]!, 0.01, layout.centres[i * 2 + 1]!);
  cursor.scale.set(layout.edge * 0.98, 0.06, layout.edge * 0.98);
}

function updateAria(): void {
  const what = gameMode === 'ca'
    ? `Spielfeld ${layout.rows} × ${layout.cols} Hexzellen, ${caFrame?.population ?? 0} lebend, Tick ${caFrame?.tick ?? 0}. Säulen sind lebende Zellen. Pfeiltasten bewegen den Zellcursor, Eingabe schaltet die Zelle.`
    : `Diffusion: 144 Hexsäulen, Höhe und Farbe zeigen den Feldwert.`;
  canvas.setAttribute('aria-label', `3D-Ansicht. ${what} Ziehen dreht, Mausrad zoomt.`);
}

let tick = 0;
let playing = false;
let homeSet = false;
let contextLost = false;
let nextId = 1;
let lastError: string | null = null;
let gameMode: GameMode = 'ca';
let paint = false;
let tempo = Number(tempoSelect.select.value);
let randomSeed = 1;
const pending = new Map<number, Pending>();
let resolveFirstFrame!: () => void;
const firstFrame = new Promise<void>((resolve) => { resolveFirstFrame = resolve; });
const busy = (): boolean => pending.size > 0;

function setPlaying(value: boolean): void {
  playing = value;
  buttons.play.textContent = value ? 'Pause' : 'Start';
  buttons.play.setAttribute('aria-pressed', String(value));
}

function render(): void {
  if (!contextLost) renderer.render(scene, camera);
}

function resize(): void {
  const width = Math.max(1, stage.clientWidth);
  const height = Math.max(1, stage.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  render();
}

function boardPoints(): THREE.Vector3[] {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < layout.centres.length / 2; i += 1) {
    const x = layout.centres[i * 2]!;
    const z = layout.centres[i * 2 + 1]!;
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      points.push(new THREE.Vector3(x + dx * layout.edge, 0, z + dz * layout.edge));
    }
  }
  points.push(new THREE.Vector3(0, COLUMN_MAX, 0));
  return points;
}

function setHome(): void {
  const view = homeView(gameMode === 'ca' ? boardPoints() : fvmHome, FOV, camera.aspect);
  camera.position.set(...view.position);
  controls.target.set(...view.target);
  controls.update();
  controls.saveState();
  homeSet = true;
}

function profileIdOf(ruleIndex: number, boundary: HexGolPlanarBoundary): string {
  const rule = HEXGOL_TOTALISTIC_RULES[ruleIndex]!;
  const row = HEXGOL_PLANAR_PROFILES.find((p) => p.label === rule.label && p.boundary === boundary);
  if (!row) throw new Error(`no evidenced profile for ${rule.label} ${boundary}`);
  return row.id;
}
const currentProfileId = (): string => profileIdOf(Number(ruleSelect.select.value), edgeSelect.select.value as HexGolPlanarBoundary);
const currentSize = (): [number, number] => sizeSelect.select.value.split('x').map(Number) as [number, number];

function drawCa(): void {
  if (!caFrame || !columns) return;
  writeCaInstances(layout, caFrame.col, caFrame.age, heightMode, COLUMN_MAX,
    columns.instanceMatrix.array as Float32Array, columns.instanceColor!.array as Float32Array);
  columns.instanceMatrix.needsUpdate = true;
  columns.instanceColor!.needsUpdate = true;
  columns.computeBoundingSphere();
}

function onCaFrame(frame: CaFrame): void {
  if (!columns || frame.rows !== layout.rows || frame.cols !== layout.cols) buildBoard(frame.rows, frame.cols);
  caFrame = frame;
  drawCa();
  if (gameMode === 'ca') {
    tick = frame.tick;
    tickLabel.textContent = `Tick ${frame.tick}`;
    popLabel.textContent = `Lebend ${frame.population}`;
    const row = HEXGOL_PLANAR_PROFILES.find((p) => p.id === frame.profileId);
    ruleLabel.textContent = row ? `${row.label} · ${row.boundary === 'torus' ? 'Torus' : 'Rand'}` : frame.profileId;
    updateAria();
  }
}

function onFvmFrame(frame: TickFrame): void {
  applyFrame(fvmMesh, frame);
  if (gameMode === 'fvm') {
    tick = frame.tick;
    tickLabel.textContent = `Tick ${frame.tick}`;
  }
}

// ---------------------------------------------------------------- port (worker, main-thread fallback)
let workerMode: WorkerMode = 'worker';
let portFailed: string | null = null;
let modeNote = 'Web Worker';
let port: Port;

function onReply(reply: GameReply): void {
  const waiter = reply.id === undefined ? undefined : pending.get(reply.id);
  if (reply.id !== undefined) pending.delete(reply.id);
  if (reply.type === 'error') {
    lastError = reply.message;
    setPlaying(false);
    workerLabel.textContent = `Fehler: ${reply.message}`;
    announce(`Fehler: ${reply.message}`);
    waiter?.reject(new Error(reply.message));
    return;
  }
  if (reply.type === 'ca-frame') onCaFrame(reply);
  else onFvmFrame(reply);
  if (!homeSet) setHome();
  render();
  resolveFirstFrame();
  waiter?.resolve(reply);
}

function rejectAll(reason: string): void {
  const error = new Error(reason);
  for (const waiter of pending.values()) waiter.reject(error);
  pending.clear();
}

function mainThreadPort(): Port {
  let open = true;
  const handle = createGameHandler((reply) => { if (open) queueMicrotask(() => onReply(reply)); });
  return { post: (message) => { if (open) handle(message); }, close: () => { open = false; } };
}

function failPort(reason: string): void {
  portFailed = reason;
  lastError = reason;
  setPlaying(false);
  rejectAll(reason);
  for (const b of [buttons.play, buttons.step, buttons.random, buttons.clear]) b.disabled = true;
  workerLabel.textContent = `Fehler: ${reason} (Seite neu laden, um neu zu starten)`;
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
  worker.addEventListener('message', (event: MessageEvent<GameReply>) => { heard = true; onReply(event.data); });
  worker.addEventListener('error', (event: ErrorEvent) => {
    event.preventDefault();
    worker.terminate();
    if (!heard) {
      // Constructed but failed to load: restart the same handler on the main thread.
      workerMode = 'main-thread';
      modeNote = `Hauptthread (Worker-Start fehlgeschlagen: ${event.message || 'unbekannt'})`;
      workerLabel.textContent = modeNote;
      rejectAll('worker unavailable');
      port = mainThreadPort();
      void startCa(true).catch(() => undefined);
    } else {
      failPort(`worker error: ${event.message || 'unbekannt'}`);
    }
  });
  worker.addEventListener('messageerror', () => { worker.terminate(); failPort('worker message could not be deserialised'); });
  return { post: (message, transfer = []) => worker.postMessage(message, transfer), close: () => worker.terminate() };
}

try {
  port = workerPort();
} catch (error) {
  port = mainThreadPort();
  workerMode = 'main-thread';
  modeNote = `Hauptthread (Worker nicht verfügbar: ${error instanceof Error ? error.message : String(error)})`;
}
workerLabel.textContent = modeNote;

function request(message: Record<string, unknown>, transfer: Transferable[] = []): Promise<GameReply> {
  if (portFailed !== null) return Promise.reject(new Error(`port failed: ${portFailed}`));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    port.post({ protocol: CA_PROTOCOL, ...message, id }, transfer);
  });
}
const quiet = (promise: Promise<unknown>): void => { promise.catch(() => undefined); }; // errors are shown in the UI
const ca = (message: Record<string, unknown>, transfer: Transferable[] = []): Promise<GameReply> => request({ ...message, protocol: CA_PROTOCOL }, transfer);
const fvm = (message: Record<string, unknown>, transfer: Transferable[] = []): Promise<GameReply> => request({ ...message, protocol: TICK_PROTOCOL }, transfer);

// Board and random fill in ONE init message (Codex P2 on #45): see startCaBoard(). While a
// start is in flight the visible board (and its layout) is the old one, so cell edits computed
// from it are dropped instead of landing on the new board under stale indices.
let startsInFlight = 0;
async function startCa(randomize: boolean): Promise<void> {
  const [rows, cols] = currentSize();
  startsInFlight += 1;
  try {
    await startCaBoard(ca, { profileId: currentProfileId(), rows, cols, seed: randomize ? randomSeed : null });
  } finally {
    startsInFlight -= 1;
  }
}
function startFvm(): Promise<GameReply> {
  const heights = Float64Array.from(fvmInit.heights);
  return fvm({ type: 'init', init: { ...fvmInit, heights } }, [heights.buffer]);
}

function advance(steps: number): Promise<GameReply> {
  return gameMode === 'ca' ? ca({ type: 'advance', steps }) : fvm({ type: 'advance', steps });
}

// ---------------------------------------------------------------- loop with tempo
// Steps are counted against a fixed anchor (src/view/game-input.ts): resetting a "last tick"
// timestamp on every tick lost the remainder and ran 30/s and 60/s at ~2/3 speed (Codex P2).
const tempoClock = createTempoClock();
function loop(now: number): void {
  if (!playing || portFailed !== null) tempoClock.reset();
  else if (!busy()) {
    const steps = tempoClock.take(now, tempo);
    if (steps > 0) quiet(advance(steps));
  }
  requestAnimationFrame(loop);
}

// ---------------------------------------------------------------- controls
function togglePlay(): void {
  setPlaying(!playing);
  announce(playing ? 'Läuft' : `Pausiert bei Tick ${tick}`);
}
function stepOnce(): void {
  if (!busy()) quiet(advance(1).then(() => announce(`Tick ${tick}`)));
}
function randomize(): void {
  if (gameMode !== 'ca') return;
  randomSeed = (randomSeed % 0xffff_fffe) + 1;
  quiet(ca({ type: 'random', seed: randomSeed, density: START_DENSITY }).then(() => announce(`Zufallsfeld ${randomSeed}: ${caFrame?.population ?? 0} lebende Zellen`)));
}
function clearBoard(): void {
  if (gameMode !== 'ca') return;
  setPlaying(false);
  quiet(ca({ type: 'clear' }).then(() => announce('Feld geleert')));
}
function setPaint(on: boolean): void {
  paint = on;
  buttons.paint.setAttribute('aria-pressed', String(on));
  buttons.paint.textContent = on ? 'Malen: an' : 'Malen';
  controls.enableRotate = !on; // painting uses the primary pointer; rotate again when off
  announce(on ? 'Malen an: ziehen setzt oder löscht Zellen' : 'Malen aus: ziehen dreht die Ansicht');
}
function setHeightMode(mode: HeightMode): void {
  heightMode = mode;
  heightSelect.select.value = mode;
  drawCa();
  render();
  announce(mode === 'age' ? 'Säulenhöhe: Alter' : 'Säulenhöhe: Zustand');
}
function setTempo(value: number): void {
  tempo = value;
  tempoSelect.select.value = String(value);
  announce(`Tempo ${value} pro Sekunde`);
}
function setGameMode(mode: GameMode): void {
  if (mode === gameMode) return;
  setPlaying(false);
  gameMode = mode;
  modeSelect.select.value = mode;
  const isCa = mode === 'ca';
  fvmMesh.visible = !isCa;
  if (floor) floor.visible = isCa;
  if (columns) columns.visible = isCa;
  cursor.visible = false;
  for (const node of [buttons.random, buttons.clear, buttons.paint, ruleSelect.select, edgeSelect.select, sizeSelect.select, heightSelect.select]) node.disabled = !isCa;
  legend.hidden = !isCa;
  if (!isCa && paint) setPaint(false);
  homeSet = false;
  if (isCa) {
    setHome();
    if (caFrame) onCaFrame(caFrame);
    render();
    announce('Modus Spiel');
  } else {
    popLabel.textContent = '';
    ruleLabel.textContent = 'FVM-Diffusion, Zahlenfeld 12 × 12';
    // Only if the user is still in Diffusion when the reply arrives (no late home/announce over Spiel).
    quiet(startFvm().then(() => { if (gameMode !== 'fvm') return; setHome(); render(); announce('Modus Diffusion'); }));
  }
  updateAria();
}

buttons.play.addEventListener('click', togglePlay);
buttons.step.addEventListener('click', stepOnce);
buttons.random.addEventListener('click', randomize);
buttons.clear.addEventListener('click', clearBoard);
buttons.paint.addEventListener('click', () => setPaint(!paint));
buttons.reset.addEventListener('click', () => { setHome(); render(); announce('Ansicht zurückgesetzt'); });
ruleSelect.select.addEventListener('change', () => {
  quiet(ca({ type: 'rule', profileId: currentProfileId() }).then(() => announce(`Regel ${ruleLabel.textContent}`)));
});
edgeSelect.select.addEventListener('change', () => {
  quiet(ca({ type: 'rule', profileId: currentProfileId() }).then(() => announce(`Rand: ${ruleLabel.textContent}`)));
});
sizeSelect.select.addEventListener('change', () => {
  setPlaying(false);
  homeSet = false;
  quiet(startCa(true).then(() => { if (gameMode !== 'ca') return; setHome(); render(); announce(`Grösse ${layout.rows} × ${layout.cols}`); }));
});
heightSelect.select.addEventListener('change', () => setHeightMode(heightSelect.select.value as HeightMode));
tempoSelect.select.addEventListener('change', () => setTempo(Number(tempoSelect.select.value)));
modeSelect.select.addEventListener('change', () => setGameMode(modeSelect.select.value as GameMode));
controls.addEventListener('change', render);
new ResizeObserver(resize).observe(stage);

// ---------------------------------------------------------------- drawing (mouse, touch, pen)
// Every pick (tap, click, paint stroke) goes through pickRay: the living column the ray meets
// first, the board plane only for empty cells (Codex P2 on #45), with the heights as drawn.
const raycaster = new THREE.Raycaster();
function cellAt(clientX: number, clientY: number): number {
  const rect = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const { origin: o, direction: d } = raycaster.ray;
  const drawn = caFrame && caFrame.rows === layout.rows && caFrame.cols === layout.cols ? caFrame : null;
  return pickRay(layout, [o.x, o.y, o.z], [d.x, d.y, d.z], drawn, heightMode, COLUMN_MAX);
}
/** Sends a cell edit; false (nothing sent) while a board start is in flight (stale layout). */
function edit(cells: number[], value: 0 | 1): boolean {
  if (cells.length === 0 || startsInFlight > 0) return false;
  quiet(ca({ type: 'edit', cells, value }));
  return true;
}
interface Stroke { id: number; x: number; y: number; value: 0 | 1 | null; seen: Set<number>; moved: boolean }
let stroke: Stroke | null = null;
// A second pointer (pinch zoom) ends tap/paint eligibility until every pointer is up, so
// lifting the still first finger cannot toggle a cell (Codex P2 on #45). Released on window:
// a pointer let go outside the canvas must not keep the gate shut.
const pointerGate = createPointerGate();
window.addEventListener('pointerup', (e) => pointerGate.up(e.pointerId));
window.addEventListener('pointercancel', (e) => pointerGate.up(e.pointerId));
canvas.addEventListener('pointerdown', (e) => {
  if (!pointerGate.down(e.pointerId)) { stroke = null; return; }
  if (gameMode !== 'ca' || (e.pointerType === 'mouse' && e.button !== 0) || stroke !== null) return;
  stroke = { id: e.pointerId, x: e.clientX, y: e.clientY, value: null, seen: new Set(), moved: false };
  if (paint) {
    const i = cellAt(e.clientX, e.clientY);
    if (i >= 0 && caFrame) {
      stroke.value = caFrame.col[i] !== 0 ? 0 : 1;
      if (edit([i], stroke.value)) stroke.seen.add(i);
    }
    canvas.setPointerCapture(e.pointerId);
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (!stroke || e.pointerId !== stroke.id) return;
  if (Math.hypot(e.clientX - stroke.x, e.clientY - stroke.y) > 6) stroke.moved = true;
  if (!paint || stroke.value === null) {
    if (paint && stroke.value === null) {
      const i = cellAt(e.clientX, e.clientY);
      if (i >= 0 && caFrame) { stroke.value = caFrame.col[i] !== 0 ? 0 : 1; if (edit([i], stroke.value)) stroke.seen.add(i); }
    }
    return;
  }
  const i = cellAt(e.clientX, e.clientY);
  if (i >= 0 && !stroke.seen.has(i) && edit([i], stroke.value)) stroke.seen.add(i);
});
function endStroke(e: PointerEvent, cancelled: boolean): void {
  if (!stroke || e.pointerId !== stroke.id) return;
  const s = stroke;
  stroke = null;
  if (cancelled) return;
  if (paint) {
    if (s.seen.size > 0) announce(`${s.seen.size} Zellen ${s.value === 1 ? 'gesetzt' : 'gelöscht'}`);
    return;
  }
  // View mode: a still tap toggles one cell; a moved pointer was a rotation. No time limit:
  // a busy main thread (slow device) must not turn a tap into nothing (first gate run, G4).
  if (!s.moved) {
    const i = cellAt(e.clientX, e.clientY);
    if (i >= 0 && caFrame) {
      const value = caFrame.col[i] !== 0 ? 0 : 1;
      if (!edit([i], value)) { announce('Feld wird neu aufgebaut, bitte erneut tippen'); return; }
      setCursor(i);
      announce(`Reihe ${Math.floor(i / layout.cols) + 1}, Spalte ${(i % layout.cols) + 1}: ${value === 1 ? 'lebend' : 'leer'}`);
    }
  }
}
canvas.addEventListener('pointerup', (e) => endStroke(e, false));
canvas.addEventListener('pointercancel', (e) => endStroke(e, true));

// ---------------------------------------------------------------- keyboard
const typing = (target: EventTarget | null): boolean =>
  target instanceof HTMLSelectElement || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
document.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey || typing(e.target)) return;
  const onButton = e.target instanceof HTMLButtonElement || (e.target instanceof HTMLElement && e.target.tagName === 'SUMMARY');
  if (e.target === canvas && gameMode === 'ca') {
    const r = Math.floor(cursorIndex / layout.cols);
    const c = cursorIndex % layout.cols;
    const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    const move = moves[e.key];
    if (move) {
      e.preventDefault();
      const nr = Math.min(layout.rows - 1, Math.max(0, r + move[0]));
      const nc = Math.min(layout.cols - 1, Math.max(0, c + move[1]));
      setCursor(nr * layout.cols + nc);
      cursor.visible = true;
      render();
      announce(`Reihe ${nr + 1}, Spalte ${nc + 1}: ${caFrame?.col[cursorIndex] ? 'lebend' : 'leer'}`);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const value = caFrame?.col[cursorIndex] ? 0 : 1;
      cursor.visible = true;
      if (!edit([cursorIndex], value)) { announce('Feld wird neu aufgebaut, bitte erneut versuchen'); return; }
      announce(`Reihe ${r + 1}, Spalte ${c + 1}: ${value === 1 ? 'lebend' : 'leer'}`);
      return;
    }
  }
  if (onButton && (e.key === ' ' || e.key === 'Enter')) return; // the focused control handles its own activation
  switch (e.key) {
    case ' ': e.preventDefault(); if (portFailed === null) togglePlay(); break;
    case 'n': case 'N': stepOnce(); break;
    case 'r': case 'R': randomize(); break;
    case 'c': case 'C': clearBoard(); break;
    case 'm': case 'M': if (gameMode === 'ca') setPaint(!paint); break;
    case 'h': case 'H': if (gameMode === 'ca') setHeightMode(heightMode === 'age' ? 'state' : 'age'); break;
    case '+': { const i = TEMPI.indexOf(tempo as (typeof TEMPI)[number]); setTempo(TEMPI[Math.min(TEMPI.length - 1, i + 1)]!); break; }
    case '-': { const i = TEMPI.indexOf(tempo as (typeof TEMPI)[number]); setTempo(TEMPI[Math.max(0, i - 1)]!); break; }
    default: break;
  }
});
canvas.addEventListener('focus', () => { if (gameMode === 'ca') { cursor.visible = true; render(); } });
canvas.addEventListener('blur', () => { cursor.visible = false; render(); });

// ---------------------------------------------------------------- context loss
canvas.addEventListener('webglcontextlost', () => {
  contextLost = true;
  workerLabel.textContent = `${modeNote} · Grafikkontext verloren, warte auf Wiederherstellung`;
  announce('Grafikkontext verloren');
});
canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  for (const mesh of [fvmMesh, columns, floor]) {
    if (!mesh) continue;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
  workerLabel.textContent = modeNote;
  render();
  announce('Grafikkontext wiederhergestellt');
});

// ---------------------------------------------------------------- fullscreen (user gesture only, whole app)
type FullscreenDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };
type FullscreenEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
const fsDoc = document as FullscreenDoc;
const fsRoot = root as FullscreenEl;
const fullscreenElement = (): Element | null => document.fullscreenElement ?? fsDoc.webkitFullscreenElement ?? null;
buttons.fullscreen.hidden = !(typeof fsRoot.requestFullscreen === 'function' || typeof fsRoot.webkitRequestFullscreen === 'function');
function syncFullscreen(): void {
  const on = fullscreenElement() === root;
  buttons.fullscreen.textContent = on ? 'Vollbild beenden' : 'Vollbild';
  buttons.fullscreen.setAttribute('aria-pressed', String(on));
}
buttons.fullscreen.addEventListener('click', () => {
  void (async () => {
    try {
      if (fullscreenElement()) await (document.exitFullscreen ? document.exitFullscreen() : fsDoc.webkitExitFullscreen?.());
      else await (fsRoot.requestFullscreen ? fsRoot.requestFullscreen({ navigationUI: 'hide' }) : fsRoot.webkitRequestFullscreen?.());
    } catch (error) {
      announce(`Vollbild nicht möglich: ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
});
document.addEventListener('fullscreenchange', syncFullscreen);
document.addEventListener('webkitfullscreenchange', syncFullscreen);

// ---------------------------------------------------------------- page lifecycle
let pausedByVisibility = false;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    if (playing) { pausedByVisibility = true; setPlaying(false); }
  } else if (pausedByVisibility) {
    pausedByVisibility = false;
    setPlaying(true);
    render();
  }
});

buildBoard(24, 24);
resize();
quiet(startCa(true));
requestAnimationFrame(loop);

// ---------------------------------------------------------------- diagnostics (read-only copies)
Object.defineProperty(window, 'golhexGame', {
  value: Object.freeze({
    version: VERSION,
    build: __GOLHEX_BUILD__,
    ready: () => firstFrame,
    /** Loads an explicit board (0/1 per cell) under an evidenced profile; resolves after the frame arrived. */
    load: (profileId: string, rows: number, cols: number, live: number[]) =>
      ca({ type: 'init', profileId, rows, cols, live: Uint8Array.from(live) }).then(() => undefined),
    advance: (steps: number) => advance(steps).then(() => undefined),
    /** Screen point of cell i's visible top (column top if alive, floor otherwise); picking is by visible geometry. */
    cellClientPoint: (i: number) => {
      const y = caFrame && caFrame.col[i] ? columnHeight(true, caFrame.age[i] ?? 0, heightMode, COLUMN_MAX) : 0;
      const v = new THREE.Vector3(layout.centres[i * 2]!, y, layout.centres[i * 2 + 1]!).project(camera);
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
    },
    /** Light copy of the automaton state only (for per-tick parity checks). */
    state: () => (caFrame
      ? { tick: caFrame.tick, profileId: caFrame.profileId, population: caFrame.population, births: caFrame.births, deaths: caFrame.deaths,
        col: Array.from(caFrame.col), age: Array.from(caFrame.age) }
      : null),
    snapshot: () => ({
      version: VERSION, mode: gameMode, workerMode, modeNote, tick, playing, tempo, heightMode, paint, reducedMotion,
      lastError, portFailed, pending: pending.size, contextLost, cursor: cursorIndex, randomSeed,
      rows: caFrame?.rows ?? 0, cols: caFrame?.cols ?? 0, profileId: caFrame?.profileId ?? '',
      caTick: caFrame?.tick ?? 0, population: caFrame?.population ?? 0,
      col: caFrame ? Array.from(caFrame.col) : [], age: caFrame ? Array.from(caFrame.age) : [],
      columnMatrices: columns ? Array.from(columns.instanceMatrix.array) : [],
      fvmMatrices: Array.from(fvmMesh.instanceMatrix.array),
      memory: { ...renderer.info.memory },
    }),
  }),
});

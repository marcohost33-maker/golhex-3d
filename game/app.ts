// GolHex 3D, playable offline file (version from package.json; v0.1.1 since the Codex round on #45 at 0fa0976, v0.2.0 adds the mode "Wasser").
//
// Mode "Spiel": HexGol's 16 totalistic hex rules (B/S) on an odd-r board, edge or torus,
// shown as 3D columns (height = age or state). Every tick runs in a Web Worker through the
// parity-gated port stepHexGolPlanar() (src/worker/ca-engine.ts); the Golden Vectors come
// from HexGol's production stepLife(). Mode "Diffusion": the verified FVM diffusion of the
// L1 viewer, unchanged (src/worker/tick-engine.ts). Mode "Wasser" (v0.2.0): HexGol's water rule
// stepWater as a layered volume, an upright hex sheet with the layers as depth; every tick runs
// through the parity-gated adapter stepHexGolWaterVolume() (src/worker/water-engine.ts) and is
// mass-audited exactly. A game automaton, not hydrodynamics (docs/WATER.md, ADR-005).
//
// Single-file build: tools/build-game.mjs (hash-only CSP, connect-src 'none', Trusted Types).
// window.golhexGame is a read-only diagnostics API for the browser gate (tools/game-check.mjs);
// it returns copies, never live buffers.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { HEXGOL_PLANAR_PROFILES, HEXGOL_TOTALISTIC_RULES, type HexGolPlanarBoundary } from '../src/engines/hexgol-planar.js';
import { HEXGOL_WATER_PROFILES, type HexGolWaterBoundary } from '../src/engines/hexgol-water.js';
import { referenceTickInit } from '../src/object/reference-scene.js';
import { createInstanceLayout } from '../src/object/instances.js';
import { CA_PROTOCOL, CA_SIZES, type CaFrame } from '../src/worker/ca-engine.js';
import { createGameHandler, type GameReply } from '../src/worker/game-handler.js';
import { TICK_PROTOCOL, type TickFrame } from '../src/worker/tick-engine.js';
import { WATER_PROTOCOL, type WaterFrame, type WaterScene, type WaterSceneKind } from '../src/worker/water-engine.js';
import { boardLayout, columnHeight, pickRay, writeCaInstances, writeFloorInstances, type BoardLayout, type HeightMode } from '../src/view/ca-frame.js';
import { applyFrame, createInstancedPrisms, createPrismGeometry, framePoints, homeView } from '../src/view/instanced-frame.js';
import { START_DENSITY, createPointerGate, createTempoClock, startCaBoard } from '../src/view/game-input.js';
import {
  depthColumn, depthColumnFilled, pickWater, waterCellPoint, waterCursor, waterHomeView, waterLayout, writeWaterBackplate, writeWaterInstances,
  type WaterLayout,
} from '../src/view/water-frame.js';

type WorkerMode = 'worker' | 'main-thread';
type GameMode = 'ca' | 'fvm' | 'water';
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
const modeSelect = select('mode', 'Modus', [['ca', 'Spiel (HexGol-Regeln)'], ['water', 'Wasser (HexGol-Regel)'], ['fvm', 'Diffusion (FVM)']]);
// Mode "Wasser": own controls, shown only in that mode (the CA controls are hidden there).
const waterEdgeSelect = select('water-boundary', 'Rand', [['edge', 'Becken (Wände)'], ['torus', 'Torus (seitlich umlaufend)']]);
const waterSizeSelect = select('water-size', 'Grösse', CA_SIZES.map(([r, c]) => [`${r}x${c}`, `${r} × ${c}`] as const));
const layersSelect = select('layers', 'Schichten', [['1', '1 (eben)'], ['4', '4'], ['8', '8']]);
const exchangeSelect = select('exchange', 'Schichtausgleich', [['0', '0 (getrennt)'], ['0.0625', '1/16'], ['0.125', '1/8']]);
const sceneSelect = select('scene', 'Szene', [['drop', 'Tropfen (mittlere Schicht)'], ['dam', 'Dammbruch'], ['random', 'Zufall'], ['empty', 'Leer']]);
const caFields = [ruleSelect.wrap, edgeSelect.wrap, sizeSelect.wrap, heightSelect.wrap];
const waterFields = [waterEdgeSelect.wrap, waterSizeSelect.wrap, layersSelect.wrap, exchangeSelect.wrap, sceneSelect.wrap];
for (const field of waterFields) field.hidden = true;
sizeSelect.select.value = '24x24';
waterSizeSelect.select.value = '24x24';
layersSelect.select.value = '4';
exchangeSelect.select.value = '0.125';
tempoSelect.select.value = reducedMotion ? '2' : '10';

const barRun = el('div', 'bar');
barRun.append(buttons.play, buttons.step, buttons.random, buttons.clear, buttons.paint, tempoSelect.wrap);
const barSetup = el('div', 'bar');
barSetup.append(modeSelect.wrap, ...caFields, ...waterFields, buttons.reset, buttons.fullscreen);
const status = el('div', 'status');
const tickLabel = el('span', 'tick', 'Tick 0');
const popLabel = el('span', '', 'Lebend 0');
const ruleLabel = el('span');
const auditLabel = el('span');
const workerLabel = el('span', 'mode');
status.append(tickLabel, popLabel, ruleLabel, auditLabel, workerLabel);
const legend = el('div', 'legend');
const ramp = el('span', 'ramp');
ramp.setAttribute('aria-hidden', 'true');
legend.append(el('span', '', 'Farbe = Alter: jung'), ramp, el('span', '', 'alt (ab 32)'));
const waterLegend = el('div', 'legend');
const waterRamp = el('span', 'ramp water');
waterRamp.setAttribute('aria-hidden', 'true');
waterLegend.append(el('span', '', 'Farbe und Fläche = Füllstand: wenig'), waterRamp, el('span', '', 'voll'));
waterLegend.hidden = true;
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
  'Diffusion: dieser Modus zeigt die geprüfte Wärmeleitung (FVM) auf einem 12×12-Zahlenfeld, ohne Zeichnen.',
  'Wasser: das Hexfeld steht aufrecht, die Schwerkraft zieht nach unten. Wasser fällt in die zwei unteren Nachbarzellen und gleicht sich in der Reihe aus; die Schichten liegen hintereinander und tauschen über den „Schichtausgleich“ aus.',
  'Wasser bedienen: Klick oder Tipp füllt eine Zelle durch alle Schichten oder leert sie, „Malen“ zieht Striche. „Zufall“ und „Leeren“ wechseln die Szene. Fläche und Farbe einer Zelle zeigen ihren Füllstand.',
  'Wasser prüfen: Die Statuszeile zählt, in wie vielen Schritten die exakt nachgerechnete Wassermenge das Rundungsbudget verlassen hat (erwartet: 0), und ob alle Schichten gleich sind.',
]) helpList.append(el('li', '', line));
help.append(helpSummary, helpList, el('p', 'note',
  'Grenzen: Das ist das ebene HexGol-Leben als 3D-Säulen, kein dreidimensionaler Automat. '
  + 'Jeder Tick läuft durch die Engine, die gegen Golden-Vektoren aus GolHex bitgleich geprüft ist (16 Regeln × Torus/Rand).'),
el('p', 'note',
  'Grenzen Wasser: ein Spiel-Zellautomat (die Wasserregel aus GolHex, in jeder Schicht bitgleich; der Schichtausgleich ist eine Zutat dieses Programms). '
  + 'Keine Strömungsphysik, keine Einheiten, keine Kalibrierung, keine Stoffdaten von Wasser.'));
const footer = el('p', 'note build', `GolHex 3D v${VERSION} · ${__GOLHEX_BUILD__}`);
root.append(barRun, stage, status, legend, waterLegend, help, barSetup, footer, announcer);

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

// Mode "Wasser": one instance per volume cell plus a static back plate (src/view/water-frame.ts).
let wLayout: WaterLayout = waterLayout(24, 24, 4);
let waterMesh: THREE.InstancedMesh | null = null;
let waterPlate: THREE.InstancedMesh | null = null;
let waterFrame: WaterFrame | null = null;

function buildWater(rows: number, cols: number, layers: number): void {
  if (waterPlate) { scene.remove(waterPlate); waterPlate.geometry.dispose(); waterPlate.dispose(); }
  if (waterMesh) { scene.remove(waterMesh); waterMesh.geometry.dispose(); (waterMesh.material as THREE.Material).dispose(); waterMesh.dispose(); }
  wLayout = waterLayout(rows, cols, layers);
  const sheet = rows * cols;
  waterPlate = new THREE.InstancedMesh(createPrismGeometry(), floorMaterial, sheet);
  writeWaterBackplate(wLayout, waterPlate.instanceMatrix.array as Float32Array);
  waterPlate.instanceMatrix.needsUpdate = true;
  waterPlate.computeBoundingSphere();
  waterMesh = createInstancedPrisms(sheet * layers);
  waterPlate.visible = waterMesh.visible = gameMode === 'water'; // a late reply must not show the water over another mode
  scene.add(waterPlate, waterMesh);
  if (gameMode === 'water') setCursor(Math.min(cursorIndex, sheet - 1));
  updateAria();
}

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
  if (gameMode !== 'water') setCursor(Math.min(cursorIndex, n - 1));
  updateAria();
}

let cursorIndex = 0;
function setCursor(i: number): void {
  cursorIndex = i;
  if (gameMode === 'water') {
    // The sheet stands upright: the cursor tile lies in the x/y plane. It sits on what a click at
    // its centre hits (front-most drawn water of the cell, else its back plate tile), so in the
    // oblique view it marks the cell that click would edit (second reading 2026-11-27, B3).
    const b = wLayout.board;
    const { point, level } = waterCursor(wLayout, drawnWater(), i);
    cursor.rotation.set(Math.PI / 2, 0, 0);
    cursor.position.set(point[0], point[1], point[2] + 0.01);
    cursor.scale.set(b.edge * 0.98, 0.06, b.edge * 0.98 * Math.max(level, 0.3));
    return;
  }
  cursor.rotation.set(0, 0, 0);
  cursor.position.set(layout.centres[i * 2]!, 0.01, layout.centres[i * 2 + 1]!);
  cursor.scale.set(layout.edge * 0.98, 0.06, layout.edge * 0.98);
}

/** Rows and columns of the grid the cell cursor moves on in the current mode. */
const grid = (): { rows: number; cols: number } => (gameMode === 'water' ? wLayout.board : layout);
const massText = (mass: number): string => mass.toFixed(3);

function updateAria(): void {
  const what = gameMode === 'ca'
    ? `Spielfeld ${layout.rows} × ${layout.cols} Hexzellen, ${caFrame?.population ?? 0} lebend, Tick ${caFrame?.tick ?? 0}. Säulen sind lebende Zellen. Pfeiltasten bewegen den Zellcursor, Eingabe schaltet die Zelle.`
    : gameMode === 'water'
      ? `Wasser: aufrechtes Hexfeld ${wLayout.board.rows} × ${wLayout.board.cols}, ${wLayout.layers} Schichten hintereinander, Wassermenge ${massText(waterFrame?.massFloat64 ?? 0)}, Tick ${waterFrame?.tick ?? 0}. Fläche und Farbe zeigen den Füllstand. Pfeiltasten bewegen den Zellcursor, Eingabe füllt oder leert die Zelle.`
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
let waterSeed = 0;
// Each mode keeps its own cell cursor (a 32x32 Spiel cursor must not come back clamped to a 16x16 water sheet).
const savedCursor: Record<GameMode, number> = { ca: 0, water: 0, fvm: 0 };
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
  const view = gameMode === 'water' ? waterHomeView(wLayout, FOV, camera.aspect) : homeView(gameMode === 'ca' ? boardPoints() : fvmHome, FOV, camera.aspect);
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

const waterProfileId = (boundary: HexGolWaterBoundary): string => HEXGOL_WATER_PROFILES.find((p) => p.boundary === boundary)!.id;
const currentWaterProfileId = (): string => waterProfileId(waterEdgeSelect.select.value as HexGolWaterBoundary);
const currentWaterSize = (): [number, number] => waterSizeSelect.select.value.split('x').map(Number) as [number, number];
const exchangeText = (c: number): string => (c === 0 ? '0' : `1/${Math.round(1 / c)}`);

function drawWater(): void {
  if (!waterFrame || !waterMesh) return;
  writeWaterInstances(wLayout, waterFrame.water, waterMesh.instanceMatrix.array as Float32Array, waterMesh.instanceColor!.array as Float32Array);
  waterMesh.instanceMatrix.needsUpdate = true;
  waterMesh.instanceColor!.needsUpdate = true;
  waterMesh.computeBoundingSphere();
}

function waterLabels(frame: WaterFrame): void {
  tick = frame.tick;
  tickLabel.textContent = `Tick ${frame.tick}`;
  popLabel.textContent = `Wassermenge ${massText(frame.massFloat64)}`;
  const row = HEXGOL_WATER_PROFILES.find((p) => p.id === frame.profileId);
  ruleLabel.textContent = `Wasser · ${row?.boundary === 'torus' ? 'Torus' : 'Becken'} · ${frame.layers} ${frame.layers === 1 ? 'Schicht' : 'Schichten'} · Ausgleich ${exchangeText(frame.layerExchange)}`;
  const a = frame.audit;
  auditLabel.textContent = `Mengen-Audit: ${a.steps} Schritte, ${a.outsideBudget} ausserhalb des Rundungsbudgets`
    + (frame.layers > 1 ? ` · Schichten ${frame.layersIdentical ? 'gleich' : 'verschieden'}` : '');
  updateAria();
}

function onWaterFrame(frame: WaterFrame): void {
  const b = wLayout.board;
  if (!waterMesh || frame.rows !== b.rows || frame.cols !== b.cols || frame.layers !== wLayout.layers) buildWater(frame.rows, frame.cols, frame.layers);
  waterFrame = frame;
  drawWater();
  if (gameMode === 'water') {
    waterLabels(frame);
    setCursor(cursorIndex); // the cursor follows the water level of its cell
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
  else if (reply.type === 'water-frame') onWaterFrame(reply);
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
const water = (message: Record<string, unknown>, transfer: Transferable[] = []): Promise<GameReply> => request({ ...message, protocol: WATER_PROTOCOL }, transfer);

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
// Volume and start filling in ONE init message, like the CA board; edits computed from the old
// layout are dropped while a start is in flight.
const currentScene = (): WaterScene => {
  const kind = sceneSelect.select.value as WaterSceneKind;
  return kind === 'random' ? { kind, seed: waterSeed } : { kind };
};
async function startWater(): Promise<void> {
  const [rows, cols] = currentWaterSize();
  startsInFlight += 1;
  try {
    await water({
      type: 'init', profileId: currentWaterProfileId(), rows, cols, layers: Number(layersSelect.select.value),
      layerExchange: Number(exchangeSelect.select.value), scene: currentScene(),
    });
  } finally {
    startsInFlight -= 1;
  }
}
function startFvm(): Promise<GameReply> {
  const heights = Float64Array.from(fvmInit.heights);
  return fvm({ type: 'init', init: { ...fvmInit, heights } }, [heights.buffer]);
}

function advance(steps: number): Promise<GameReply> {
  return gameMode === 'ca' ? ca({ type: 'advance', steps }) : gameMode === 'water' ? water({ type: 'advance', steps }) : fvm({ type: 'advance', steps });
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
function setWaterScene(kind: WaterSceneKind): void {
  setPlaying(false);
  sceneSelect.select.value = kind;
  if (kind === 'random') waterSeed = (waterSeed % 0xffff_fffe) + 1;
  const said = kind === 'random' ? `Zufallsszene ${waterSeed}` : kind === 'empty' ? 'Becken geleert' : kind === 'dam' ? 'Szene Dammbruch' : 'Szene Tropfen';
  // Until the new scene arrived the drawn volume is the old one: a click would be judged
  // ("filled or not") against it, so cell edits are dropped meanwhile, as during a board start.
  startsInFlight += 1;
  quiet(water({ type: 'scene', scene: currentScene() })
    .then(() => announce(`${said}: Wassermenge ${massText(waterFrame?.massFloat64 ?? 0)}`))
    .finally(() => { startsInFlight -= 1; }));
}
function randomize(): void {
  if (gameMode === 'water') { setWaterScene('random'); return; }
  if (gameMode !== 'ca') return;
  randomSeed = (randomSeed % 0xffff_fffe) + 1;
  quiet(ca({ type: 'random', seed: randomSeed, density: START_DENSITY }).then(() => announce(`Zufallsfeld ${randomSeed}: ${caFrame?.population ?? 0} lebende Zellen`)));
}
function clearBoard(): void {
  if (gameMode === 'water') { setWaterScene('empty'); return; }
  if (gameMode !== 'ca') return;
  setPlaying(false);
  quiet(ca({ type: 'clear' }).then(() => announce('Feld geleert')));
}
function setPaint(on: boolean): void {
  paint = on;
  buttons.paint.setAttribute('aria-pressed', String(on));
  buttons.paint.textContent = on ? 'Malen: an' : 'Malen';
  controls.enableRotate = !on; // painting uses the primary pointer; rotate again when off
  announce(on ? (gameMode === 'water' ? 'Malen an: ziehen füllt oder leert Zellen' : 'Malen an: ziehen setzt oder löscht Zellen') : 'Malen aus: ziehen dreht die Ansicht');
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
  savedCursor[gameMode] = cursorIndex;
  cursorIndex = savedCursor[mode];
  gameMode = mode;
  modeSelect.select.value = mode;
  const isCa = mode === 'ca';
  const isWater = mode === 'water';
  fvmMesh.visible = mode === 'fvm';
  if (floor) floor.visible = isCa;
  if (columns) columns.visible = isCa;
  if (waterPlate) waterPlate.visible = isWater;
  if (waterMesh) waterMesh.visible = isWater;
  cursor.visible = false;
  for (const node of [buttons.random, buttons.clear, buttons.paint]) node.disabled = mode === 'fvm';
  for (const node of [ruleSelect.select, edgeSelect.select, sizeSelect.select, heightSelect.select]) node.disabled = !isCa;
  for (const field of caFields) field.hidden = isWater;
  for (const field of waterFields) field.hidden = !isWater;
  legend.hidden = !isCa;
  waterLegend.hidden = !isWater;
  auditLabel.textContent = '';
  if (mode === 'fvm' && paint) setPaint(false);
  homeSet = false;
  if (isCa) {
    setCursor(Math.min(cursorIndex, layout.rows * layout.cols - 1));
    setHome();
    if (caFrame) onCaFrame(caFrame);
    render();
    announce('Modus Spiel');
  } else if (isWater) {
    setCursor(Math.min(cursorIndex, wLayout.board.rows * wLayout.board.cols - 1));
    if (waterFrame) {
      // The volume is kept across mode switches (like the CA board).
      setHome();
      waterLabels(waterFrame);
      render();
      announce('Modus Wasser');
    } else {
      popLabel.textContent = '';
      ruleLabel.textContent = 'Wasser';
      quiet(startWater().then(() => { if (gameMode !== 'water') return; setHome(); render(); announce('Modus Wasser'); }));
    }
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
waterEdgeSelect.select.addEventListener('change', () => {
  quiet(water({ type: 'profile', profileId: currentWaterProfileId() }).then(() => announce(`Rand: ${waterEdgeSelect.select.selectedOptions[0]?.textContent ?? ''}`)));
});
exchangeSelect.select.addEventListener('change', () => {
  quiet(water({ type: 'exchange', layerExchange: Number(exchangeSelect.select.value) }).then(() => announce(`Schichtausgleich ${exchangeText(Number(exchangeSelect.select.value))}`)));
});
sceneSelect.select.addEventListener('change', () => setWaterScene(sceneSelect.select.value as WaterSceneKind));
for (const s of [waterSizeSelect.select, layersSelect.select]) {
  s.addEventListener('change', () => {
    setPlaying(false);
    homeSet = false;
    quiet(startWater().then(() => {
      if (gameMode !== 'water') return;
      setHome();
      render();
      announce(`Wasser ${wLayout.board.rows} × ${wLayout.board.cols}, ${wLayout.layers} ${wLayout.layers === 1 ? 'Schicht' : 'Schichten'}`);
    }));
  });
}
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
  if (gameMode === 'water') return pickWater(wLayout, [o.x, o.y, o.z], [d.x, d.y, d.z], drawnWater());
  const drawn = caFrame && caFrame.rows === layout.rows && caFrame.cols === layout.cols ? caFrame : null;
  return pickRay(layout, [o.x, o.y, o.z], [d.x, d.y, d.z], drawn, heightMode, COLUMN_MAX);
}
/** The water levels as drawn, or null while the frame does not match the layout. */
function drawnWater(): Float32Array | null {
  const b = wLayout.board;
  return waterFrame && waterFrame.rows === b.rows && waterFrame.cols === b.cols && waterFrame.layers === wLayout.layers ? waterFrame.water : null;
}
/** Whether a cell counts as "on": a living cell, or a sheet cell at least half full over its depth. */
function cellOn(i: number): boolean {
  if (gameMode === 'water') { const w = drawnWater(); return w !== null && depthColumnFilled(wLayout, w, i); }
  return caFrame !== null && caFrame.col[i] !== 0;
}
const hasFrame = (): boolean => (gameMode === 'water' ? drawnWater() !== null : caFrame !== null);
const onOff = (value: 0 | 1): string => (gameMode === 'water' ? (value === 1 ? 'gefüllt' : 'leer') : (value === 1 ? 'lebend' : 'leer'));
/** Sends a cell edit; false (nothing sent) while a board start is in flight (stale layout). */
function edit(cells: number[], value: 0 | 1): boolean {
  if (cells.length === 0 || startsInFlight > 0) return false;
  // Water: an edit fills or empties the sheet cell through every layer (what is clicked is a column of depth).
  if (gameMode === 'water') quiet(water({ type: 'pour', cells: cells.flatMap((i) => depthColumn(wLayout, i)), value }));
  else quiet(ca({ type: 'edit', cells, value }));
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
  if (gameMode === 'fvm' || (e.pointerType === 'mouse' && e.button !== 0) || stroke !== null) return;
  stroke = { id: e.pointerId, x: e.clientX, y: e.clientY, value: null, seen: new Set(), moved: false };
  if (paint) {
    const i = cellAt(e.clientX, e.clientY);
    if (i >= 0 && hasFrame()) {
      stroke.value = cellOn(i) ? 0 : 1;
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
      if (i >= 0 && hasFrame()) { stroke.value = cellOn(i) ? 0 : 1; if (edit([i], stroke.value)) stroke.seen.add(i); }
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
    if (s.seen.size > 0) announce(`${s.seen.size} Zellen ${gameMode === 'water' ? (s.value === 1 ? 'gefüllt' : 'geleert') : (s.value === 1 ? 'gesetzt' : 'gelöscht')}`);
    return;
  }
  // View mode: a still tap toggles one cell; a moved pointer was a rotation. No time limit:
  // a busy main thread (slow device) must not turn a tap into nothing (first gate run, G4).
  if (!s.moved) {
    const i = cellAt(e.clientX, e.clientY);
    if (i >= 0 && hasFrame()) {
      const value = cellOn(i) ? 0 : 1;
      if (!edit([i], value)) { announce('Feld wird neu aufgebaut, bitte erneut tippen'); return; }
      setCursor(i);
      announce(`Reihe ${Math.floor(i / grid().cols) + 1}, Spalte ${(i % grid().cols) + 1}: ${onOff(value)}`);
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
  if (e.target === canvas && gameMode !== 'fvm') {
    const { rows: gridRows, cols: gridCols } = grid();
    const r = Math.floor(cursorIndex / gridCols);
    const c = cursorIndex % gridCols;
    const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    const move = moves[e.key];
    if (move) {
      e.preventDefault();
      const nr = Math.min(gridRows - 1, Math.max(0, r + move[0]));
      const nc = Math.min(gridCols - 1, Math.max(0, c + move[1]));
      setCursor(nr * gridCols + nc);
      cursor.visible = true;
      render();
      announce(`Reihe ${nr + 1}, Spalte ${nc + 1}: ${onOff(cellOn(cursorIndex) ? 1 : 0)}`);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const value = cellOn(cursorIndex) ? 0 : 1;
      cursor.visible = true;
      if (!edit([cursorIndex], value)) { announce('Feld wird neu aufgebaut, bitte erneut versuchen'); return; }
      announce(`Reihe ${r + 1}, Spalte ${c + 1}: ${onOff(value)}`);
      return;
    }
  }
  if (onButton && (e.key === ' ' || e.key === 'Enter')) return; // the focused control handles its own activation
  switch (e.key) {
    case ' ': e.preventDefault(); if (portFailed === null) togglePlay(); break;
    case 'n': case 'N': stepOnce(); break;
    case 'r': case 'R': randomize(); break;
    case 'c': case 'C': clearBoard(); break;
    case 'm': case 'M': if (gameMode !== 'fvm') setPaint(!paint); break;
    case 'h': case 'H': if (gameMode === 'ca') setHeightMode(heightMode === 'age' ? 'state' : 'age'); break;
    case '+': { const i = TEMPI.indexOf(tempo as (typeof TEMPI)[number]); setTempo(TEMPI[Math.min(TEMPI.length - 1, i + 1)]!); break; }
    case '-': { const i = TEMPI.indexOf(tempo as (typeof TEMPI)[number]); setTempo(TEMPI[Math.max(0, i - 1)]!); break; }
    default: break;
  }
});
canvas.addEventListener('focus', () => { if (gameMode !== 'fvm') { cursor.visible = true; render(); } });
canvas.addEventListener('blur', () => { cursor.visible = false; render(); });

// ---------------------------------------------------------------- context loss
canvas.addEventListener('webglcontextlost', () => {
  contextLost = true;
  workerLabel.textContent = `${modeNote} · Grafikkontext verloren, warte auf Wiederherstellung`;
  announce('Grafikkontext verloren');
});
canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  for (const mesh of [fvmMesh, columns, floor, waterMesh, waterPlate]) {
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
    /** Loads explicit water levels (binary32 bit patterns per volume cell) under an evidenced row; resolves after the frame arrived. */
    loadWater: (profileId: string, rows: number, cols: number, layers: number, layerExchange: number, bits: number[]) =>
      water({ type: 'init', profileId, rows, cols, layers, layerExchange, water: new Float32Array(Uint32Array.from(bits).buffer) }).then(() => undefined),
    /** Copy of the water state as bit patterns (for per-tick parity checks against the contract). */
    waterState: () => (waterFrame
      ? { tick: waterFrame.tick, profileId: waterFrame.profileId, rows: waterFrame.rows, cols: waterFrame.cols, layers: waterFrame.layers,
        layerExchange: waterFrame.layerExchange, massFloat64: waterFrame.massFloat64, layersIdentical: waterFrame.layersIdentical,
        diagnostics: { ...waterFrame.diagnostics }, audit: { ...waterFrame.audit },
        wBits: Array.from(new Uint32Array(waterFrame.water.buffer, waterFrame.water.byteOffset, waterFrame.water.length)) }
      : null),
    advance: (steps: number) => advance(steps).then(() => undefined),
    /**
     * Screen point of cell i's visible top (column top if alive, floor otherwise); picking is by visible geometry.
     * Water: the centre of the cell's front-most drawn water (else its back plate tile). From an oblique view
     * water of ANOTHER cell in a layer in front can cover that point; the gates use it on volumes where it cannot.
     */
    cellClientPoint: (i: number) => {
      if (gameMode === 'water') {
        const v = new THREE.Vector3(...waterCellPoint(wLayout, drawnWater(), i)).project(camera);
        const rect = canvas.getBoundingClientRect();
        return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
      }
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
      waterTick: waterFrame?.tick ?? 0, waterRows: waterFrame?.rows ?? 0, waterCols: waterFrame?.cols ?? 0, waterLayers: waterFrame?.layers ?? 0,
      waterProfileId: waterFrame?.profileId ?? '', waterExchange: waterFrame?.layerExchange ?? 0, waterMass: waterFrame?.massFloat64 ?? 0,
      waterSeed, waterScene: sceneSelect.select.value, waterAudit: waterFrame ? { ...waterFrame.audit } : null,
      waterLayersIdentical: waterFrame?.layersIdentical ?? null,
      waterVisible: waterMesh?.visible ?? false, columnsVisible: columns?.visible ?? false,
      plateVisible: waterPlate?.visible ?? false, floorVisible: floor?.visible ?? false, fvmVisible: fvmMesh.visible,
      cursorUpright: cursor.rotation.x !== 0, cursorPosition: cursor.position.toArray(),
      legendShown: !legend.hidden, waterLegendShown: !waterLegend.hidden, startsInFlight,
      waterMatrices: waterMesh ? Array.from(waterMesh.instanceMatrix.array) : [],
      memory: { ...renderer.info.memory },
    }),
  }),
});

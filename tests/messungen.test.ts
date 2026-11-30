import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * messungen/indikatoren.json: an indicator register over the committed evidence.
 * Every indicator is re-derived from its source file on each run, so the register
 * cannot silently go stale, and every evidence JSON must be covered by at least one
 * indicator, so new evidence cannot stay unmeasured. Indicators, not verdicts.
 */

const root = fileURLToPath(new URL('../../', import.meta.url));

type Soll = { readonly op: 'eq' | 'le' | 'ge'; readonly grenze: number | boolean } | { readonly op: 'between'; readonly grenze: readonly [number, number] };
type Messung = { readonly zeiger: string } | { readonly op: 'absdiff' | 'length' | 'count' | 'sumlength' | 'countFail'; readonly zeiger: readonly string[] };
interface Indikator {
  readonly id: string;
  readonly frage: string;
  readonly name: string;
  readonly quelle: string;
  readonly messung: Messung;
  readonly soll: Soll;
  readonly wert: number | boolean;
  readonly einheit: string;
  readonly roadmap: string;
  readonly claimGrenze: string;
}

const register = JSON.parse(readFileSync(join(root, 'messungen/indikatoren.json'), 'utf8')) as {
  readonly schema: string;
  readonly indikatoren: readonly Indikator[];
};

/** RFC 6901 JSON pointer; a missing token is an error, never `undefined`. */
export function resolvePointer(doc: unknown, pointer: string): unknown {
  if (pointer === '') return doc;
  if (!pointer.startsWith('/')) throw new Error(`not a JSON pointer: ${pointer}`);
  let current: unknown = doc;
  for (const raw of pointer.slice(1).split('/')) {
    const token = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, token)) {
      throw new Error(`pointer ${pointer}: token "${token}" missing`);
    }
    current = (current as Record<string, unknown>)[token];
  }
  return current;
}

function asArray(value: unknown, pointer: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`${pointer} is not an array`);
  return value;
}

function asNumber(value: unknown, pointer: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${pointer} is not a finite number`);
  return value;
}

function asObject(value: unknown, pointer: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${pointer} is not an object`);
  return value as Record<string, unknown>;
}

export function measure(doc: unknown, messung: Messung): number | boolean {
  if (!('op' in messung)) {
    const value = resolvePointer(doc, messung.zeiger);
    if (typeof value !== 'number' && typeof value !== 'boolean') throw new Error(`${messung.zeiger} is neither number nor boolean`);
    return value;
  }
  const [first = '', second = ''] = messung.zeiger;
  switch (messung.op) {
    case 'absdiff':
      return Math.abs(asNumber(resolvePointer(doc, first), first) - asNumber(resolvePointer(doc, second), second));
    case 'length':
      return asArray(resolvePointer(doc, first), first).length;
    case 'sumlength':
      return messung.zeiger.reduce((sum, pointer) => sum + asArray(resolvePointer(doc, pointer), pointer).length, 0);
    case 'count':
      return Object.keys(asObject(resolvePointer(doc, first), first)).length;
    case 'countFail':
      // Entries of an object whose verdict fields contain at least one "FAIL".
      return Object.values(asObject(resolvePointer(doc, first), first)).filter((entry) =>
        Object.values(asObject(entry, first)).includes('FAIL')).length;
  }
}

export function holds(value: number | boolean, soll: Soll): boolean {
  switch (soll.op) {
    case 'eq':
      return value === soll.grenze;
    case 'le':
      return typeof value === 'number' && typeof soll.grenze === 'number' && value <= soll.grenze;
    case 'ge':
      return typeof value === 'number' && typeof soll.grenze === 'number' && value >= soll.grenze;
    case 'between':
      return typeof value === 'number' && value >= soll.grenze[0] && value <= soll.grenze[1];
  }
}

function evidenceJsonFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return evidenceJsonFiles(path);
    return name.endsWith('.json') ? [relative(root, path).split('\\').join('/')] : [];
  });
}

// Raw input logs of the replay (hashed by fvm-ab-v1.json) carry no indicator of their own.
const NOT_AN_INDICATOR_SOURCE = new Set(['evidence/replay/log-a.json', 'evidence/replay/log-b.json', 'evidence/replay/log-c.json']);

test('register: schema, unique ids, complete fields', () => {
  assert.equal(register.schema, 'golhex-messungen-indikatoren-v1');
  assert.ok(register.indikatoren.length >= 20);
  const ids = register.indikatoren.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate indicator id');
  for (const i of register.indikatoren) {
    for (const field of ['id', 'frage', 'name', 'quelle', 'einheit', 'roadmap', 'claimGrenze'] as const) {
      assert.ok(typeof i[field] === 'string' && i[field].length > 0, `${i.id}: ${field} empty`);
    }
    assert.match(i.id, /^[a-z0-9]+(\.[a-z0-9-]+)+$/, `${i.id}: id format`);
    assert.match(i.roadmap, /^ROADMAP-#\d+$/, `${i.id}: roadmap reference`);
  }
});

test('every indicator is re-derived from its evidence and equals the committed snapshot', () => {
  for (const i of register.indikatoren) {
    const doc: unknown = JSON.parse(readFileSync(join(root, i.quelle), 'utf8'));
    assert.deepEqual(measure(doc, i.messung), i.wert, `${i.id}: evidence changed; update messungen/indikatoren.json deliberately`);
  }
});

test('every indicator holds its bound (indicator, not a verdict)', () => {
  for (const i of register.indikatoren) {
    assert.ok(holds(i.wert, i.soll), `${i.id}: ${JSON.stringify(i.wert)} violates ${i.soll.op} ${JSON.stringify(i.soll.grenze)}`);
  }
});

test('coverage: every evidence JSON feeds at least one indicator', () => {
  const sources = new Set(register.indikatoren.map((i) => i.quelle));
  const uncovered = evidenceJsonFiles(join(root, 'evidence')).filter((f) => !sources.has(f) && !NOT_AN_INDICATOR_SOURCE.has(f));
  assert.deepEqual(uncovered, [], 'new evidence without an indicator in messungen/indikatoren.json');
});

test('messungen/README.md lists exactly the registered indicators', () => {
  const readme = readFileSync(join(root, 'messungen/README.md'), 'utf8');
  const listed = [...readme.matchAll(/^\| `([a-z0-9.-]+)` \|/gm)].map((m) => m[1]);
  assert.deepEqual(listed, register.indikatoren.map((i) => i.id));
});

test('negative controls: the checker rejects wrong snapshots, broken pointers and violated bounds', () => {
  const doc = { a: { b: [1, 2, 3] }, n: 0.5, f: { x: { v: 'FAIL' }, y: { v: 'PASS' } }, 'k/~': 7 };
  assert.equal(measure(doc, { zeiger: '/k~1~0' }), 7);
  assert.equal(measure(doc, { op: 'length', zeiger: ['/a/b'] }), 3);
  assert.equal(measure(doc, { op: 'countFail', zeiger: ['/f'] }), 1);
  assert.throws(() => measure(doc, { zeiger: '/a/missing' }), /missing/);
  assert.throws(() => measure(doc, { zeiger: '/a' }), /neither/);
  assert.throws(() => measure(doc, { op: 'length', zeiger: ['/n'] }), /not an array/);
  assert.equal(holds(0.5, { op: 'le', grenze: 0.4 }), false);
  assert.equal(holds(0.5, { op: 'between', grenze: [0.6, 1] }), false);
  assert.equal(holds(true, { op: 'ge', grenze: 1 }), false);
  assert.equal(holds(1, { op: 'eq', grenze: true }), false);
});

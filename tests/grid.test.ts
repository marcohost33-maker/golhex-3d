import assert from 'node:assert/strict';
import test from 'node:test';
import {
  axialToCartesian,
  cartesianToAxial,
  hexRound,
  neighbors,
  type GridShape,
  type HexCoord3,
} from '../src/hex/grid.js';

// Geometry invariants for the hex layer that core.test.ts does not cover:
// hexRound (previously exported but untested), neighbor symmetry, boundary
// truncation counts, and the lateral-isotropy distance invariant that the
// FVM operator (docs/FVM_operator.md) relies on (d_xy = a*sqrt(3) for ALL six
// lateral directions).

test('hexRound is the identity on integer axial coordinates', () => {
  for (let q = -3; q <= 3; q += 1) {
    for (let r = -3; r <= 3; r += 1) {
      assert.deepEqual(hexRound(q, r), [q, r]);
    }
  }
});

test('hexRound snaps every in-cell point back to its cell (pixel-to-hex path)', () => {
  // Points strictly inside a cell's inradius (sqrt(3)/2 * radius) belong to
  // that cell; cartesianToAxial + hexRound must recover the cell exactly.
  for (const radius of [1, 0.5, 2.5]) {
    const rho = 0.45 * Math.sqrt(3) * radius; // < inradius, with safety margin
    for (let q = -2; q <= 2; q += 1) {
      for (let r = -2; r <= 2; r += 1) {
        const [cx, cy] = axialToCartesian(q, r, radius);
        for (let k = 0; k < 12; k += 1) {
          const angle = (Math.PI / 6) * k;
          const [fq, fr] = cartesianToAxial(cx + rho * Math.cos(angle), cy + rho * Math.sin(angle), radius);
          assert.deepEqual(hexRound(fq, fr), [q, r], `cell (${q},${r}) radius ${radius} angle ${k * 30}deg`);
        }
      }
    }
  }
});

test('hexRound normalises -0 to +0 (stable canonical output)', () => {
  const [q, r] = hexRound(-0.2, 0.1);
  assert.ok(Object.is(q, 0), `q must be +0, got ${Object.is(q, -0) ? '-0' : q}`);
  assert.ok(Object.is(r, 0), `r must be +0, got ${Object.is(r, -0) ? '-0' : r}`);
});

test('hexRound fails closed on non-finite input', () => {
  assert.throws(() => hexRound(Number.NaN, 0), RangeError);
  assert.throws(() => hexRound(0, Number.POSITIVE_INFINITY), RangeError);
});

test('neighborhood is symmetric: b in N(a) implies a in N(b)', () => {
  const shape: GridShape = { width: 4, height: 3, depth: 3 };
  const contains = (list: readonly HexCoord3[], c: HexCoord3): boolean =>
    list.some((n) => n.q === c.q && n.r === c.r && n.z === c.z);
  for (let z = 0; z < shape.depth; z += 1) {
    for (let r = 0; r < shape.height; r += 1) {
      for (let q = 0; q < shape.width; q += 1) {
        const coord = { q, r, z };
        for (const neighbor of neighbors(coord, shape)) {
          assert.ok(contains(neighbors(neighbor, shape), coord),
            `asymmetric pair ${JSON.stringify(coord)} <-> ${JSON.stringify(neighbor)}`);
        }
      }
    }
  }
});

test('boundary truncation yields the expected neighbor counts', () => {
  // Single cell: no neighbors at all.
  assert.equal(neighbors({ q: 0, r: 0, z: 0 }, { width: 1, height: 1, depth: 1 }).length, 0);
  // Corner (0,0,0) of a 2x2x2 grid: lateral (1,0) and (0,1) stay inside,
  // (1,-1)/(0,-1)/(-1,0)/(-1,1) leave the rectangle; vertical only z+1.
  assert.equal(neighbors({ q: 0, r: 0, z: 0 }, { width: 2, height: 2, depth: 2 }).length, 3);
});

test('all six lateral neighbors are equidistant (FVM d_xy = radius*sqrt(3))', () => {
  const shape: GridShape = { width: 5, height: 5, depth: 1 };
  const center = { q: 2, r: 2, z: 0 };
  const [cx, cy] = axialToCartesian(center.q, center.r);
  const lateral = neighbors(center, shape).filter((n) => n.z === center.z);
  assert.equal(lateral.length, 6);
  for (const n of lateral) {
    const [nx, ny] = axialToCartesian(n.q, n.r);
    const distance = Math.hypot(nx - cx, ny - cy);
    assert.ok(Math.abs(distance - Math.sqrt(3)) < 1e-12,
      `neighbor (${n.q},${n.r}) at distance ${distance}, expected sqrt(3)`);
  }
});

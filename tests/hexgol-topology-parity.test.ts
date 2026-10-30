import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  buildHexGolOddRNeighborTable,
  createOddRRectEmbedding,
  embeddedAxialToOddR,
  oddRToEmbeddedAxial,
} from '../src/engines/hexgol-topology.js';

const contract = JSON.parse(
  readFileSync(resolve(process.cwd(), 'contracts/golhex-planar-golden-v1.json'), 'utf8'),
) as {
  topology: {
    rows: number;
    cols: number;
    neighborTable: readonly number[];
  };
};

test('odd-r <-> axial embedding round-trips every source cell', () => {
  const { rows, cols } = contract.topology;
  const embedding = createOddRRectEmbedding(rows, cols);
  let valid = 0;

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const axial = oddRToEmbeddedAxial(embedding, row, col);
      assert.deepEqual(
        embeddedAxialToOddR(embedding, axial.q, axial.r),
        { row, col },
      );
      valid += 1;
    }
  }

  assert.equal(valid, rows * cols);
  assert.equal(
    [...embedding.mask].reduce((sum, value) => sum + value, 0),
    rows * cols,
  );
  // The embedding is intentionally wider than the source rectangle for rows>2:
  // this proves a mask is load-bearing rather than decorative.
  assert.ok(embedding.shape.width * embedding.shape.height > rows * cols);
});

test('axial embedding reproduces HexGol odd-r edge topology byte-for-byte', () => {
  const { rows, cols, neighborTable } = contract.topology;
  assert.deepEqual(
    [...buildHexGolOddRNeighborTable(rows, cols)],
    neighborTable,
  );
});

test('padding cells in the axial bounding rectangle never map to source cells', () => {
  const { rows, cols } = contract.topology;
  const embedding = createOddRRectEmbedding(rows, cols);
  let padding = 0;
  for (let r = 0; r < embedding.shape.height; r += 1) {
    for (let q = 0; q < embedding.shape.width; q += 1) {
      const mapped = embeddedAxialToOddR(embedding, q, r);
      if (mapped === null) padding += 1;
    }
  }
  assert.ok(padding > 0);
  assert.equal(
    padding + rows * cols,
    embedding.shape.width * embedding.shape.height,
  );
});

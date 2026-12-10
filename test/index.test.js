import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseStl, meshToStep, stlToStep, weld } from '../src/index.js';

// 10 x 20 x 30 mm box, 12 outward-facing triangles
const V = [[0, 0, 0], [10, 0, 0], [10, 20, 0], [0, 20, 0], [0, 0, 30], [10, 0, 30], [10, 20, 30], [0, 20, 30]];
const F = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];

function binaryStl(faces) {
  const buf = new ArrayBuffer(84 + faces.length * 50); const dv = new DataView(buf);
  dv.setUint32(80, faces.length, true);
  faces.forEach((f, t) => f.forEach((vi, j) => V[vi].forEach((c, k) => dv.setFloat32(84 + t * 50 + 12 + (j * 3 + k) * 4, c, true))));
  return buf;
}
function asciiStl(faces) {
  const body = faces.map((f) => `  facet normal 0 0 0\n    outer loop\n${f.map((vi) => `      vertex ${V[vi].join(' ')}`).join('\n')}\n    endloop\n  endfacet`).join('\n');
  return new TextEncoder().encode(`solid box\n${body}\nendsolid box\n`);
}
const count = (s, re) => (s.match(re) || []).length;

test('binary cube STL -> closed solid with 12 faces', () => {
  const step = stlToStep(binaryStl(F), { name: 'cube' });
  assert.ok(step.startsWith('ISO-10303-21;'));
  assert.ok(step.trimEnd().endsWith('END-ISO-10303-21;'));
  assert.equal(count(step, /MANIFOLD_SOLID_BREP\(/g), 1);
  assert.equal(count(step, /CLOSED_SHELL\(/g), 1);
  assert.equal(count(step, /ADVANCED_FACE\(/g), 12);
  assert.equal(count(step, /VERTEX_POINT\(/g), 8);
  assert.equal(count(step, /EDGE_CURVE\(/g), 18);
  assert.match(step, /SI_UNIT\(\.MILLI\.,\.METRE\.\)/);
  assert.match(step, /PRODUCT\('cube','cube'/);
});

test('ASCII cube STL gives the same mesh as binary', () => {
  const a = parseStl(asciiStl(F)); const b = parseStl(new Uint8Array(binaryStl(F)));
  assert.deepEqual(a, b);
  assert.equal(a.positions.length, 8 * 3);
  assert.equal(a.indices.length, 12 * 3);
  assert.equal(count(meshToStep(a), /ADVANCED_FACE\(/g), 12);
});

test('open mesh -> shell-based surface model', () => {
  const step = stlToStep(binaryStl(F.slice(2))); // no bottom
  assert.equal(count(step, /SHELL_BASED_SURFACE_MODEL\(/g), 1);
  assert.equal(count(step, /OPEN_SHELL\(/g), 1);
  assert.equal(count(step, /MANIFOLD_SOLID_BREP\(/g), 0);
  assert.equal(count(step, /ADVANCED_FACE\(/g), 10);
});

test('weld merges corners and drops collapsed triangles', () => {
  const r = weld([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0.000001, 0, 0, 1, 1, 1]);
  assert.deepEqual(r.positions, [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 1]);
  assert.deepEqual(r.indices, [0, 1, 2]);
});

test('name is sanitised and unit is checked', () => {
  const mesh = parseStl(binaryStl(F));
  assert.match(meshToStep(mesh, { name: "it's a part" }), /PRODUCT\('it_s_a_part'/);
  assert.match(meshToStep(mesh, { unit: 'cm' }), /SI_UNIT\(\.CENTI\.,\.METRE\.\)/);
  assert.throws(() => meshToStep(mesh, { unit: 'inch' }));
  assert.throws(() => parseStl(new TextEncoder().encode('hello')));
});

test('CLI writes a .step file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stl-to-step-'));
  const input = join(dir, 'box.stl'); writeFileSync(input, new Uint8Array(binaryStl(F)));
  const cli = fileURLToPath(new URL('../bin/stl-to-step.js', import.meta.url));
  execFileSync(process.execPath, [cli, input]);
  assert.ok(readFileSync(join(dir, 'box.step'), 'utf8').startsWith('ISO-10303-21;'));
});

// Round trip through OpenCascade (occt-import-js). Dev-only, not a dependency:
// set OCCT_IMPORT_JS to its folder, or it is looked up in ../cadhop/node_modules or node_modules.
const here = fileURLToPath(new URL('.', import.meta.url));
const occtDir = [process.env.OCCT_IMPORT_JS, join(here, '../../cadhop/node_modules/occt-import-js'), join(here, '../node_modules/occt-import-js')]
  .find((p) => p && existsSync(join(p, 'package.json')));

test('round trip: OpenCascade reads the STEP back', { skip: occtDir ? false : 'occt-import-js not found' }, async () => {
  const occt = await createRequire(import.meta.url)(occtDir)();
  for (const [faces, nTri] of [[F, 12], [F.slice(2), 10]]) {
    const res = occt.ReadStepFile(new TextEncoder().encode(stlToStep(binaryStl(faces))), null);
    assert.ok(res.success);
    assert.equal(res.meshes.length, 1);
    const p = res.meshes[0].attributes.position.array;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i++) { lo[i % 3] = Math.min(lo[i % 3], p[i]); hi[i % 3] = Math.max(hi[i % 3], p[i]); }
    lo.forEach((v) => assert.ok(Math.abs(v) < 1e-6));
    [10, 20, 30].forEach((v, k) => assert.ok(Math.abs(hi[k] - v) < 1e-6, `max ${k}: ${hi[k]}`));
    assert.equal(res.meshes[0].index.array.length / 3, nTri);
  }
});

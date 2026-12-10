#!/usr/bin/env node
// Usage: stl-to-step input.stl [output.step]
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { parseStl, meshToStep } from '../src/index.js';

const [input, output] = process.argv.slice(2);
if (!input || input === '-h' || input === '--help') {
  console.log('Usage: stl-to-step input.stl [output.step]\nConverts a binary or ASCII STL to a STEP (AP214) file, millimetre units.');
  process.exit(input ? 0 : 1);
}
try {
  const out = output || input.slice(0, input.length - extname(input).length) + '.step';
  const mesh = parseStl(readFileSync(input));
  const triangles = mesh.indices.length / 3;
  if (!triangles) throw new Error('the STL has no usable triangles');
  writeFileSync(out, meshToStep(mesh, { name: basename(input, extname(input)) }));
  console.log(`${out}: ${triangles} triangles`);
} catch (e) {
  console.error('stl-to-step: ' + e.message);
  process.exit(1);
}

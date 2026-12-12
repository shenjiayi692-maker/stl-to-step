# stl-to-step

Convert a triangle mesh (STL) to a STEP file (ISO 10303-21, AP214).

- Plain ESM JavaScript, no dependencies.
- Runs in browsers and in Node 18+.
- Reads binary and ASCII STL.

Online version without installing anything: https://cadhop.com/stl-to-step/ (runs in your browser, files are not uploaded).

## What it does

Each triangle of the mesh becomes one flat (planar) face in the STEP file. Corners that share a position are merged first, so neighbouring faces share edges.

- If the mesh is closed (every edge is shared by exactly two triangles), the result is a solid: `MANIFOLD_SOLID_BREP`.
- Otherwise it is a surface model: `SHELL_BASED_SURFACE_MODEL` with an open shell.

Coordinates are written as they are in the STL. The unit is millimetres by default.

## Limitations

Read this before you use it. A STEP file made from a mesh is still a mesh inside a CAD program.

- Every triangle becomes its own flat face. There is no recognition of planes, cylinders or other shapes, so a flat side made of 2 triangles stays 2 faces, and a round hole stays many small flat faces.
- You cannot edit a hole by its diameter or a fillet by its radius. Features you would normally change in CAD are not there.
- Large meshes give large STEP files: each triangle adds roughly 1 KB (300,000 triangles is about 270 MB), and CAD programs get slow with many thousands of faces. The CadHop website refuses meshes over 300,000 triangles. In practice, reduce the mesh (for example with a decimate step in Blender or MeshLab) to the fewest triangles that still look right before converting.
- Triangles with zero area are left out. Non-manifold or badly broken meshes are written as a surface model, not a solid.

## Install

The package is not on the npm registry yet. Install it straight from GitHub:

```sh
npm install github:shenjiayi692-maker/stl-to-step
```

Then `import { stlToStep } from 'stl-to-step'` as usual.

## API

```js
import { parseStl, meshToStep, stlToStep } from 'stl-to-step';
```

### `stlToStep(buffer, options?) -> string`

STL bytes (`ArrayBuffer` or `Uint8Array`, binary or ASCII) to STEP text. Same as `meshToStep(parseStl(buffer), options)`.

```js
import { readFileSync, writeFileSync } from 'node:fs';
import { stlToStep } from 'stl-to-step';

writeFileSync('part.step', stlToStep(readFileSync('part.stl'), { name: 'part' }));
```

In a browser:

```js
const step = stlToStep(await file.arrayBuffer(), { name: 'part' });
const url = URL.createObjectURL(new Blob([step], { type: 'application/step' }));
```

### `parseStl(buffer) -> { positions, indices }`

Reads a binary or ASCII STL and merges corners that share a position (rounded to 5 decimals). Triangles that collapse when merged are dropped. Throws if the data is not an STL.

- `positions`: flat `[x, y, z, x, y, z, ...]`
- `indices`: three vertex indices per triangle

### `meshToStep(mesh, options?) -> string`

Writes `{ positions, indices }` (arrays or typed arrays) as STEP text. Use this if you already have a mesh, for example from three.js. The vertices should already be merged; triangles that do not share vertex indices are treated as separate, so the result will not be a closed solid.

Options:

- `name` (default `'converted'`): product name in the file. Characters other than letters, digits, `_` and `-` are replaced with `_`.
- `unit` (default `'mm'`): `'mm'`, `'cm'` or `'m'`. This only sets the unit label; coordinates are not scaled.

### `weld(corners) -> { positions, indices }`

The merge step on its own: takes a flat list of triangle corners `[x,y,z, x,y,z, x,y,z, ...]`.

## CLI

```sh
npx github:shenjiayi692-maker/stl-to-step input.stl [output.step]
```

(or `npx stl-to-step …` once it is installed in your project)

Without an output name it writes `input.step` next to the input file. Node only.

## Tests

```sh
npm test
```

One test reads the produced STEP back with OpenCascade through [occt-import-js](https://github.com/kovacsv/occt-import-js). It is not a dependency; the test is skipped unless it finds the package (set `OCCT_IMPORT_JS` to its folder, or install it locally with `npm install --no-save occt-import-js`).

## License

MIT

// stl-to-step: triangle mesh (STL) -> STEP AP214 text.
// Plain ESM, no dependencies, no DOM: runs in browsers and Node 18+.
//
// A mesh is { positions, indices }:
//   positions: flat xyz list (number[] or Float32Array/Float64Array)
//   indices:   flat list of vertex indices, three per triangle (number[] or Uint32Array)

const UNITS = { mm: '.MILLI.', cm: '.CENTI.', m: '$' };

// Number as a STEP REAL: 6 decimals, always with a dot, upper-case exponent.
const num = (n) => {
  if (Math.abs(n) < 1e-12) n = 0;
  let s = String(Number(n.toFixed(6)));
  if (!s.includes('.') && !s.includes('e')) s += '.';
  return s.replace('e', 'E');
};

/**
 * Merge triangle corners that share a position (rounded to 5 decimals) and
 * drop triangles that collapse as a result.
 * @param {ArrayLike<number>} tris flat corner list [x,y,z, x,y,z, x,y,z, ...]
 * @returns {{positions: number[], indices: number[]}}
 */
export function weld(tris) {
  const map = new Map(); const pos = []; const idx = [];
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i], y = tris[i + 1], z = tris[i + 2];
    const k = x.toFixed(5) + ',' + y.toFixed(5) + ',' + z.toFixed(5);
    let v = map.get(k);
    if (v === undefined) { v = pos.length / 3; map.set(k, v); pos.push(x, y, z); }
    idx.push(v);
  }
  // drop degenerate triangles (two corners welded together)
  const out = [];
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    if (a !== b && b !== c && a !== c) out.push(a, b, c);
  }
  return { positions: pos, indices: out };
}

const toBytes = (buf) => {
  if (buf instanceof Uint8Array) return buf;
  if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
  if (ArrayBuffer.isView(buf)) return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  throw new TypeError('parseStl expects an ArrayBuffer or Uint8Array');
};

/**
 * Read a binary or ASCII STL and weld its vertices.
 * @param {ArrayBuffer|Uint8Array} buffer
 * @returns {{positions: number[], indices: number[]}}
 */
export function parseStl(buffer) {
  const bytes = toBytes(buffer);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const corners = [];
  const binaryCount = bytes.byteLength >= 84 ? dv.getUint32(80, true) : -1;
  if (binaryCount >= 0 && 84 + binaryCount * 50 === bytes.byteLength) {
    // binary: 80-byte header, uint32 count, then 50 bytes per triangle (normal, 3 corners, attribute)
    for (let t = 0; t < binaryCount; t++) {
      const o = 84 + t * 50 + 12;
      for (let j = 0; j < 9; j++) corners.push(dv.getFloat32(o + j * 4, true));
    }
  } else {
    const text = new TextDecoder().decode(bytes);
    if (!/^\s*solid/i.test(text)) throw new Error('not a valid STL file (neither binary nor ASCII)');
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi;
    let m;
    // values are rounded to float32 so ASCII and binary STL of the same model give the same result
    while ((m = re.exec(text))) corners.push(Math.fround(+m[1]), Math.fround(+m[2]), Math.fround(+m[3]));
    if (corners.length % 9) throw new Error('ASCII STL has a facet without exactly 3 vertices');
    if (corners.some((v) => !Number.isFinite(v))) throw new Error('ASCII STL has a vertex that is not a number');
  }
  return weld(corners);
}

/**
 * Write a triangle mesh as STEP AP214 text. Every triangle becomes a planar face.
 * A closed mesh (every edge shared by exactly two triangles) is written as a
 * MANIFOLD_SOLID_BREP; anything else as a SHELL_BASED_SURFACE_MODEL.
 * Coordinates are written as given; `unit` only sets the unit label.
 * @param {{positions: ArrayLike<number>, indices: ArrayLike<number>}} mesh
 * @param {{name?: string, unit?: 'mm'|'cm'|'m'}} [options]
 * @returns {string}
 */
export function meshToStep({ positions, indices }, { name = 'converted', unit = 'mm' } = {}) {
  if (!(unit in UNITS)) throw new Error(`unit must be one of: ${Object.keys(UNITS).join(', ')}`);
  name = String(name).replace(/[^\w-]/g, '_') || 'converted';
  const L = []; let id = 0;
  const add = (s) => { id++; L.push(`#${id}=${s};`); return id; };
  const P = (i) => [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const unitV = (a) => { const l = len(a); return [a[0] / l, a[1] / l, a[2] / l]; };
  const pt = (p) => `CARTESIAN_POINT('',(${num(p[0])},${num(p[1])},${num(p[2])}))`;
  const dir = (d) => `DIRECTION('',(${num(d[0])},${num(d[1])},${num(d[2])}))`;

  // keep only triangles with real area
  const tris = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const n = cross(sub(P(b), P(a)), sub(P(c), P(a)));
    if (len(n) > 1e-12) tris.push([a, b, c, unitV(n)]);
  }
  // edge usage -> closed shell test
  const eKey = (a, b) => (a < b ? a + '_' + b : b + '_' + a);
  const use = new Map();
  for (const [a, b, c] of tris) for (const [u, v] of [[a, b], [b, c], [c, a]]) { const k = eKey(u, v); use.set(k, (use.get(k) || 0) + 1); }
  let closed = tris.length > 0; for (const n of use.values()) if (n !== 2) { closed = false; break; }

  // geometry entities first
  const vtx = new Map();
  const vertex = (i) => { if (!vtx.has(i)) vtx.set(i, add(`VERTEX_POINT('',#${add(pt(P(i)))})`)); return vtx.get(i); };
  const edges = new Map(); // key -> {id, from}
  const edge = (u, v) => {
    const k = eKey(u, v);
    if (!edges.has(k)) {
      const pu = P(u), pv = P(v), d = sub(pv, pu), l = len(d);
      const line = add(`LINE('',#${add(pt(pu))},#${add(`VECTOR('',#${add(dir(unitV(d)))},${num(l)})`)})`);
      edges.set(k, { id: add(`EDGE_CURVE('',#${vertex(u)},#${vertex(v)},#${line},.T.)`), from: u });
    }
    const e = edges.get(k);
    return add(`ORIENTED_EDGE('',*,*,#${e.id},${e.from === u ? '.T.' : '.F.'})`);
  };
  const faces = [];
  for (const [a, b, c, n] of tris) {
    const oe = [edge(a, b), edge(b, c), edge(c, a)];
    const loop = add(`EDGE_LOOP('',(${oe.map((x) => '#' + x).join(',')}))`);
    const bound = add(`FACE_OUTER_BOUND('',#${loop},.T.)`);
    const ref = unitV(sub(P(b), P(a)));
    const ax = add(`AXIS2_PLACEMENT_3D('',#${add(pt(P(a)))},#${add(dir(n))},#${add(dir(ref))})`);
    const plane = add(`PLANE('',#${ax})`);
    faces.push(add(`ADVANCED_FACE('',(#${bound}),#${plane},.T.)`));
  }
  const fl = faces.map((x) => '#' + x).join(',');
  const shell = add(`${closed ? 'CLOSED_SHELL' : 'OPEN_SHELL'}('',(${fl}))`);
  const body = closed ? add(`MANIFOLD_SOLID_BREP('${name}',#${shell})`) : add(`SHELL_BASED_SURFACE_MODEL('${name}',(#${shell}))`);

  // context, units, product structure
  const lenU = add(`(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(${UNITS[unit]},.METRE.))`);
  const angU = add(`(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))`);
  const solU = add(`(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())`);
  const unc = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-06),#${lenU},'distance_accuracy_value','confusion accuracy')`);
  const ctx = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lenU},#${angU},#${solU}))REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`);
  const origin = add(`AXIS2_PLACEMENT_3D('',#${add(pt([0, 0, 0]))},#${add(dir([0, 0, 1]))},#${add(dir([1, 0, 0]))})`);
  const rep = add(`${closed ? 'ADVANCED_BREP_SHAPE_REPRESENTATION' : 'MANIFOLD_SURFACE_SHAPE_REPRESENTATION'}('',(#${origin},#${body}),#${ctx})`);
  const appCtx = add(`APPLICATION_CONTEXT('core data for automotive mechanical design processes')`);
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${appCtx})`);
  const pc = add(`PRODUCT_CONTEXT('',#${appCtx},'mechanical')`);
  const prod = add(`PRODUCT('${name}','${name}','',(#${pc}))`);
  const pdf = add(`PRODUCT_DEFINITION_FORMATION('','',#${prod})`);
  const pdc = add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${appCtx},'design')`);
  const pd = add(`PRODUCT_DEFINITION('design','',#${pdf},#${pdc})`);
  const pds = add(`PRODUCT_DEFINITION_SHAPE('','',#${pd})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${rep})`);

  const now = new Date().toISOString().slice(0, 19);
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('converted mesh'),'2;1');\nFILE_NAME('${name}.step','${now}',(''),(''),'','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n${L.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
}

/**
 * Convenience: STL bytes -> STEP text.
 * @param {ArrayBuffer|Uint8Array} buffer
 * @param {{name?: string, unit?: 'mm'|'cm'|'m'}} [options]
 * @returns {string}
 */
export function stlToStep(buffer, options) {
  return meshToStep(parseStl(buffer), options);
}

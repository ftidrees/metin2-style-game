// Builds client/assets/world/{village,nature}.glb and the tree textures from the
// CC0 source packs listed in client/assets/world/LICENSES.md. The game itself has no
// dependencies; this is only needed to change the models. In a folder of its own:
//   npm i @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer sharp
//   node build-world-assets.mjs <jadewater pack> <stylized-nature-megakit/glTF> <output folder>
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { flatten, join, weld, quantize, mergeDocuments, unpartition, prune, transformMesh } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp'; import fs from 'fs';
await MeshoptSimplifier.ready;
const [,, JADE, NATURE, OUT] = process.argv; fs.mkdirSync(OUT, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const tris = d => d.getRoot().listMeshes().flatMap(m => m.listPrimitives()).reduce((a, p) => a + p.getIndices().getCount() / 3, 0);
const MODELS = { 'wall-plain': .7, 'wall-lattice': .8, 'wall-shop': .8, 'wall-door': .7, 'wall-upper': .7, 'tea-house-front': .75, 'wall-corner': 1,
  'roof-bay': .7, 'roof-end': .75, 'ridge-curl': 1, 'eave-roof': .65, 'gallery': .75, 'pagoda-base': .55, 'pagoda-storey': .5, 'pagoda-top': .5,
  'gate-house': .6, 'garden-wall': .6, 'garden-pillar': 1, 'moon-gate': .7, 'stone-lions': .5, 'dumpling-stall': .45, 'umbrella-stand': .5, 'great-drum': .6,
  'plum-tree': .6, 'willow': .6, 'bamboo-grove': .5, 'scholar-rock-large': 1, 'scholar-rock-small': 1, 'festival-lantern': .45, 'lantern-string': .5,
  'pavilion-six': .55, 'sampan': .8, 'water-wheel': .8, 'lotus-patch': .6, 'silk-rack': .7, 'water-platform': .7, 'stone-table': .6, 'potted-tree': .8, 'opera-stage': .55, 'mooring-post': .7 };
const all = new Document(); all.createScene('village'); let before = 0, after = 0;
for (const [name, ratio] of Object.entries(MODELS)) {
  const d = await io.read(`${JADE}/jadewater-${name}.glb`); before += tris(d);
  for (const a of d.getRoot().listAnimations()) a.dispose();
  for (const n of d.getRoot().listNodes()) if (/stair|steam|wisp/i.test(n.getName()) && name !== 'stair') n.dispose();
  await d.transform(flatten(), join({ keepNamed: false }), weld(), prune({ keepAttributes: true }));
  for (const p of d.getRoot().listMeshes().flatMap(m => m.listPrimitives())) { // flat-shaded parts split every vertex, so allow collapses across attribute seams
    const pos = Float32Array.from(p.getAttribute('POSITION').getArray()), nor = p.getAttribute('NORMAL'), col = p.getAttribute('COLOR_0'), n = pos.length / 3, at = new Float32Array(n * 6), e = [];
    for (let i = 0; i < n; i++) { nor.getElement(i, e); at.set(e.slice(0, 3), i * 6); col.getElement(i, e); at.set(e.slice(0, 3), i * 6 + 3); }
    const idx = Uint32Array.from(p.getIndices().getArray()); const [ni] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, at, 6, [.25, .25, .25, 1, 1, 1], null, Math.floor(idx.length * ratio / 3) * 3, .012, ['Permissive', 'Prune']);
    p.setIndices(d.createAccessor().setType('SCALAR').setArray(ni)); }
  await d.transform(prune({ keepAttributes: true }));
  // bake nodes into one mesh per model
  const nodes = d.getRoot().listNodes().filter(n => n.getMesh()); const mesh = d.createMesh(name);
  for (const n of nodes) { transformMesh(n.getMesh(), n.getWorldMatrix()); for (const p of n.getMesh().listPrimitives()) { const m = p.getMaterial().getName(); p.setName(m); mesh.addPrimitive(p); } n.dispose(); }
  const node = d.createNode(name).setMesh(mesh); d.getRoot().listScenes()[0].addChild(node);
  await d.transform(prune());
  after += tris(d); mergeDocuments(all, d);
}
const scene = all.getRoot().listScenes()[0]; for (const s of all.getRoot().listScenes().slice(1)) { for (const c of s.listChildren()) scene.addChild(c); s.dispose(); }
for (const n of scene.listChildren()) { let m = 0; const ps = n.getMesh().listPrimitives();
  for (const p of ps) for (const v of p.getAttribute('POSITION').getArray()) m = Math.max(m, Math.abs(v)); n.setScale([m, m, m]);
  for (const p of ps) { const q = (k, arr) => { const a = p.getAttribute(k); p.setAttribute(k, all.createAccessor().setType(a.getType()).setBuffer(a.getBuffer()).setNormalized(true).setArray(arr(a.getArray()))); };
    q('POSITION', a => Int16Array.from(a, v => Math.round(v / m * 32767))); q('NORMAL', a => Int8Array.from(a, v => Math.round(v * 127))); } }
await all.transform(prune(), unpartition()); all.getRoot().setDefaultScene(scene);
await io.write(`${OUT}/village.glb`, all); console.log('village tris', before, '->', after, (fs.statSync(`${OUT}/village.glb`).size / 1e6).toFixed(2) + 'MB');
// ---- trees: geometry only, two levels of detail, textures shipped separately
const nat = new Document(); const ns = nat.createScene('nature'), nb = nat.createBuffer(); const mats = {};
for (const [src, name] of [['CommonTree_1', 'oak'], ['CommonTree_3', 'elm'], ['Pine_2', 'pine']]) for (const lod of [0, 1]) {
  const d = await io.read(`${NATURE}/${src}.gltf`); for (const t of d.getRoot().listTextures()) t.dispose(); d.getRoot().listAnimations().forEach(a => a.dispose());
  await d.transform(flatten(), join({ keepNamed: false }), weld(), prune({ keepAttributes: true }));
  const mesh = nat.createMesh(name + lod);
  for (const n of d.getRoot().listNodes()) { if (!n.getMesh()) continue; transformMesh(n.getMesh(), n.getWorldMatrix());
    for (const p of n.getMesh().listPrimitives()) { const leaf = /lea[fv]/i.test(p.getMaterial().getName()); const key = name + (leaf ? '-leaf' : '-bark');
      let pos = p.getAttribute('POSITION').getArray().slice(), nor = p.getAttribute('NORMAL').getArray().slice(), uv = p.getAttribute('TEXCOORD_0').getArray().slice(), idx = Uint32Array.from(p.getIndices().getArray());
      if (!leaf) { const [ni] = MeshoptSimplifier.simplify(idx, Float32Array.from(pos), 3, Math.floor(idx.length * (lod ? .12 : .4) / 3) * 3, lod ? .05 : .012, ['Permissive']); idx = ni; }
      else if (lod) { // keep every second leaf card, slightly larger
        const parent = new Int32Array(pos.length / 3).map((_, i) => i); const f = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
        const byPos = new Map(); for (let i = 0; i < parent.length; i++) { const k = [0, 1, 2].map(c => pos[i * 3 + c].toFixed(4)).join(); if (byPos.has(k)) parent[f(i)] = f(byPos.get(k)); else byPos.set(k, i); }
        for (let i = 0; i < idx.length; i += 3) { parent[f(idx[i])] = f(idx[i + 1]); parent[f(idx[i + 1])] = f(idx[i + 2]); }
        const ids = [...new Set([...idx].map(f))]; const keep = new Set(ids.filter((_, i) => i % 5 < 2)); console.log(name, 'leaf cards', ids.length, '->', keep.size);
        idx = Uint32Array.from([...idx].filter((v, i) => keep.has(f(idx[i - i % 3])))); const c = {};
        for (let i = 0; i < parent.length; i++) { const r = f(i); const o = c[r] ??= [0, 0, 0, 0]; o[0] += pos[i * 3]; o[1] += pos[i * 3 + 1]; o[2] += pos[i * 3 + 2]; o[3]++; }
        for (let i = 0; i < parent.length; i++) { const o = c[f(i)]; for (let k = 0; k < 3; k++) { const m = o[k] / o[3]; pos[i * 3 + k] = m + (pos[i * 3 + k] - m) * 1.5; } } }
      // compact vertices
      const map = new Map(), P = [], N = [], U = [], I = []; for (const v of idx) { if (!map.has(v)) { map.set(v, map.size); P.push(...pos.slice(v * 3, v * 3 + 3)); N.push(...nor.slice(v * 3, v * 3 + 3)); U.push(...uv.slice(v * 2, v * 2 + 2)); } I.push(map.get(v)); }
      mats[key] ??= nat.createMaterial(key).setDoubleSided(leaf);
      const acc = (a, t) => nat.createAccessor().setArray(a).setType(t).setBuffer(nb);
      mesh.addPrimitive(nat.createPrimitive().setMaterial(mats[key]).setIndices(acc(map.size < 65535 ? Uint16Array.from(I) : Uint32Array.from(I), 'SCALAR')).setAttribute('POSITION', acc(Float32Array.from(P), 'VEC3')).setAttribute('NORMAL', acc(Float32Array.from(N), 'VEC3')).setAttribute('TEXCOORD_0', acc(Float32Array.from(U), 'VEC2')));
      console.log(name + lod, key, I.length / 3, 'tris'); } }
  ns.addChild(nat.createNode(name + lod).setMesh(mesh)); }
await nat.transform(quantize({ quantizePosition: 13, quantizeNormal: 8, quantizeTexcoord: 12 }), prune({ keepAttributes: true }), unpartition());
await io.write(`${OUT}/nature.glb`, nat); console.log('nature', (fs.statSync(`${OUT}/nature.glb`).size / 1e6).toFixed(2) + 'MB');
for (const [src, out, size, a] of [['Bark_NormalTree', 'bark-oak', 256], ['Bark_PineTree', 'bark-pine', 256], ['Leaves_NormalTree_C', 'leaf-oak', 512, 1], ['Leaf_Pine_C', 'leaf-pine', 512, 1]]) {
  let s = sharp(`${NATURE}/${src}.png`).resize(size, size); if (!a) s = s.removeAlpha(); await s.webp({ quality: a ? 82 : 76, alphaQuality: 90 }).toFile(`${OUT}/${out}.webp`); console.log(out, fs.statSync(`${OUT}/${out}.webp`).size); }

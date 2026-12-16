#!/usr/bin/env node
// Model import pipeline: incoming-models/{karts,helmets,drivers}/<name>/ -> public/models/<kind>/<id>.glb
// + the generated manifest src/game/importedModels.ts. See incoming-models/README.txt.
//
//   npm run models:import                 import every folder (folders starting with "_" are test placeholders: skipped)
//   npm run models:import -- --with-test  also import the _test-* placeholders
//   npm run models:import -- --only NAME  only (re)import that folder; the others keep their last good import
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as THREE from 'three';
import { NodeIO, Logger, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, textureCompress, flatten, join, reorder, quantize } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { loadThree, threeToGlb, textureBytes } from './convert.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const IN = process.env.MODELS_IN ?? path.join(ROOT, 'incoming-models');
const WORK = path.join(IN, '.work');
const OUT = path.join(ROOT, 'public/models');
const MANIFEST = path.join(ROOT, 'src/game/importedModels.ts');
const PREV = path.join(ROOT, 'dev/model-import/last-import.json');
const DIMS = JSON.parse(fs.readFileSync(process.env.MODELS_DIMS ?? path.join(ROOT, 'dev/model-import/game-dims.json'), 'utf8'));

const args = process.argv.slice(2);
const withTest = args.includes('--with-test');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;

const KINDS = { karts: { budget: 12000, out: 'karts' }, helmets: { budget: 3000, out: 'helmets' }, drivers: { budget: 8000, out: 'drivers' } };
const FORMATS = ['.glb', '.gltf', '.fbx', '.obj', '.stl'];
// real-world marques / sponsors: textures carrying them are not shipped (mesh only, our own paint)
const BRANDS = /mercedes|\bamg\b|petronas|ferrari|red ?bull|mclaren|alpine|renault|williams|haas|aston ?martin|alfa ?romeo|sauber|honda|toyota|porsche|\bbmw\b|\baudi\b|mobil ?1|castrol|pirelli|monster ?energy|rolex|heineken|marlboro|santander|aramco|oracle|tag ?heuer|bridgestone|michelin|\bpuma\b|\bnike\b|adidas|sparco|alpinestars|tony ?kart|\bsodi\b|\bcrg\b|birel|rotax|\biame\b|nuvolari/i;

const C = { red: (s) => `\x1b[31m${s}\x1b[0m`, yel: (s) => `\x1b[33m${s}\x1b[0m`, grn: (s) => `\x1b[32m${s}\x1b[0m`, dim: (s) => `\x1b[2m${s}\x1b[0m` };
const log = (...a) => console.log(...a);
const r3 = (v) => Math.round(v * 1000) / 1000;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const title = (s) => s.replace(/^_+/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();
/** three's PropertyBinding.sanitizeNodeName: what GLTFLoader names nodes at runtime */
const sanitize = (n) => n.replace(/\s/g, '_').replace(/[[\]\.:\/]/g, '');

class ImportError extends Error {}

// ------------------------------------------------------------------ io

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.WARN)).registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === '__MACOSX') continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else out.push(f);
    }
  };
  walk(dir);
  return out;
}

/** Unzips every archive of the folder into incoming-models/.work/<kind>/<name>/ and returns the directory to scan. */
function prepare(kind, name, dir) {
  const zips = listFiles(dir).filter((f) => /\.zip$/i.test(f));
  if (!zips.length) return dir;
  const w = path.join(WORK, kind, name);
  fs.rmSync(w, { recursive: true, force: true });
  fs.mkdirSync(w, { recursive: true });
  for (const f of listFiles(dir)) if (!/\.zip$/i.test(f)) fs.copyFileSync(f, path.join(w, path.basename(f)));
  for (const z of zips) {
    try {
      execFileSync('unzip', ['-q', '-o', z, '-d', path.join(w, path.basename(z, '.zip'))]);
    } catch (e) {
      throw new ImportError(`could not unzip ${path.basename(z)}: ${e.message.split('\n')[0]}`);
    }
  }
  // nested archives (CGTrader often zips per format)
  for (const z of listFiles(w).filter((f) => /\.zip$/i.test(f))) {
    try {
      execFileSync('unzip', ['-q', '-o', z, '-d', z.replace(/\.zip$/i, '')]);
    } catch {
      /* ignore */
    }
  }
  return w;
}

function pickModel(dir, cfg) {
  const files = listFiles(dir);
  if (cfg.file) {
    const f = files.find((x) => x.endsWith(cfg.file));
    if (!f) throw new ImportError(`model.json "file": ${cfg.file} not found`);
    return f;
  }
  for (const ext of FORMATS) {
    const hit = files.filter((f) => f.toLowerCase().endsWith(ext)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
    if (hit) return hit;
  }
  const seen = [...new Set(files.map((f) => path.extname(f).toLowerCase()).filter(Boolean))].join(' ');
  throw new ImportError(`no supported model file (need ${FORMATS.join(' ')}${/\.(blend|max|ma|mb|c4d|3ds|dae|usdz?|skp)\b/.test(seen) ? '; found only ' + seen + ' - export it to FBX/OBJ/GLB from that tool, or pick the FBX/OBJ download on CGTrader' : seen ? '; found ' + seen : ''})`);
}

async function readDocument(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.glb' || ext === '.gltf') return { doc: await io.read(file), textures: null };
  const { scene, textures, dir } = await loadThree(file);
  const doc = await io.readBinary(await threeToGlb(scene));
  // re-attach the original texture images
  let missing = 0;
  for (const mat of doc.getRoot().listMaterials()) {
    const t = textures.get(mat.getName());
    if (!t) continue;
    for (const [slot, src] of Object.entries(t)) {
      const img = await textureBytes(src, dir);
      if (!img || !/\.(png|jpe?g|webp)$/i.test(img.name)) {
        missing++;
        continue;
      }
      const tex = doc.createTexture(img.name).setImage(new Uint8Array(img.bytes)).setMimeType(/\.png$/i.test(img.name) ? 'image/png' : /\.webp$/i.test(img.name) ? 'image/webp' : 'image/jpeg').setURI(img.name);
      if (slot === 'map') mat.setBaseColorTexture(tex);
      else if (slot === 'normalMap') mat.setNormalTexture(tex);
      else if (slot === 'emissiveMap') mat.setEmissiveTexture(tex).setEmissiveFactor([1, 1, 1]);
      else if (slot === 'aoMap') mat.setOcclusionTexture(tex);
    }
  }
  if (missing) log(C.yel(`    ! ${missing} texture(s) not found or not png/jpg/webp (tga/psd/dds are skipped) - material colours kept`));
  return { doc, textures };
}

// ------------------------------------------------------------------ scene helpers

const M4 = (a) => new THREE.Matrix4().fromArray(a);
const box3 = (b) => new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max));

/** Puts every scene root under one node so the whole model can be re-oriented / scaled / moved. */
function wrapRoot(doc) {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const root = doc.createNode('bk_root');
  for (const c of scene.listChildren()) {
    scene.removeChild(c);
    root.addChild(c);
  }
  scene.addChild(root);
  return { scene, root };
}
function setMatrix(node, m) {
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  m.decompose(p, q, s);
  node.setTranslation(p.toArray()).setRotation(q.toArray()).setScale(s.toArray());
}
function meshNodes(scene) {
  const out = [];
  scene.traverse((n) => n.getMesh() && out.push(n));
  return out;
}
function tris(doc) {
  let t = 0;
  for (const m of doc.getRoot().listMeshes())
    for (const p of m.listPrimitives()) {
      if (p.getMode() !== 4) continue;
      const i = p.getIndices();
      t += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3;
    }
  return Math.round(t);
}
function ancestors(n) {
  const out = [];
  let p = n.getParentNode();
  while (p) {
    out.push(p);
    p = p.getParentNode();
  }
  return out;
}
function deepDispose(n) {
  for (const c of n.listChildren()) deepDispose(c);
  n.dispose();
}
/** Triangles per material (for paintable defaults). */
function materialWeights(doc) {
  const w = new Map();
  for (const m of doc.getRoot().listMeshes())
    for (const p of m.listPrimitives()) {
      const mat = p.getMaterial();
      if (!mat) continue;
      const i = p.getIndices();
      w.set(mat, (w.get(mat) ?? 0) + (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3);
    }
  return w;
}
function defaultPaintable(doc, kind) {
  const like = { karts: /paint|body|chassis|livery|fairing|carros|shell|hull|main|colou?r|plastic|panel/i, helmets: /shell|paint|helmet|lid|main|colou?r|body/i, drivers: /suit|cloth|overall|jacket|pants|body|uniform|torso/i }[kind];
  const not = /glass|visor|window|tyre|tire|wheel|rim|rubber|chrome|metal|steel|light|lamp|skin|face|eye|hair|teeth|glove|boot|shoe|black|carbon|seat|engine|exhaust|interior|logo|decal/i;
  const mats = doc.getRoot().listMaterials();
  const named = mats.filter((m) => like.test(m.getName()) && !not.test(m.getName())).map((m) => m.getName());
  if (named.length) return named;
  // fall back: the biggest material that isn't near-black / glass
  const w = materialWeights(doc);
  const cand = mats
    .filter((m) => !not.test(m.getName()) && m.getAlpha() > 0.95)
    .filter((m) => {
      const [r, g, b] = m.getBaseColorFactor();
      return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.04 || m.getBaseColorTexture();
    })
    .sort((a, b) => (w.get(b) ?? 0) - (w.get(a) ?? 0));
  return cand.length ? [cand[0].getName()] : [];
}
function stripTextures(doc, why) {
  const n = doc.getRoot().listTextures().length;
  for (const t of doc.getRoot().listTextures()) t.dispose();
  if (n) log(C.yel(`    ! dropped ${n} texture(s): ${why}`));
}

// ------------------------------------------------------------------ kart

const WHEEL_NAME = /wheel|tyre|tire|\brim\b|_rim|rim_|rueda|roue|reifen|felge|rad_|_rad\b|ruota|rodas?\b|hub/i;

function detectWheels(scene, root) {
  const nodes = meshNodes(scene);
  // named wheels: group by the top-most ancestor (below bk_root) that is itself wheel-named
  const groups = new Map();
  for (const n of nodes) {
    const chain = [n, ...ancestors(n)].filter((x) => x !== root && WHEEL_NAME.test(x.getName()));
    if (!chain.length) continue;
    const top = chain[chain.length - 1];
    groups.set(top, true);
  }
  let found = [...groups.keys()].map((n) => ({ node: n, box: box3(getBounds(n)), how: 'name' }));
  const all = box3(getBounds(scene));
  const size = all.getSize(new THREE.Vector3());
  const ok = (g) => {
    const s = g.box.getSize(new THREE.Vector3());
    const c = g.box.getCenter(new THREE.Vector3());
    return s.x < size.x * 0.45 && Math.abs(c.x) > size.x * 0.08 && g.box.min.y < all.min.y + size.y * 0.15;
  };
  found = found.filter(ok);
  if (found.length < 4) {
    // geometric fallback: disc-shaped meshes (axis X) touching the ground near the corners
    found = nodes
      .map((n) => ({ node: n, box: box3(getBounds(n)), how: 'shape' }))
      .filter((g) => {
        const s = g.box.getSize(new THREE.Vector3());
        return Math.abs(s.y - s.z) / Math.max(s.y, s.z) < 0.18 && s.x < s.y * 0.95 && s.y > size.y * 0.15 && ok(g);
      });
  }
  // merge parts of the same wheel (tyre + rim + disc meshes) that overlap
  const merged = [];
  for (const g of found) {
    const hit = merged.find((m) => m.box.intersectsBox(g.box) && Math.sign(m.box.getCenter(new THREE.Vector3()).x) === Math.sign(g.box.getCenter(new THREE.Vector3()).x));
    if (hit) {
      hit.box.union(g.box);
      hit.nodes.push(g.node);
    } else merged.push({ box: g.box.clone(), nodes: [g.node], how: g.how });
  }
  if (merged.length < 4) return null;
  const midZ = (all.min.z + all.max.z) / 2;
  const corners = { FL: [], FR: [], RL: [], RR: [] };
  for (const m of merged) {
    const c = m.box.getCenter(new THREE.Vector3());
    corners[(c.z > midZ ? 'F' : 'R') + (c.x > 0 ? 'L' : 'R')].push(m);
  }
  if (Object.values(corners).some((l) => !l.length)) return null;
  const axle = (a, b) => {
    const big = (l) => l.sort((p, q) => q.box.getSize(new THREE.Vector3()).y - p.box.getSize(new THREE.Vector3()).y)[0];
    const A = big(a);
    const B = big(b);
    const ca = A.box.getCenter(new THREE.Vector3());
    const cb = B.box.getCenter(new THREE.Vector3());
    const sa = A.box.getSize(new THREE.Vector3());
    const sb = B.box.getSize(new THREE.Vector3());
    return { x: (Math.abs(ca.x) + Math.abs(cb.x)) / 2, cx: (ca.x + cb.x) / 2, z: (ca.z + cb.z) / 2, r: (sa.y + sb.y + sa.z + sb.z) / 8, w: (sa.x + sb.x) / 2, bottom: Math.min(A.box.min.y, B.box.min.y) };
  };
  return { front: axle(corners.FL, corners.FR), rear: axle(corners.RL, corners.RR), nodes: merged.flatMap((m) => m.nodes), how: merged[0].how };
}

function nearestBody(w, l) {
  // match width/length aspect of the bodywork
  let best = DIMS.bodies[0];
  let bd = Infinity;
  for (const b of DIMS.bodies) {
    const bl = b.bodyBox.max[2] - b.bodyBox.min[2];
    const bw = b.bodyBox.max[0] - b.bodyBox.min[0];
    const d = Math.abs(bw / bl - w / l);
    if (d < bd) {
      bd = d;
      best = b;
    }
  }
  return best;
}

function normaliseKart(doc, cfg) {
  const { scene, root } = wrapRoot(doc);
  const R = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(cfg.rotateX ?? 0), THREE.MathUtils.degToRad(cfg.rotateY ?? 0), THREE.MathUtils.degToRad(cfg.rotateZ ?? 0), 'YXZ'));
  setMatrix(root, R);
  let b = box3(getBounds(scene));
  let s = b.getSize(new THREE.Vector3());
  const notes = [];
  if (cfg.rotateY === undefined && s.x > s.z * 1.1) {
    // long axis on X: turn it onto Z (forward)
    R.premultiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2));
    setMatrix(root, R);
    notes.push('long axis was X: rotated -90 deg');
  }
  // centre on X/Z before wheel classification
  b = box3(getBounds(scene));
  const c0 = b.getCenter(new THREE.Vector3());
  let M = new THREE.Matrix4().makeTranslation(-c0.x, -b.min.y, -c0.z).multiply(R);
  setMatrix(root, M);
  let wheels = cfg.wheels === false ? null : detectWheels(scene, root);
  if (cfg.rotateY === undefined && wheels && wheels.front.r > wheels.rear.r * 1.08) {
    // bigger wheels are the rears: the model faces -Z
    M = new THREE.Matrix4().makeRotationY(Math.PI).multiply(M);
    setMatrix(root, M);
    wheels = detectWheels(scene, root);
    notes.push('bigger wheels in front: turned 180 deg');
  }
  b = box3(getBounds(scene));
  s = b.getSize(new THREE.Vector3());
  const base = cfg.baseBody ? DIMS.bodies.find((x) => x.id === cfg.baseBody) : nearestBody(s.x, s.z);
  if (!base) throw new ImportError(`model.json baseBody "${cfg.baseBody}" is not one of ${DIMS.bodies.map((x) => x.id).join(', ')}`);
  const [bf, , br] = base.wheels;
  const baseLen = Math.max(base.bodyBox.max[2], bf.z + bf.r) - Math.min(base.bodyBox.min[2], br.z - br.r);
  let k = wheels ? (bf.z - br.z) / (wheels.front.z - wheels.rear.z) : baseLen / s.z;
  if (!(k > 0) || !isFinite(k)) k = baseLen / s.z;
  k *= cfg.scale ?? 1;
  // final: scale, axle midpoint onto the base body's, wheels / bottom on the ground
  const midModel = wheels ? (wheels.front.z + wheels.rear.z) / 2 : (b.min.z + b.max.z) / 2;
  const midBase = wheels ? (bf.z + br.z) / 2 : (Math.max(base.bodyBox.max[2], bf.z + bf.r) + Math.min(base.bodyBox.min[2], br.z - br.r)) / 2;
  const ground = wheels ? Math.min(wheels.front.bottom, wheels.rear.bottom) : b.min.y;
  const off = cfg.offset ?? [0, 0, 0];
  const F = new THREE.Matrix4()
    .makeTranslation(off[0], off[1] - ground * k, midBase - midModel * k + off[2])
    .multiply(new THREE.Matrix4().makeScale(k, k, k))
    .multiply(M);
  setMatrix(root, F);
  let wheelOut = null;
  if (wheels) {
    const w = detectWheels(scene, root) ?? wheels;
    const axle = (a) => ({ x: r3(a.x), z: r3(a.z), r: r3(a.r), w: r3(Math.max(0.12, a.w)) });
    wheelOut = { front: axle(w.front), rear: axle(w.rear) };
    if (!cfg.keepWheels) for (const n of w.nodes) if (!n.isDisposed?.()) deepDispose(n);
    notes.push(`wheels detected by ${w.how}: ${w.nodes.length} node(s) replaced by game wheels`);
  } else notes.push('no wheels detected: model wheels stay static (set "wheels" names / rotate in model.json if wrong)');
  const nb = box3(getBounds(scene));
  // seat: base body's hip, moved with the axle midpoint; never inside the floor
  const seat = cfg.driverSeat ?? [0, Math.max(base.hip[1], nb.min.y + 0.12), base.hip[2]];
  const hasDriver = cfg.hasDriver ?? meshNodes(scene).some((n) => /driver|pilot|player|character|human|\bman\b|body_?man|figure/i.test(n.getName()));
  return { base: base.id, wheels: wheelOut, driverSeat: seat.map(r3), hasDriver, notes, size: nb.getSize(new THREE.Vector3()).toArray().map(r3) };
}

// ------------------------------------------------------------------ helmet

function normaliseHelmet(doc, cfg) {
  const { scene, root } = wrapRoot(doc);
  const R = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(cfg.rotateX ?? 0), THREE.MathUtils.degToRad(cfg.rotateY ?? 0), THREE.MathUtils.degToRad(cfg.rotateZ ?? 0), 'YXZ'));
  setMatrix(root, R);
  const b = box3(getBounds(scene));
  const s = b.getSize(new THREE.Vector3());
  const c = b.getCenter(new THREE.Vector3());
  const t = box3(DIMS.helmet);
  const ts = t.getSize(new THREE.Vector3());
  const tc = t.getCenter(new THREE.Vector3());
  const k = (Math.max(ts.x, ts.y, ts.z) / Math.max(s.x, s.y, s.z)) * (cfg.scale ?? 1);
  const off = cfg.offset ?? [0, 0, 0];
  const F = new THREE.Matrix4()
    .makeTranslation(tc.x + off[0], tc.y + off[1], tc.z + off[2])
    .multiply(new THREE.Matrix4().makeScale(k, k, k))
    .multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z))
    .multiply(R);
  setMatrix(root, F);
  return { notes: [`scaled x${r3(k)} into the stock helmet bounds`] };
}

// ------------------------------------------------------------------ driver

const BONES = {
  hips: ['hips', 'pelvis', 'hip', 'root'],
  spine: ['spine', 'spine01', 'spine1'],
  chest: ['spine2', 'spine02', 'chest', 'upperchest', 'spine1', 'spine3'],
  neck: ['neck', 'neck1', 'neck01'],
  head: ['head'],
  armL: ['leftarm', 'upperarml', 'lupperarm', 'leftupperarm', 'arml', 'shoulderl'],
  foreL: ['leftforearm', 'lowerarml', 'forearml', 'lforearm', 'leftlowerarm', 'elbowl'],
  handL: ['lefthand', 'handl', 'lhand', 'wristl'],
  armR: ['rightarm', 'upperarmr', 'rupperarm', 'rightupperarm', 'armr', 'shoulderr'],
  foreR: ['rightforearm', 'lowerarmr', 'forearmr', 'rforearm', 'rightlowerarm', 'elbowr'],
  handR: ['righthand', 'handr', 'rhand', 'wristr'],
  upLegL: ['leftupleg', 'thighl', 'lthigh', 'leftupperleg', 'leftthigh', 'uplegl'],
  legL: ['leftleg', 'calfl', 'shinl', 'lcalf', 'leftlowerleg', 'leftshin', 'kneel'],
  footL: ['leftfoot', 'footl', 'lfoot', 'anklel'],
  upLegR: ['rightupleg', 'thighr', 'rthigh', 'rightupperleg', 'rightthigh', 'uplegr'],
  legR: ['rightleg', 'calfr', 'shinr', 'rcalf', 'rightlowerleg', 'rightshin', 'kneer'],
  footR: ['rightfoot', 'footr', 'rfoot', 'ankler'],
};
const boneKey = (n) => n.toLowerCase().replace(/^(mixamorig\d*|bip0*1|cc_base_|def-|rig_|armature_|character1_)/, '').replace(/[^a-z0-9]/g, '').replace(/^(mixamorig\d*|bip0*1)/, '');

function detectRig(doc) {
  const joints = new Set();
  for (const skin of doc.getRoot().listSkins()) for (const j of skin.listJoints()) joints.add(j);
  if (!joints.size) return null;
  const byKey = new Map();
  for (const j of joints) byKey.set(boneKey(j.getName()), j);
  const rig = {};
  for (const [k, cands] of Object.entries(BONES)) {
    for (const c of cands) {
      const j = byKey.get(c);
      if (j && !Object.values(rig).includes(j)) {
        rig[k] = j;
        break;
      }
    }
  }
  const need = ['hips', 'head', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR'];
  const miss = need.filter((k) => !rig[k]);
  return { rig, miss, joints: joints.size };
}
const wpos = (n) => new THREE.Vector3().setFromMatrixPosition(M4(n.getWorldMatrix()));

function normaliseDriver(doc, cfg) {
  const { scene, root } = wrapRoot(doc);
  const R = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(cfg.rotateX ?? 0), THREE.MathUtils.degToRad(cfg.rotateY ?? 0), THREE.MathUtils.degToRad(cfg.rotateZ ?? 0), 'YXZ'));
  setMatrix(root, R);
  const notes = [];
  const det = detectRig(doc);
  const headParts = meshNodes(scene)
    .filter((n) => /head|helmet|hair|eye|face|teeth|tongue|lash|brow|beard|visor|goggle/i.test(n.getName()))
    .map((n) => sanitize(n.getName()));
  if (det && !det.miss.length) {
    const { rig } = det;
    if (cfg.rotateY === undefined && wpos(rig.armL).x < wpos(rig.armR).x) {
      R.premultiply(new THREE.Matrix4().makeRotationY(Math.PI));
      setMatrix(root, R);
      notes.push('faced -Z: turned 180 deg');
    }
    const h = wpos(rig.hips);
    const hd = wpos(rig.head);
    const k = (0.47 / hd.distanceTo(h)) * (cfg.scale ?? 1);
    const F = new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-h.x, -h.y, -h.z)).multiply(R);
    setMatrix(root, F);
    notes.push(`rig: ${Object.keys(rig).length}/${Object.keys(BONES).length} humanoid bones of ${det.joints}; hips->head scaled to 0.47 m (x${r3(k)})`);
    const names = Object.fromEntries(Object.entries(rig).map(([key, n]) => [key, sanitize(n.getName())]));
    return { rig: names, inKart: true, seated: false, replaceHead: cfg.replaceHead ?? true, headParts: cfg.headParts ?? headParts, notes };
  }
  if (det) notes.push(C.yel(`skinned, but humanoid bones missing (${det.miss.join(', ')}): set model.json "bones" or treat as unrigged`));
  // unrigged: only a pre-posed seated figure can ride in the kart
  const seated = !!cfg.seated;
  const b = box3(getBounds(scene));
  const s = b.getSize(new THREE.Vector3());
  const c = b.getCenter(new THREE.Vector3());
  const k = ((seated ? DIMS.driver.seatedHeight + 0.12 : 1.15) / s.y) * (cfg.scale ?? 1);
  const off = cfg.offset ?? [0, 0, 0];
  const F = new THREE.Matrix4()
    .makeTranslation(off[0], -0.12 + off[1], -0.22 + off[2])
    .multiply(new THREE.Matrix4().makeScale(k, k, k))
    .multiply(new THREE.Matrix4().makeTranslation(-c.x, -b.min.y, -b.min.z))
    .multiply(R);
  setMatrix(root, F);
  if (!seated) notes.push(C.yel('not rigged and not marked "seated": imported for menus only, the stock pilot drives (inKart=false)'));
  return { rig: null, inKart: seated, seated, replaceHead: cfg.replaceHead ?? false, headParts: cfg.headParts ?? headParts, notes };
}

// ------------------------------------------------------------------ optimise

async function optimise(doc, kind, budget) {
  doc.setLogger(new Logger(Logger.Verbosity.WARN));
  const skinned = doc.getRoot().listSkins().length > 0;
  for (const a of doc.getRoot().listAnimations()) a.dispose();
  for (const c of doc.getRoot().listCameras()) c.dispose();
  await doc.transform(prune(), dedup({ keepUniqueNames: true }), weld());
  const before = tris(doc);
  if (before > budget) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: budget / before, error: 0.02 }));
  if (tris(doc) > budget * 1.1) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: budget / tris(doc), error: 0.08 }));
  if (!skinned) await doc.transform(flatten(), join({ keepNamed: false }));
  await doc.transform(
    prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 82 }),
    reorder({ encoder: MeshoptEncoder }),
    quantize(),
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  return { before, after: tris(doc), draws: doc.getRoot().listMeshes().reduce((a, m) => a + m.listPrimitives().length, 0) };
}

// ------------------------------------------------------------------ main

const prev = fs.existsSync(PREV) ? JSON.parse(fs.readFileSync(PREV, 'utf8')) : { karts: [], helmets: [], drivers: [] };
const result = { karts: [], helmets: [], drivers: [] };
const errors = [];
let count = 0;

for (const kind of Object.keys(KINDS)) {
  const kdir = path.join(IN, kind);
  if (!fs.existsSync(kdir)) continue;
  const folders = fs.readdirSync(kdir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.'));
  for (const f of folders) {
    const name = f.name;
    if (name.startsWith('_') && !withTest) continue;
    const id = 'imp-' + slug(name);
    if (only && only !== name) {
      const keep = prev[kind].find((x) => x.id === id);
      if (keep) result[kind].push(keep);
      continue;
    }
    count++;
    const dir = path.join(kdir, name);
    log(`\n${kind}/${name}`);
    try {
      const lic = fs.readdirSync(dir).find((x) => /^licen[cs]e/i.test(x));
      if (!lic) throw new ImportError(`no LICENSE.txt in incoming-models/${kind}/${name}/ - refusing to import. Add the licence text (or a note like "CGTrader Royalty Free, purchased <date>").`);
      const license = fs.readFileSync(path.join(dir, lic), 'utf8').trim().slice(0, 2000);
      if (!license) throw new ImportError(`${lic} is empty - put the licence text in it`);
      const cfgFile = path.join(dir, 'model.json');
      let cfg = {};
      if (fs.existsSync(cfgFile)) {
        try {
          cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
        } catch (e) {
          throw new ImportError(`model.json is not valid JSON: ${e.message}`);
        }
      }
      const src = prepare(kind, name, dir);
      const file = pickModel(src, cfg);
      log(C.dim(`  source ${path.relative(ROOT, file)}`));
      let doc;
      try {
        ({ doc } = await readDocument(file));
      } catch (e) {
        if (e instanceof ImportError) throw e;
        throw new ImportError(`conversion failed (${path.extname(file)}): ${e.message}. Try the GLB/FBX download instead, or re-export from Blender.`);
      }
      const texNames = doc.getRoot().listTextures().map((t) => `${t.getName()} ${t.getURI()}`).join(' ');
      if (cfg.stripTextures) stripTextures(doc, 'model.json stripTextures');
      else if (!cfg.keepTextures && (BRANDS.test(name) || BRANDS.test(texNames)))
        stripTextures(doc, `real-world brand in ${BRANDS.test(name) ? 'folder name' : 'texture names'} - mesh only, our own paint (set "keepTextures": true in model.json if the textures are brand-free)`);
      let meta;
      if (kind === 'karts') meta = normaliseKart(doc, cfg);
      else if (kind === 'helmets') meta = normaliseHelmet(doc, cfg);
      else meta = normaliseDriver(doc, cfg);
      const paintable = cfg.paintable ?? defaultPaintable(doc, kind);
      const missingPaint = paintable.filter((p) => !doc.getRoot().listMaterials().some((m) => m.getName() === p));
      if (missingPaint.length) log(C.yel(`    ! paintable material(s) not found: ${missingPaint.join(', ')} (materials: ${doc.getRoot().listMaterials().map((m) => m.getName()).join(', ')})`));
      const opt = await optimise(doc, kind, cfg.triangles ?? KINDS[kind].budget);
      const outRel = `models/${KINDS[kind].out}/${id}.glb`;
      fs.mkdirSync(path.join(OUT, KINDS[kind].out), { recursive: true });
      await io.write(path.join(ROOT, 'public', outRel), doc);
      const bytes = fs.statSync(path.join(ROOT, 'public', outRel)).size;
      const entry = {
        id,
        name: cfg.name ?? title(name),
        file: outRel,
        license,
        rarity: cfg.rarity ?? 'rare',
        price: cfg.price ?? 1500,
        blurb: cfg.blurb ?? (kind === 'karts' ? `Imported model on the ${title(meta.base)} chassis.` : kind === 'helmets' ? 'Imported helmet model.' : 'Imported driver figure.'),
        paintable,
        tris: opt.after,
      };
      if (kind === 'karts') Object.assign(entry, { baseBody: meta.base, wheels: meta.wheels, driverSeat: meta.driverSeat, hasDriver: meta.hasDriver });
      if (kind === 'drivers') Object.assign(entry, { rig: meta.rig, inKart: meta.inKart, seated: meta.seated, replaceHead: meta.replaceHead, headParts: meta.headParts });
      result[kind].push(entry);
      for (const n of meta.notes ?? []) log(`    - ${n}`);
      log(`    - triangles ${opt.before} -> ${opt.after}, ${opt.draws} draw call(s), paintable: ${paintable.join(', ') || '(none)'}${kind === 'karts' ? `, base body ${meta.base}, size ${meta.size?.join(' x ')} m` : ''}`);
      log(C.grn(`  OK  public/${outRel} (${(bytes / 1024).toFixed(0)} KB) id ${id}`));
    } catch (e) {
      const msg = e instanceof ImportError ? e.message : `${e.stack ?? e}`;
      errors.push(`${kind}/${name}: ${msg}`);
      log(C.red(`  FAILED  ${msg}`));
      const keep = prev[kind].find((x) => x.id === id);
      if (keep) {
        result[kind].push(keep);
        log(C.yel('    (keeping the previous good import)'));
      }
    }
  }
}

// stale outputs
for (const kind of Object.keys(KINDS)) {
  const d = path.join(OUT, KINDS[kind].out);
  if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d)) if (!result[kind].some((e) => e.file.endsWith('/' + f))) fs.rmSync(path.join(d, f));
}

const header = fs.readFileSync(MANIFEST, 'utf8').split('export const IMPORTED_KARTS')[0];
const arr = (a) => (a.length ? `[\n${a.map((e) => '  ' + JSON.stringify(e)).join(',\n')},\n]` : '[]');
fs.writeFileSync(
  MANIFEST,
  `${header}export const IMPORTED_KARTS: ImportedKart[] = ${arr(result.karts)};\nexport const IMPORTED_HELMETS: ImportedHelmet[] = ${arr(result.helmets)};\nexport const IMPORTED_DRIVERS: ImportedDriver[] = ${arr(result.drivers)};\n`,
);
fs.writeFileSync(PREV, JSON.stringify(result, null, 1));
log(`\n${count} folder(s) processed: ${result.karts.length} kart(s), ${result.helmets.length} helmet(s), ${result.drivers.length} driver(s) in src/game/importedModels.ts`);
if (errors.length) {
  log(C.red(`${errors.length} failed:`));
  for (const e of errors) log(C.red('  - ' + e));
  process.exitCode = 1;
}

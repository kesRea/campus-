import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadMap, buildWorld, skyOf } from './world.js';
import { makeFigure } from './figure.js';

const $ = id => document.getElementById(id);
const RATE = 64, BOMB = 40 * RATE, ROUND = 115;
const COL = { 2: 0xd9822b, 3: 0x2f6fb5 };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const side = t => t === 2 ? 't' : 'ct';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ═════════ сцена (единицы = единицы игры, ось Z вверх) ═════════
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, preserveDrawingBuffer: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.localClippingEnabled = true;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xb9b6aa);
const camera = new THREE.PerspectiveCamera(45, 1, 4, 30000);
camera.up.set(0, 0, 1);
const ctl = new OrbitControls(camera, renderer.domElement);
ctl.maxPolarAngle = Math.PI * 0.49; ctl.minDistance = 80; ctl.maxDistance = 14000; ctl.enableDamping = true; ctl.dampingFactor = 0.12; ctl.zoomToCursor = true;
scene.add(new THREE.HemisphereLight(0xe6efff, 0xb8a78c, 2.0));
const sun = new THREE.DirectionalLight(0xffeccb, 3.1); scene.add(sun, sun.target);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false; // карта неподвижна: тень считаем только при смене среза
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.normalBias = 5; sun.shadow.bias = -0.0006;
let real = null, roofs = false, shadowKey = ''; // real — настоящая геометрия, если карта известна
const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e5);
let world = new THREE.Group(); scene.add(world);
let dynamic = new THREE.Group(); scene.add(dynamic);

let demoBg = false; // на стартовом экране фоном крутится пример
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h;
  // сдвигаем центр кадра в свободное от панелей место
  if (demoBg) camera.setViewOffset(w, h, w > 820 ? -w * 0.2 : 0, 0, w, h); else camera.setViewOffset(w, h, 0, w > 820 ? 50 : 110, w, h);
  camera.updateProjectionMatrix(); drawMarks();
}
addEventListener('resize', resize);

// ═════════ карта: восстанавливаем поверхность по следам игроков ═════════
let bounds = null;
function buildMap(R) {
  world.removeFromParent(); world.traverse(o => { if (!o.isGroup) o.geometry?.dispose(); }); world = new THREE.Group(); scene.add(world);
  const G = R.grid, F = R.floor, cells = new Map(), key = (x, y) => (x + 4096) * 8192 + y + 4096;
  const near = (x, y, z, d) => { const l = cells.get(key(x, y)); if (l) for (const c of l) if (Math.abs(c.z - z) < d) return c; return null; };
  const put = (x, y, z, wall) => { const k = key(x, y), c = { x, y, z, wall }; if (!cells.has(k)) cells.set(k, []); cells.get(k).push(c); return c; };
  for (let i = 0; i < F.length; i += 4) put(F[i], F[i + 1], F[i + 2], false);
  const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]], N4 = N8.slice(0, 4);
  const all = () => [...cells.values()].flat();
  // 1) затягиваем дыры, где никто не наступил, но вокруг пол на той же высоте
  for (let pass = 0; pass < 4; pass++) {
    const add = [];
    for (const c of all()) for (const [dx, dy] of N8) {
      const x = c.x + dx, y = c.y + dy;
      if (near(x, y, c.z, 56)) continue;
      let n = 0, s = 0;
      for (const [ax, ay] of N8) { const q = near(x + ax, y + ay, c.z, 40); if (q) { n++; s += q.z; } }
      if (n >= (pass < 2 ? 4 : 5)) add.push([x, y, s / n]);
    }
    for (const [x, y, z] of add) if (!near(x, y, z, 56)) put(x, y, z, false);
  }
  // связные куски: крошечные вдали от остального выбрасываем, небольшие (ящики, уступы) рисуем сплошными блоками
  for (const c of all()) {
    if (c.part) continue;
    const part = [c]; c.part = part;
    for (let i = 0; i < part.length; i++) for (const [dx, dy] of N4) { const q = near(part[i].x + dx, part[i].y + dy, part[i].z, 30); if (q && !q.part) { q.part = part; part.push(q); } }
  }
  for (const c of all()) if (c.part.length < 40) {
    c.small = true; c.base = c.z - 28; let hit = false;
    for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) for (const q of cells.get(key(c.x + dx, c.y + dy)) || []) if (q.part.length >= 40 && Math.abs(q.z - c.z) < 260) { hit = true; if (q.z < c.z) c.base = Math.min(c.base, q.z - 28); }
    // прямо под ним есть обычный пол — значит, стояли на голове у напарника
    if (!hit || cells.get(key(c.x, c.y)).some(q => q.part.length >= 40 && c.z - q.z > 30 && c.z - q.z < 120)) c.drop = true;
  }
  for (const [k, l] of cells) { const n = l.filter(c => !c.drop); if (n.length) cells.set(k, n); else cells.delete(k); }
  const floor = all();
  // 2) бортики по границе проходимой зоны
  for (const c of floor) if (!c.small) for (const [dx, dy] of N8) {
    const x = c.x + dx, y = c.y + dy;
    const l = cells.get(key(x, y));
    if (l && l.some(q => Math.abs(q.z - c.z) < 150)) { const w = l.find(q => q.wall && Math.abs(q.z - c.z) < 150); if (w) { w.z = Math.max(w.z, c.z); } continue; }
    put(x, y, c.z, true);
  }
  const pos = [], col = [], idx = [];
  let lo = 1e9, hi = -1e9, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const c of floor) { lo = Math.min(lo, c.z); hi = Math.max(hi, c.z); x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y); }
  const cLow = new THREE.Color(0xd3c9b2), cHigh = new THREE.Color(0xfaf7ef), cWall = new THREE.Color(0x8f8a7c), cSide = new THREE.Color(0xa39d8d), tmp = new THREE.Color();
  const quad = (a, b, c, d, color) => { const n = pos.length / 3; pos.push(...a, ...b, ...c, ...d); for (let i = 0; i < 4; i++) col.push(color.r, color.g, color.b); idx.push(n, n + 1, n + 2, n, n + 2, n + 3); };
  const corner = (c, sx, sy) => { let s = c.z, n = 1; for (const [dx, dy] of [[sx, 0], [0, sy], [sx, sy]]) { const q = near(c.x + dx, c.y + dy, c.z, 26); if (q && !q.wall) { s += q.z; n++; } } return s / n; };
  const box = (c, tops, bottom, color, sideColor) => {
    const X = c.x * G, Y = c.y * G, [a, b, d, e] = tops; // (--) (+-) (++) (-+)
    quad([X, Y, a], [X + G, Y, b], [X + G, Y + G, d], [X, Y + G, e], color);
    const S = [[0, -1, [X, Y], [X + G, Y], a, b], [1, 0, [X + G, Y], [X + G, Y + G], b, d], [0, 1, [X + G, Y + G], [X, Y + G], d, e], [-1, 0, [X, Y + G], [X, Y], e, a]];
    for (const [dx, dy, p, q, zp, zq] of S) {
      const n = near(c.x + dx, c.y + dy, c.z, 26);
      if (n && n.wall === c.wall && (!c.wall || Math.abs(n.z - c.z) < 1)) continue;
      quad([p[0], p[1], bottom], [q[0], q[1], bottom], [q[0], q[1], zq], [p[0], p[1], zp], sideColor);
    }
  };
  for (const l of cells.values()) for (const c of l) {
    if (c.wall) { const t = c.z + 52; box(c, [t, t, t, t], c.z - 40, cWall, cSide); }
    else { tmp.lerpColors(cLow, cHigh, clamp((c.z - lo) / (hi - lo || 1), 0, 1)); box(c, [corner(c, -1, -1), corner(c, 1, -1), corner(c, 1, 1), corner(c, -1, 1)], c.small ? c.base : c.z - 28, tmp, cSide); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  if (!real) world.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, clippingPlanes: [cutPlane] })));
  if (real) world.add(real.group); // восстановленная поверхность нужна только для границ
  bounds = { lo, hi, cx: (x0 + x1 + 1) / 2 * G, cy: (y0 + y1 + 1) / 2 * G, size: Math.max(x1 - x0, y1 - y0) * G };
  const S = bounds.size * 0.62, sc = sun.shadow.camera; sun.target.position.set(bounds.cx, bounds.cy, bounds.lo); sun.position.set(bounds.cx - 2600, bounds.cy - 3400, bounds.lo + 5200); sun.target.updateMatrixWorld();
  Object.assign(sc, { left: -S, right: S, top: S, bottom: -S, near: 100, far: 13000 }); sc.updateProjectionMatrix(); shadowKey = '';
}

// ═════════ игроки ═════════
const GEO = { nade: new THREE.SphereGeometry(6, 12, 10), smoke: new THREE.IcosahedronGeometry(1, 3), fire: new THREE.ConeGeometry(34, 60, 7).rotateX(Math.PI / 2).translate(0, 0, 26), c4: new THREE.BoxGeometry(18, 12, 8) };
const MAT = { c4: new THREE.MeshLambertMaterial({ color: 0xc8321f }) };
const NADE = { smoke: 0x6d7268, flash: 0xffffff, he: 0x4b7a2a, molotov: 0xe0461c, incendiary: 0xe0461c, decoy: 0xa89a6a };

let R = null, M = 0, V = [], round = 0, tick = 0, playing = false, speed = 1, cam = 'free', sel = -1, cut = 100, killsAll = [], fx = [], order = { 2: [], 3: [] };

function makePlayers() {
  dynamic.removeFromParent(); dynamic = new THREE.Group(); scene.add(dynamic); $('labels').textContent = ''; fx = [];
  V = R.players.map((p, i) => {
    const fig = makeFigure(); dynamic.add(fig.root);
    const label = el('div', '', p.name); $('labels').append(label);
    return { fig, label, s: { team: 0, hp: 0 } };
  });
}

function frameAt(t) { let a = 0, b = R.ticks.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (R.ticks[m] <= t) a = m; else b = m - 1; } return a; }
const lerpAng = (a, b, k) => a + ((((b - a) % 360) + 540) % 360 - 180) * k;
function stateOf(i, f, k) {
  const a = f * M + i, b = Math.min(f + 1, R.ticks.length - 1) * M + i, p = R.pos, s = R.st;
  const o = { team: s[a * 5], hp: s[a * 5 + 1], armor: s[a * 5 + 2], fl: s[a * 5 + 3], clip: s[a * 5 + 4], item: R.def[a], money: R.money[a], x: p[a * 5], y: p[a * 5 + 1], z: p[a * 5 + 2], yaw: p[a * 5 + 3], pitch: p[a * 5 + 4] };
  if (o.hp && s[b * 5 + 1] && Math.hypot(p[b * 5] - o.x, p[b * 5 + 1] - o.y) < 200) {
    o.x += (p[b * 5] - o.x) * k; o.y += (p[b * 5 + 1] - o.y) * k; o.z += (p[b * 5 + 2] - o.z) * k; o.yaw = lerpAng(o.yaw, p[b * 5 + 3], k); o.pitch = lerpAng(o.pitch, p[b * 5 + 4], k);
  }
  return o;
}
const teamAt = (i, t) => i < 0 ? 0 : R.st[(frameAt(t) * M + i) * 5];

// ═════════ эффекты: пул объектов на кадр ═════════
const pool = { nade: [], smoke: [], fire: [], blast: [], line: [], trace: [] };
let used = {};
function take(kind, make) { const l = pool[kind], n = used[kind] = (used[kind] || 0) + 1; let o = l[n - 1]; if (!o) { o = make(); l.push(o); } if (o.parent !== dynamic) dynamic.add(o); o.visible = true; return o; }
const lineMesh = (color, n) => () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true })); l.frustumCulled = false; return l; };

function drawEffects(t) {
  used = {};
  for (const g of R.cur.nades) {
    if (t < g.start) continue;
    const boom = g.type === 'smoke' ? (g.pop > 0 ? g.pop : 1e9) : g.end < 0 ? 1e9 : g.end;
    if (t < boom && t <= (g.end < 0 ? 1e9 : g.end) && g.pts.length) {
      let i = 0; while (i < g.pts.length - 1 && g.pts[i + 1][0] <= t) i++;
      const a = g.pts[i], b = g.pts[Math.min(i + 1, g.pts.length - 1)], k = b[0] > a[0] ? clamp((t - a[0]) / (b[0] - a[0]), 0, 1) : 0;
      const m = take('nade', () => new THREE.Mesh(GEO.nade, new THREE.MeshLambertMaterial()));
      m.material.color.set(NADE[g.type]); m.position.set(a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k + 4);
      const l = take('line', lineMesh(0x1c1e1b, 400)), P = l.geometry.attributes.position; let n = 0;
      l.material.color.set(COL[teamAt(g.owner, g.start)] || 0x1c1e1b); l.material.opacity = 0.8;
      for (let j = 0; j <= i && n < 399; j++) P.setXYZ(n++, g.pts[j][1], g.pts[j][2], g.pts[j][3] + 4);
      P.setXYZ(n++, m.position.x, m.position.y, m.position.z); P.needsUpdate = true; l.geometry.setDrawRange(0, n);
    }
    if (g.type === 'smoke' && g.pop > 0) {
      const end = Math.min(g.end < 0 ? 1e9 : g.end, g.pop + 20 * RATE);
      if (t >= g.pop && t < end) {
        const m = take('smoke', () => new THREE.Mesh(GEO.smoke, new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, side: 2 })));
        const s = Math.min(1, (t - g.pop) / 30 + 0.2) * 144, o = Math.min(1, (end - t) / 96) * 0.7;
        m.material.color.set(teamAt(g.owner, g.start) === 2 ? 0xe9dccb : 0xd3dce6); m.material.opacity = o; m.scale.set(s, s, s * 0.8); m.position.set(g.pos[0], g.pos[1], g.pos[2] + 55);
      }
    }
    if ((g.type === 'he' || g.type === 'flash') && g.end > 0 && t >= g.end && t < g.end + 28 && g.pts.length) {
      const q = (t - g.end) / 28, e = g.pts[g.pts.length - 1], m = take('blast', () => new THREE.Mesh(GEO.smoke, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })));
      m.material.color.set(g.type === 'he' ? 0xff7a2e : 0xffffff); m.material.opacity = 0.85 * (1 - q); const s = 30 + q * (g.type === 'he' ? 210 : 130); m.scale.set(s, s, s); m.position.set(e[1], e[2], e[3]);
    }
  }
  for (const f of R.cur.fires) {
    if (t < f.start || (f.end > 0 && t > f.end)) continue;
    let s = null; for (const x of f.snaps) { if (x[0] <= t) s = x; else break; }
    if (s) s[1].forEach((p, i) => { const m = take('fire', () => new THREE.Mesh(GEO.fire, new THREE.MeshBasicMaterial({ color: 0xf0561d, transparent: true, opacity: 0.8, depthWrite: false }))); const w = 0.8 + 0.25 * Math.sin(t * 0.35 + i * 2.1); m.scale.set(1, 1, w); m.position.set(p[0], p[1], p[2]); });
  }
  for (const s of R.cur.shots) {
    if (s.tick > t) break;
    const age = t - s.tick; if (age > 10) continue;
    const l = take('trace', lineMesh(0xffe27a, 2)), P = l.geometry.attributes.position;
    l.material.color.set(s.hit ? 0xc8321f : 0x3a3a30); l.material.opacity = 1 - age / 11;
    P.setXYZ(0, ...s.a); P.setXYZ(1, ...s.b); P.needsUpdate = true;
  }
  const bomb = R.cur.bombs.find(b => t >= b.start && t <= b.end);
  R.bombNow = bomb || null;
  if (bomb && bomb.exploded > 0 && t >= bomb.exploded && t < bomb.exploded + 70) {
    const q = (t - bomb.exploded) / 70, m = take('blast', () => new THREE.Mesh(GEO.smoke, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })));
    m.material.color.set(0xff6a1f); m.material.opacity = 0.8 * (1 - q); const s = 100 + q * 900; m.scale.set(s, s, s); m.position.set(...bomb.pos);
  }
  for (const k in pool) for (let i = used[k] || 0; i < pool[k].length; i++) pool[k][i].visible = false;
}

const c4Mesh = new THREE.Mesh(GEO.c4, MAT.c4); const c4Label = el('div', 'c4', 'C4');

// ═════════ раунды и статистика ═════════
function prepare() {
  const E = R.events, shotsHit = new Map();
  killsAll = E.filter(e => e.name === 'player_death' && e.userid >= 0);
  for (const e of E) if (e.name === 'player_hurt' && e.attacker >= 0 && e.userid >= 0) shotsHit.set(e.tick + ':' + e.attacker, e.userid);
  R.rounds.forEach((r, i) => {
    const inR = (a, b) => a <= r.end && (b < 0 || b >= r.start);
    r.kills = killsAll.filter(e => e.tick >= r.start && e.tick < r.end + (i === R.rounds.length - 1 ? 1 : 0));
    r.nades = R.nades.filter(g => g.start >= r.start && g.start <= r.end); r.fires = R.fires.filter(f => f.start >= r.start && f.start <= r.end);
    r.bombs = R.bombs.filter(b => b.start >= r.live && inR(b.start, b.end) && b.start < r.end);
    r.shots = E.filter(e => e.name === 'weapon_fire' && e.userid >= 0 && e.tick >= r.start && e.tick <= r.end && !/knife|bayonet|grenade|flashbang|molotov|c4|decoy|taser|healthshot/.test(e.weapon)).map(e => {
      const f = frameAt(e.tick), k = (e.tick - R.ticks[f]) / 4, s = stateOf(e.userid, f, clamp(k, 0, 1)), z = s.z + (s.fl & 8 ? 44 : 60), v = shotsHit.get(e.tick + ':' + e.userid);
      const y = s.yaw * Math.PI / 180, p = s.pitch * Math.PI / 180;
      const dir = [Math.cos(y) * Math.cos(p), Math.sin(y) * Math.cos(p), -Math.sin(p)], far = v === undefined && real ? real.ray([s.x, s.y, z], dir, 4000) : 900;
      let b = [s.x + dir[0] * far, s.y + dir[1] * far, z + dir[2] * far];
      if (v !== undefined) { const q = stateOf(v, f, 0); b = [q.x, q.y, q.z + 50]; }
      return { tick: e.tick, hit: v !== undefined, a: [s.x + Math.cos(y) * 30, s.y + Math.sin(y) * 30, z - 8], b };
    });
  });
}
function statsUntil(t) {
  const S = R.players.map(() => ({ k: 0, d: 0, a: 0, hs: 0, dmg: 0 })), hp = new Array(M).fill(100);
  let n = 0;
  for (const r of R.rounds) {
    if (r.live > t) break; n++; hp.fill(100);
    for (const e of R.events) {
      if (e.tick < r.live || e.tick > r.end || e.tick > t) continue;
      if (e.name === 'player_hurt' && e.userid >= 0) {
        const d = Math.min(e.dmg_health, hp[e.userid]); hp[e.userid] = e.health;
        if (e.attacker >= 0 && teamAt(e.attacker, e.tick) !== teamAt(e.userid, e.tick)) S[e.attacker].dmg += d;
      } else if (e.name === 'player_death' && e.userid >= 0) {
        S[e.userid].d++;
        if (e.attacker >= 0 && e.attacker !== e.userid && teamAt(e.attacker, e.tick) !== teamAt(e.userid, e.tick)) { S[e.attacker].k++; if (e.headshot) S[e.attacker].hs++; }
        if (e.assister >= 0) S[e.assister].a++;
      }
    }
  }
  return { S, n };
}

const WEAP = { ak47: 'AK-47', m4a1: 'M4A4', m4a1_silencer: 'M4A1-S', awp: 'AWP', deagle: 'Deagle', usp_silencer: 'USP-S', glock: 'Glock', hkp2000: 'P2000', p250: 'P250', tec9: 'Tec-9', fiveseven: 'Five-SeveN', cz75a: 'CZ75', elite: 'Berettas', revolver: 'R8', ssg08: 'Scout', famas: 'FAMAS', galilar: 'Galil', aug: 'AUG', sg556: 'SG 553', mac10: 'MAC-10', mp9: 'MP9', mp7: 'MP7', mp5sd: 'MP5', ump45: 'UMP', p90: 'P90', bizon: 'Bizon', nova: 'Nova', xm1014: 'XM1014', mag7: 'MAG-7', sawedoff: 'Sawed-Off', negev: 'Negev', m249: 'M249', scar20: 'SCAR-20', g3sg1: 'G3SG1', hegrenade: 'HE', inferno: 'огонь', molotov: 'молотов', planted_c4: 'взрыв C4', world: 'падение', taser: 'Zeus', flashbang: 'флешка' };
const weapName = w => /knife|bayonet/.test(w) ? 'нож' : WEAP[w = w.replace(/_txz\d+$/, '')] || w;
const itemName = d => R.items[d] || (d >= 500 && d < 600 ? 'Нож' : '');
const REASON = { 1: 'бомба взорвана', 7: 'бомба обезврежена', 8: 'все террористы убиты', 9: 'весь спецназ убит', 12: 'время вышло', 17: 'сдались', 18: 'сдались' };

// ═════════ управление ═════════
function goRound(i, at) {
  round = clamp(i, 0, R.rounds.length - 1); R.cur = R.rounds[round];
  tick = at ?? Math.max(R.cur.start, R.cur.live - 3 * RATE);
  [...$('rounds').children].forEach((b, j) => { b.classList.toggle('on', j === round); if (j === round) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
  const rb = $('rounds').children[round]; $('rounds').scrollTo({ left: rb.offsetLeft - $('rounds').clientWidth / 2 });
  $('seek').min = R.cur.start; $('seek').max = R.cur.end; hudAt = -1e9; drawMarks(); buildTeams();
}
function setPlay(v) { playing = v; $('playIcon').setAttribute('d', v ? 'M7 5v14M17 5v14' : 'M7 5v14l12-7z'); }
function setCam(c) {
  if ((c === 'follow' || c === 'pov') && (sel < 0 || !V[sel].s.hp)) { sel = V.findIndex(v => v.s.hp > 0); if (sel < 0) sel = 0; }
  const was = cam; cam = c;
  document.querySelectorAll('[data-cam]').forEach(b => { b.classList.toggle('on', b.dataset.cam === c); b.setAttribute('aria-pressed', b.dataset.cam === c); });
  ctl.enabled = c !== 'pov'; ctl.enableRotate = c !== 'top';
  ctl.mouseButtons.LEFT = c === 'top' ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE; ctl.touches.ONE = c === 'top' ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  camera.fov = c === 'pov' ? 74 : 45; camera.updateProjectionMatrix();
  const fit = bounds.size * (camera.aspect < 1 ? 1.1 / camera.aspect : 1.35);
  if (c === 'top') { ctl.target.set(bounds.cx, bounds.cy, bounds.lo); camera.position.set(bounds.cx, bounds.cy - 1, bounds.lo + Math.min(fit, 13500)); }
  if (c === 'free' && (was !== 'free' || !ready)) { ctl.target.set(bounds.cx, bounds.cy, bounds.lo); camera.position.set(bounds.cx - fit * 0.2, bounds.cy - fit * 0.72, bounds.lo + fit * 0.62); }
  if (c === 'follow') snapFollow();
  ctl.update(); buildTeams();
}
function snapFollow() { const s = V[sel].s, y = s.yaw * Math.PI / 180; ctl.target.set(s.x, s.y, s.z + 50); camera.position.set(s.x - Math.cos(y) * 420, s.y - Math.sin(y) * 420, s.z + 330); }
function select(i) { if (sel === i && cam === 'follow') return setCam('free'); sel = i; if (cam === 'free' || cam === 'top') setCam('follow'); else if (cam === 'follow') snapFollow(); buildTeams(); }

// ═════════ интерфейс ═════════
let rows = {}, hudAt = 0, ready = false, statCache = null;
function buildTeams() {
  if (!R) return;
  const f = frameAt(tick); rows = {}; order = { 2: [], 3: [] };
  R.players.forEach((p, i) => { const t = R.st[(f * M + i) * 5]; if (t === 2 || t === 3) order[t].push(i); });
  let n = 0;
  for (const t of [2, 3]) {
    const box = $(t === 2 ? 'teamT' : 'teamCT'); box.textContent = '';
    for (const i of order[t]) {
      n++; const b = el('button', 'p' + (i === sel ? ' on' : '')); b.type = 'button';
      const k = el('kbd', '', n % 10), nm = el('b', '', R.players[i].name), hp = el('span', 'hp'), w = el('small'), kd = el('small'), bar = el('i');
      b.append(k, nm, hp, w, kd, bar); b.onclick = () => select(i); box.append(b); rows[i] = { b, hp, w, kd, bar, last: 100 };
    }
  }
  statCache = null; hud();
}
function hud() {
  const r = R.cur, over = r.over > 0 && tick >= r.over;
  const sc = [...r.score]; if (over && r.winner) sc[r.winner - 2]++;
  $('scoreT').textContent = sc[0]; $('scoreCT').textContent = sc[1];
  $('nameT').textContent = r.names[0] || 'Террористы'; $('nameCT').textContent = r.names[1] || 'Спецназ';
  const b = R.bombNow, fmt = s => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  let c, ph; const ticking = b && b.defused < 0 && (b.exploded < 0 || tick < b.exploded) && !over;
  if (tick < r.live) { c = fmt((r.live - tick) / RATE); ph = 'закупка'; }
  else if (over) { c = r.winner === 2 ? 'T' : 'CT'; ph = REASON[r.reason] || 'победа'; }
  else if (ticking) { c = fmt((b.start + BOMB - tick) / RATE); ph = 'бомба стоит'; }
  else { c = fmt(ROUND - (tick - r.live) / RATE); ph = 'раунд ' + (round + 1); }
  $('clock').textContent = c; $('phase').textContent = ph; $('clock').parentNode.classList.toggle('bomb', !!ticking);
  const dead = killsAll.reduce((n, e) => n + (e.tick <= tick), 0) + ':' + round;
  if (!statCache || statCache.key !== dead) statCache = { key: dead, ...statsUntil(tick) };
  for (const i in rows) {
    const q = rows[i], s = V[i].s, st = statCache.S[i];
    q.hp.textContent = s.hp || '×'; q.bar.style.width = s.hp + '%'; q.b.classList.toggle('dead', !s.hp); q.b.classList.toggle('hit', s.hp < q.last && s.hp > 0); q.last = s.hp;
    q.w.textContent = s.hp ? itemName(s.item) + (s.armor ? (s.fl & 1 ? ' · броня, шлем' : ' · броня') : '') : 'убит'; q.kd.textContent = `${st.k}/${st.d} · $${s.money}`;
  }
  const feed = $('feed'); feed.textContent = '';
  for (const e of r.kills.filter(e => e.tick <= tick && tick - e.tick < 7 * RATE).slice(-6)) {
    const d = el('div'); if (e.attacker >= 0 && e.attacker !== e.userid) d.append(el('span', side(teamAt(e.attacker, e.tick)), R.players[e.attacker].name));
    if (e.assister >= 0) d.append(' + ', el('span', side(teamAt(e.assister, e.tick)), R.players[e.assister].name));
    d.append(el('em', '', weapName(e.weapon) + (e.headshot ? ', в голову' : '') + (e.thrusmoke ? ', через смок' : '') + (e.noscope ? ', без прицела' : '') + (e.penetrated ? ', прострел' : '')), el('span', side(teamAt(e.userid, e.tick)), R.players[e.userid].name)); feed.append(d);
  }
}
function drawMarks() {
  if (!R || !R.cur) return;
  const c = $('marks'), w = c.clientWidth, h = c.clientHeight, dpr = Math.min(devicePixelRatio, 2); if (!w) return;
  c.width = w * dpr; c.height = h * dpr; const g = c.getContext('2d'); g.scale(dpr, dpr);
  const r = R.cur, X = t => 4 + (t - r.start) / (r.end - r.start) * (w - 8);
  g.fillStyle = '#4a4d47'; g.fillRect(0, h / 2 - 4, w, 8); g.fillStyle = '#757a70'; g.fillRect(X(r.live), h / 2 - 4, X(r.over > 0 ? r.over : r.end) - X(r.live), 8);
  for (const b of r.bombs) { const e = b.defused > 0 ? b.defused : b.exploded > 0 ? b.exploded : r.over > 0 ? r.over : r.end; g.fillStyle = '#c8321f'; g.fillRect(X(b.start), h / 2 - 4, X(e) - X(b.start), 8); }
  for (const e of r.kills) { g.fillStyle = teamAt(e.userid, e.tick) === 2 ? '#f0a052' : '#6eb0f5'; g.fillRect(X(e.tick) - 1.5, 5, 3, h - 10); }
}
function table() {
  const { S, n } = statsUntil(R.rounds[R.rounds.length - 1].end), f = frameAt(R.rounds[R.rounds.length - 1].live + 4), box = $('dlgBody'); box.textContent = '';
  box.append(el('h2', '', 'Таблица матча'));
  const L = R.rounds[R.rounds.length - 1];
  for (const t of [2, 3]) {
    const tb = el('table'); tb.append(el('caption', '', (L.names[t - 2] || (t === 2 ? 'Террористы' : 'Спецназ')) + ': ' + (L.score[t - 2] + (L.winner === t ? 1 : 0))));
    const hd = el('thead'), hr = el('tr'); for (const x of ['Игрок', 'K', 'D', 'A', 'HS', 'ADR']) hr.append(el('th', '', x)); hd.append(hr); const bd = el('tbody'); tb.append(hd, bd);
    R.players.map((p, i) => i).filter(i => R.st[(f * M + i) * 5] === t).sort((a, b) => S[b].k - S[a].k).forEach(i => { const s = S[i], tr = el('tr'); for (const x of [R.players[i].name, s.k, s.d, s.a, (s.k ? Math.round(s.hs / s.k * 100) : 0) + '%', Math.round(s.dmg / n)]) tr.append(el('td', '', x)); bd.append(tr); });
    box.append(tb);
  }
  $('dlg').showModal();
}
function help() {
  const box = $('dlgBody'); box.textContent = ''; box.append(el('h2', '', 'Клавиши')); const dl = el('dl');
  for (const [a, b] of [['Пробел', 'пауза'], ['← →', 'на 5 секунд назад и вперёд'], ['[ ]', 'предыдущий и следующий раунд'], ['1–9, 0', 'выбрать игрока'], ['F, T, C, V', 'свободная камера, сверху, за игроком, глазами'], ['Мышь', 'левая кнопка вращает, правая двигает, колесо приближает']]) dl.append(el('dt', '', a), el('dd', '', b));
  box.append(dl); $('dlg').showModal();
}

// ═════════ кадр ═════════
const v3 = new THREE.Vector3(), prevT = new THREE.Vector3();
function place(label, x, y, z) {
  v3.set(x, y, z).project(camera);
  if (v3.z > 1 || Math.abs(v3.x) > 1.1 || Math.abs(v3.y) > 1.1) { label.style.display = 'none'; return; }
  label.style.display = ''; label.style.transform = `translate(${((v3.x + 1) / 2 * innerWidth).toFixed(1)}px,${((1 - v3.y) / 2 * innerHeight).toFixed(1)}px) translate(-50%,-100%)`;
}
function draw() {
  const f = frameAt(tick), nt = R.ticks[Math.min(f + 1, R.ticks.length - 1)], k = nt > R.ticks[f] ? clamp((tick - R.ticks[f]) / (nt - R.ticks[f]), 0, 1) : 0;
  V.forEach((v, i) => {
    const s = v.s = stateOf(i, f, k), on = s.team === 2 || s.team === 3, alive = on && s.hp > 0;
    v.up = alive && !(cam === 'pov' && i === sel);
    v.fig.root.visible = v.up || (on && !alive && s.x !== 0 && tick >= R.cur.live); if (v.fig.root.visible) v.fig.pose(s, tick, i === sel);
  });
  drawEffects(tick);
  const auto = cut >= 100; // при слежении потолок над игроком убирается сам
  cutPlane.constant = !auto ? bounds.lo + 40 + (bounds.hi - bounds.lo + 60) * cut / 100 : cam === 'follow' && V[sel]?.s.hp ? V[sel].s.z + 170 : 1e5;
  // крыши прячем, когда смотрим снаружи, и возвращаем в виде от первого лица
  const showRoof = cam === 'pov' || roofs, sky = showRoof && real ? skyOf(R.header.map) : 0xb9b6aa;
  if (cam === 'pov' && auto) cutPlane.constant = 1e5;
  if (scene.background.getHex() !== sky) scene.background.set(sky);
  if (real) { real.U.uRoof.value = showRoof ? 1 : 0; real.U.uCut.value = showRoof && auto ? 1e6 : cutPlane.constant; }
  if (real) { const f = cam === 'follow' && V[sel]?.up ? V[sel].s : null; real.U.uWho.value.set(f?.x || 0, f?.y || 0, f?.z || 0, f ? 1 : 0); }
  const sk = showRoof + ':' + cut + ':' + (real ? 1 : 0); if (sk !== shadowKey) { shadowKey = sk; const u = real?.U.uCut, was = u?.value; if (u && auto) u.value = 1e6; renderer.shadowMap.needsUpdate = true; renderer.render(scene, camera); if (u) u.value = was; }
  if (cam === 'pov' && sel >= 0) {
    const s = V[sel].s, y = s.yaw * Math.PI / 180, p = s.pitch * Math.PI / 180, z = s.z + (s.fl & 8 ? 46 : 64);
    if (s.hp) { camera.position.set(s.x, s.y, z); camera.lookAt(s.x + Math.cos(y) * Math.cos(p), s.y + Math.sin(y) * Math.cos(p), z - Math.sin(p)); }
    const fov = s.fl & 4 ? 32 : 74; if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  } else {
    if (cam === 'follow' && sel >= 0 && V[sel].s.hp) { const s = V[sel].s; prevT.copy(ctl.target); ctl.target.lerp(v3.set(s.x, s.y, s.z + 50), 0.35); camera.position.add(v3.copy(ctl.target).sub(prevT)); }
    ctl.update();
  }
  camera.updateMatrixWorld();
  V.forEach((v, i) => { if (v.up) { v.label.className = side(v.s.team) + (i === sel ? ' sel' : ''); place(v.label, v.s.x, v.s.y, v.s.z + 88); } else v.label.style.display = 'none'; });
  // бомба
  if (c4Mesh.parent !== dynamic) { dynamic.add(c4Mesh); $('labels').append(c4Label); }
  const b = R.bombNow, c = R.c4.subarray(f * 4, f * 4 + 4); let bp = null, carried = false;
  if (b && !(b.exploded > 0 && tick >= b.exploded)) bp = b.pos; else if (!b && c[0] === -1 && tick >= R.cur.live) bp = [c[1], c[2], c[3]];
  else if (!b && c[0] >= 0 && V[c[0]]?.up) { const s = V[c[0]].s; bp = [s.x, s.y, s.z + 100]; carried = true; }
  c4Mesh.visible = !!bp && !carried; if (bp) { if (!carried) c4Mesh.position.set(bp[0], bp[1], bp[2] + 5); const blink = b && b.defused < 0 && Math.floor(tick / 16) % 2; c4Label.style.opacity = blink ? 0.55 : 1; c4Label.textContent = b && b.defused > 0 && tick >= b.defused ? 'C4 обезврежена' : 'C4'; place(c4Label, bp[0], bp[1], carried ? bp[2] + (camera.position.distanceTo(v3.set(...bp)) * 0.03) : bp[2] + 24); } else c4Label.style.display = 'none';
  renderer.render(scene, camera);
}
let lastT = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
  if (!R || !ready || document.hidden) { if (!R) renderer.render(scene, camera); return; }
  ctl.autoRotate = demoBg && !calm; ctl.autoRotateSpeed = 0.35;
  if (playing && !$('dlg').open) {
    tick += dt * RATE * speed;
    if (tick >= R.cur.end) { if (round < R.rounds.length - 1) goRound(round + 1); else { tick = R.cur.end; setPlay(false); } }
    $('seek').value = tick;
  }
  draw();
  if (Math.abs(tick - hudAt) > 6) { hudAt = tick; hud(); }
}

// ═════════ загрузка ═════════
async function open(res, bg = false) {
  const map = await loadMap(res.header.map || '').catch(() => null); // нет модели — рисуем рельеф по следам
  if (bg && document.body.classList.contains('busy')) return;
  real?.dispose(); demoBg = bg;
  R = res; M = R.players.length; real = map ? buildWorld(map, R) : null; roofs = false; $('roof').checked = false; $('roofBox').hidden = !map; prepare(); buildMap(R); makePlayers(); sel = -1; ready = false;
  $('rounds').textContent = '';
  R.rounds.forEach((r, i) => { const b = el('button', 'w' + r.winner, i + 1); b.type = 'button'; b.title = `Раунд ${i + 1}: ${r.winner === 2 ? 'победа террористов' : r.winner === 3 ? 'победа спецназа' : 'запись оборвалась'}${REASON[r.reason] ? ', ' + REASON[r.reason] : ''}`; b.onclick = () => goRound(i); $('rounds').append(b); });
  $('start').hidden = !bg; $('ui').hidden = bg; resize(); $('cutBox').hidden = bounds.hi - bounds.lo < 200; $('cut').value = cut = 100;
  goRound(0); setCam('free'); ready = true; $('seek').value = tick; setPlay(!bg || !calm); if (bg) return;
  document.title = (R.header.map || 'Карта') + ' · Демки CS2 в 3D';
}
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let worker = null;
function status(p, text) { $('busy').hidden = false; $('busy').querySelector('i').style.width = Math.round(p * 100) + '%'; $('busy').querySelector('span').textContent = text; }
function fail(msg) { document.body.classList.remove('busy'); $('busy').hidden = true; $('error').hidden = false; $('error').textContent = msg; }
function load(file) {
  if (!file) return;
  $('error').hidden = true; document.body.classList.add('busy'); status(0, 'Открываю файл'); worker?.terminate();
  worker = new Worker(new URL('worker.js', import.meta.url));
  worker.onerror = e => fail('Не удалось запустить разбор демки: ' + (e.message || 'ошибка браузера') + '.');
  worker.onmessage = ({ data: d }) => {
    if (d.progress !== undefined) status(d.progress, `Разобрано ${Math.round(d.progress * 100)}%${d.map ? ', карта ' + d.map : ''}`);
    else { worker.terminate(); worker = null; if (d.error) return fail(d.error); done(d.result); }
  };
  worker.postMessage(file);
}
async function done(r, bg) { if (!bg) status(1, 'Загружаю карту'); try { await open(r, bg); } catch (e) { console.error(e); R = null; $('ui').hidden = true; $('start').hidden = false; return fail('Демка прочитана, но показать её не получилось: ' + e.message); } if (!bg) { document.body.classList.remove('busy'); $('busy').hidden = true; } }
const unpack = (s, T) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new T(u.buffer); };
let example = null;
async function sample(bg) {
  if (!bg) { $('error').hidden = true; document.body.classList.add('busy'); status(0.3, 'Загружаю пример'); }
  try {
    if (example) return done(example, bg);
    const res = await fetch(new URL('sample.json', import.meta.url)); if (!res.ok) throw new Error('файл примера не найден');
    const s = await res.json(), q = unpack(s.pos, Int16Array);
    s.pos = Float32Array.from(q, (v, i) => i % 5 < 3 ? v / 2 : v / 90); s.ticks = unpack(s.ticks, Int32Array); s.st = unpack(s.st, Uint8Array); s.def = unpack(s.def, Uint16Array); s.money = unpack(s.money, Uint16Array); s.c4 = Float32Array.from(unpack(s.c4, Int16Array), (v, i) => i % 4 ? v / 2 : v); s.floor = Float32Array.from(unpack(s.floor, Int16Array));
    example = s; if (bg && (R || document.body.classList.contains('busy'))) return; done(s, bg);
  } catch (e) { if (!bg) fail('Пример не загрузился: ' + e.message + '.'); }
}

$('file').onchange = e => { load(e.target.files[0]); e.target.value = ''; };
$('sample').onclick = () => sample(false);
for (const n of ['dragover', 'dragleave', 'drop']) addEventListener(n, e => { e.preventDefault(); $('drop').classList.toggle('over', n === 'dragover'); if (n === 'drop' && !document.body.classList.contains('busy')) { if (R && !demoBg) $('again').click(); load(e.dataTransfer.files[0]); } });
$('play').onclick = () => { if (tick >= R.cur.end) goRound(round); setPlay(!playing); };
$('prev').onclick = () => goRound(tick - R.cur.live > 4 * RATE ? round : round - 1); $('next').onclick = () => goRound(round + 1);
$('speed').onchange = e => { speed = +e.target.value; };
$('seek').oninput = e => { tick = +e.target.value; hudAt = -1e9; };
$('stats').onclick = table; $('keys').onclick = help;
$('again').onclick = () => { document.title = 'Демки CS2 в 3D'; speed = 1; $('speed').value = 1; sample(true); };
$('roof').onchange = e => { roofs = e.target.checked; };
$('cut').oninput = e => { cut = +e.target.value; };
document.querySelectorAll('[data-cam]').forEach(b => b.onclick = () => setCam(b.dataset.cam));
addEventListener('keydown', e => {
  if (!R || demoBg || $('dlg').open || e.ctrlKey || e.metaKey || e.altKey || e.target.tagName === 'SELECT') return;
  const seek = d => { tick = clamp(tick + d * RATE, R.cur.start, R.cur.end); $('seek').value = tick; hudAt = -1e9; };
  const c = e.code, dg = /^Digit(\d)$/.exec(c);
  if (c === 'Space') $('play').click(); else if (c === 'ArrowLeft') seek(-5); else if (c === 'ArrowRight') seek(5); else if (c === 'BracketLeft') goRound(round - 1); else if (c === 'BracketRight') goRound(round + 1);
  else if (dg) { const i = [...order[2], ...order[3]][(+dg[1] + 9) % 10]; if (i !== undefined) select(i); }
  else if (c === 'KeyF') setCam('free'); else if (c === 'KeyT') setCam('top'); else if (c === 'KeyC') setCam('follow'); else if (c === 'KeyV') setCam('pov'); else return;
  e.preventDefault();
});
resize(); requestAnimationFrame(loop); sample(true);

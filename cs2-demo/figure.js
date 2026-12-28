/* Фигура бойца: ноги шагают, руки держат оружие нужного вида. Смотрит вдоль +X. */
import * as THREE from 'three';
const M = (c, o) => new THREE.MeshLambertMaterial({ color: c, ...o });
const box = (x, y, z, px = 0, py = 0, pz = 0) => new THREE.BoxGeometry(x, y, z).translate(px, py, pz);
const cap = (r, l) => new THREE.CapsuleGeometry(r, l, 4, 10).rotateX(Math.PI / 2);
const G = {
  thigh: cap(4.6, 11).translate(0, 0, -8), shin: cap(3.7, 11).translate(0, 0, -8), boot: box(12, 6, 5, 2.5, 0, -17), hips: box(11, 17, 9), torso: new THREE.CapsuleGeometry(8, 9, 5, 12).rotateX(Math.PI / 2).scale(.95, 1.25, 1), vest: box(17.5, 18, 15, 0, 0, 1), pouch: box(3, 13, 5, 9.6, 0, -4), pack: box(6, 14, 14, -10.5, 0, 1),
  head: new THREE.SphereGeometry(5.6, 16, 12).scale(1, .92, 1.12), helmet: new THREE.SphereGeometry(6.8, 16, 10, 0, Math.PI * 2, 0, Math.PI * .56).rotateX(Math.PI / 2), mask: box(3, 9, 5, 4, 0, -2.5), goggles: box(2.5, 8.6, 2.6, 5, 0, 1), upper: cap(3.1, 9), fore: cap(2.7, 10), hand: new THREE.SphereGeometry(2.9, 8, 6),
  ring: new THREE.RingGeometry(24, 29, 40), blob: new THREE.CircleGeometry(17, 24),
};
const mats = { 2: { cloth: M(0xb9702a), vest: M(0x57452f), dark: M(0x3a2f24), head: M(0x3d3329) }, 3: { cloth: M(0x2f6fb5), vest: M(0x22364c), dark: M(0x1c2530), head: M(0x27445f) } };
const skin = M(0xd9ab84), steel = M(0x2a2c2b), wood = M(0x8a5a2f), green = M(0x4d5b3a), blade = M(0xc9ced0), red = M(0xc8321f), ringM = new THREE.MeshBasicMaterial({ color: 0xffd24a, side: 2 }), blobM = new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: .28, depthWrite: false });
const ghostM = c => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: .42, depthWrite: false, depthFunc: THREE.GreaterDepth });
const ghosts = { 2: ghostM(0xff8c1a), 3: ghostM(0x2f8cff) };

const PISTOL = new Set([1, 2, 3, 4, 30, 31, 32, 36, 61, 63, 64]), SNIPER = new Set([9, 11, 38, 40]), SMG = new Set([17, 19, 23, 24, 26, 33, 34]), NADE = new Set([43, 44, 45, 46, 47, 48]);
const kind = id => id === 7 || id === 13 ? 'ak' : id === 49 ? 'c4' : PISTOL.has(id) ? 'pistol' : SNIPER.has(id) ? 'sniper' : SMG.has(id) ? 'smg' : NADE.has(id) ? 'nade' : id === 42 || id === 59 || id >= 500 ? 'knife' : id ? 'rifle' : 'none';
// части: [длина, ширина, высота, x, y, z, материал]
const GUNS = {
  ak: [[20, 2.6, 4.4, 8, 0, 0, steel], [13, 1.5, 1.5, 24, 0, 1, steel], [8, 2.9, 3, 19, 0, 0, wood], [10, 2.3, 4, -6, 0, -1, wood], [3.6, 2, 9, 11, 0, -6, steel], [2.6, 2, 5, 3, 0, -4, wood]],
  rifle: [[20, 2.6, 4.4, 8, 0, 0, steel], [13, 1.5, 1.5, 24, 0, .8, steel], [9, 2.9, 3, 19, 0, .3, steel], [9, 2.2, 4.4, -6, 0, -.8, steel], [3, 2, 8, 10, 0, -5.6, steel], [2.4, 2, 5, 3, 0, -4, steel], [7, 1.8, 2, 7, 0, 3.4, steel]],
  sniper: [[24, 3, 5, 8, 0, 0, green], [25, 1.6, 1.6, 32, 0, 1, steel], [11, 2.6, 6, -8, 0, -1, green], [13, 2.8, 2.8, 8, 0, 5, steel], [3, 2, 5, 11, 0, -4, steel]],
  smg: [[14, 2.8, 5, 7, 0, 0, steel], [6, 1.6, 1.6, 17, 0, 1, steel], [2.4, 1.8, 9, 9, 0, -6, steel], [7, 1.4, 3, -3, 0, 0, steel]],
  pistol: [[9.5, 2, 2.8, 8, 0, 1.4, steel], [2.8, 1.9, 5, 5, 0, -2, steel]], knife: [[9, .7, 2, 10, 0, 1, blade], [4.5, 1.5, 2, 4, 0, 1, steel]], nade: [[4.4, 4.4, 5.6, 6, 0, 1, green]], c4: [[9, 11, 4, 8, 0, 0, red]], none: [],
};
const geos = new Map(), gg = a => { const k = a.slice(0, 6).join(); if (!geos.has(k)) geos.set(k, box(...a.slice(0, 6))); return geos.get(k); };

export function makeFigure() {
  const root = new THREE.Group(), turn = new THREE.Group(), body = new THREE.Group(), aim = new THREE.Group(), head = new THREE.Group(); root.add(turn); turn.add(body);
  const parts = [], mk = (geo, m, parent, slot) => { const o = new THREE.Mesh(geo, m); parent.add(o); if (slot) parts.push([o, slot]); return o; };
  const legs = [-1, 1].map(s => { const hip = new THREE.Group(), knee = new THREE.Group(); hip.position.set(0, s * 5.2, 0); mk(G.thigh, null, hip, 'cloth'); knee.position.z = -17; mk(G.shin, null, knee, 'dark'); mk(G.boot, steel, knee); hip.add(knee); body.add(hip); return { hip, knee, s }; });
  mk(G.hips, null, body, 'dark').position.z = 2;
  const chest = new THREE.Group(); chest.position.z = 16; body.add(chest); mk(G.torso, null, chest, 'cloth'); mk(G.vest, null, chest, 'vest'); mk(G.pouch, null, chest, 'dark'); mk(G.pack, null, chest, 'vest');
  head.position.z = 18; chest.add(head); mk(G.head, skin, head); const helmet = mk(G.helmet, null, head, 'head'); helmet.position.z = .6; const mask = mk(G.mask, null, head, 'dark'), gog = mk(G.goggles, steel, head);
  aim.position.set(0, 0, 9); chest.add(aim); const gun = new THREE.Group(); gun.position.set(10, -4, -1); aim.add(gun);
  const arm = (from, to) => { // плечо и предплечье между двумя точками с локтем вниз
    const mid = from.clone().lerp(to, .5).add(new THREE.Vector3(-1, from.y > 0 ? 2 : -2, -4.5)), up = new THREE.Vector3(0, 0, 1);
    for (const [a, b, geo] of [[from, mid, G.upper], [mid, to, G.fore]]) { const o = mk(geo, null, aim, 'cloth'); o.position.copy(a).lerp(b, .5); o.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize()); o.scale.z = a.distanceTo(b) / 15; }
    mk(G.hand, null, aim, 'dark').position.copy(to);
  };
  arm(new THREE.Vector3(0, -11, 0), new THREE.Vector3(13, -4.5, -4)); arm(new THREE.Vector3(0, 11, 0), new THREE.Vector3(23, -3, -3));
  const ghost = [mk(new THREE.CapsuleGeometry(10, 42, 4, 10).rotateX(Math.PI / 2).translate(0, 0, 0), ghosts[2], body)]; ghost[0].renderOrder = 3;
  const ring = mk(G.ring, ringM, root), blob = mk(G.blob, blobM, root); ring.position.z = 3; blob.position.z = 1.5; blob.renderOrder = 1;
  let team = 0, k = '', phase = 0, px = 0, py = 0, pt = 0, amp = 0;
  return {
    root, ring,
    pose(s, tick, sel) {
      if (s.team !== team) { team = s.team; for (const [o, slot] of parts) o.material = mats[team][slot]; ghost[0].material = ghosts[team]; mask.visible = team === 2; gog.visible = team === 3; }
      const want = s.hp ? kind(s.item) : 'none';
      if (want !== k) { k = want; gun.clear(); for (const g of GUNS[k]) gun.add(new THREE.Mesh(gg(g), g[6])); }
      root.position.set(s.x, s.y, s.z); ring.visible = sel && s.hp > 0; helmet.visible = !!(s.fl & 1); aim.visible = s.hp > 0; ghost[0].visible = s.hp > 0;
      if (!s.hp) { // лежит
        turn.rotation.set(0, 0, s.yaw * Math.PI / 180); body.position.set(0, 0, 8); body.rotation.set(0, -Math.PI / 2 + .08, 0); chest.rotation.y = 0; blob.visible = false;
        legs.forEach(l => { l.hip.rotation.y = l.s * .22; l.knee.rotation.y = .3; }); pt = tick; px = s.x; py = s.y; return;
      }
      const dt = (tick - pt) / 64, d = Math.hypot(s.x - px, s.y - py), v = dt > 0 && dt < .5 ? Math.min(260, d / dt) : amp * 250; if (dt > 0) phase += Math.min(d, 60) / 17; pt = tick; px = s.x; py = s.y;
      amp += (v / 250 - amp) * .25; const duck = s.fl & 8 ? 1 : 0, a = Math.min(1, amp) * .75, yaw = s.yaw * Math.PI / 180, pitch = s.pitch * Math.PI / 180;
      turn.rotation.z = yaw; body.rotation.set(0, 0, 0); body.position.set(duck ? -4 : 0, 0, duck ? 22 : 36.5);
      for (const l of legs) { const w = Math.sin(phase + (l.s > 0 ? Math.PI : 0)) * a; l.hip.rotation.y = -w - (duck ? 1.25 : .08); l.knee.rotation.y = Math.max(0, -Math.sin(phase + (l.s > 0 ? Math.PI : 0) - .9)) * a * 1.3 + (duck ? 1.9 : .14); }
      chest.rotation.y = duck ? .18 : .06 + a * .1; aim.rotation.y = pitch * .9 - chest.rotation.y; head.rotation.y = pitch * .7; blob.visible = true;
    },
  };
}

/* Настоящая геометрия карты: загрузка, материалы, тени, срез крыш, лучи для трассеров. */
import * as THREE from 'three';

// пол, стены, верх (крыши, ящики), небо, рисунок стен: 0 штукатурка, 1 кирпич, 2 профлист, 3 каменные блоки
const LOOK = {
  de_dust2: [0xcdbb98, 0xd0a064, 0x9c7a4e, 0xa9cbe0, 3], de_mirage: [0xb9b0a0, 0xe0b27c, 0xa9744a, 0x9fc6e2, 0], de_inferno: [0xaaa398, 0xdca873, 0xb8684a, 0xa8c8dc, 0],
  de_nuke: [0xa3a59f, 0x86a9bb, 0xd2a548, 0xb4cbd8, 2], de_ancient: [0x8d9273, 0x7f8c74, 0xa7ab8c, 0xa9c2bd, 3], de_anubis: [0xcdbd9c, 0xc79a60, 0x8f9f8a, 0xa4cbdc, 3],
  de_overpass: [0x9fa396, 0xbfa684, 0x7f9a74, 0xb0c8d4, 1], de_train: [0x98948e, 0xa8745a, 0x6f8a86, 0xb3c3cc, 1], de_vertigo: [0xb0b4b2, 0xc6c9c4, 0xd6d8d3, 0x9cc4e4, 0], de_cache: [0xa5a698, 0xa8937c, 0xc3c2b3, 0xb0c6d0, 1],
  de_cbble: [0xa9a68c, 0xb3a68c, 0xc7bfa8, 0xa8c4d8, 3], cs_italy: [0xb9a88c, 0xdaaa74, 0xc27a56, 0xa4c8e0, 0], cs_office: [0xb4b7b8, 0xa98a76, 0xd8dcde, 0xc2d2dc, 1],
};
export const hasMap = m => m in LOOK;
export const skyOf = m => (LOOK[m] || [])[3] ?? 0xb9b6aa;

const cache = new Map();
export async function loadMap(name) {
  if (!hasMap(name)) return null;
  if (cache.has(name)) return cache.get(name);
  const res = await fetch(new URL(`maps/${name}.json`, import.meta.url));
  if (!res.ok) return null;
  const j = await res.json(), dec = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  const dv = dec(j.v), di = dec(j.i), V = new Float32Array(j.verts * 3), I = new Uint32Array(j.tris * 3), last = [0, 0, 0];
  let k = 0, nx = 0;
  const rd = d => { let x = 0, s = 0, c; do { c = d[k++]; x |= (c & 127) << s; s += 7; } while (c & 128); return x >>> 0; };
  for (let i = 0; i < V.length; i++) { const z = rd(dv); last[i % 3] += z & 1 ? -(z + 1) / 2 : z / 2; V[i] = last[i % 3]; }
  k = 0;
  for (let i = 0; i < I.length; i++) { const x = rd(di); I[i] = x ? nx - x : nx++; }
  const m = { name, V, I };
  cache.clear(); cache.set(name, m); // держим одну карту, чтобы не копить память
  return m;
}

// Высота, выше которой в режиме «без крыш» всё прячется: самый верхний пол поблизости + человеческий рост с запасом.
function ceiling(R) {
  const G = R.grid, F = R.floor, PAD = 24;
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let i = 0; i < F.length; i += 4) { if (F[i + 3] < 6) continue; x0 = Math.min(x0, F[i]); x1 = Math.max(x1, F[i]); y0 = Math.min(y0, F[i + 1]); y1 = Math.max(y1, F[i + 1]); }
  x0 -= PAD; y0 -= PAD;
  const w = x1 - x0 + PAD + 1, h = y1 - y0 + PAD + 1, NONE = -1e6;
  let a = new Float32Array(w * h).fill(NONE);
  for (let i = 0; i < F.length; i += 4) if (F[i + 3] >= 6) { const k = (F[i + 1] - y0) * w + F[i] - x0; a[k] = Math.max(a[k], F[i + 2] + 150); }
  const walked = a.slice();
  for (let pass = 0; pass < 20; pass++) { // расходимся от проходимой зоны, соседние крыши берут высоту ближайшего пола
    const b = a.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const k = y * w + x; if (a[k] !== NONE) continue;
      let m = NONE; for (const d of [1, -1, w, -w]) m = Math.max(m, a[k + d]);
      if (m !== NONE) b[k] = m;
    }
    a = b;
  }
  const tex = new THREE.DataTexture(a, w, h, THREE.RedFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.needsUpdate = true;
  return { tex, box: new THREE.Vector4(x0 * G, y0 * G, w * G, h * G), walked };
}

const DISCARD = `
  if (uRoof < 0.5) { vec2 cuv = (vWP.xy - uBox.xy) / uBox.zw; if (cuv.x < 0. || cuv.y < 0. || cuv.x > 1. || cuv.y > 1. || vWP.z > texture2D(uCeil, cuv).r) discard; }
  if (vWP.z > uCut) discard;`;
const HEAD = 'uniform float uRoof, uCut; uniform sampler2D uCeil; uniform vec4 uBox; varying vec3 vWP;\n';

export function buildWorld(map, R) {
  const look = LOOK[map.name], c = ceiling(R), group = new THREE.Group();
  const U = { uRoof: { value: 0 }, uCut: { value: 1e6 }, uCeil: { value: c.tex }, uBox: { value: c.box }, cF: { value: new THREE.Color(look[0]) }, cW: { value: new THREE.Color(look[1]) }, cT: { value: new THREE.Color(look[2]) }, uKind: { value: look[4] }, uWho: { value: new THREE.Vector4() } };
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(map.V, 3)); g.setIndex(new THREE.BufferAttribute(map.I, 1)); g.computeBoundingSphere();
  const vert = s => { s.vertexShader = 'varying vec3 vWP;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = position;'); };
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide, flatShading: true });
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, U); vert(s);
    s.fragmentShader = HEAD + `uniform vec3 cF, cW, cT; uniform float uKind; uniform vec4 uWho;
      float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
      float fade(vec2 p){ vec2 w = fwidth(p); return 1. - smoothstep(.12, .55, max(w.x, w.y)); }
      // шов кладки: 1 на шве
      float joint(vec2 p, float t){ vec2 f = abs(fract(p) - .5); vec2 w = fwidth(p); vec2 e = smoothstep(vec2(.5 - t) - w, vec2(.5 - t) + w, f); return max(e.x, e.y); }
    ` + s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      ${DISCARD}
      if (uWho.w > .5 && vWP.z > uWho.z + 6.) { // вырез в стене между камерой и бойцом
        vec3 ray = uWho.xyz + vec3(0., 0., 40.) - cameraPosition; float k = dot(vWP - cameraPosition, ray) / dot(ray, ray);
        if (k < .96 && distance(vWP, cameraPosition + ray * k) < 30. + 70. * k) discard;
      }
      vec3 wn = normalize(cross(dFdx(vWP), dFdy(vWP))); float up = abs(wn.z); vec3 col; vec2 fuv = (vWP.xy - uBox.xy) / uBox.zw; float rise = all(greaterThan(fuv, vec2(0.))) && all(lessThan(fuv, vec2(1.))) ? vWP.z - texture2D(uCeil, fuv).r + 150. : 0.; // высота над полом
      float big = vn(vWP.xy / 210. + vWP.z / 300.) * .6 + vn(vWP.xy / 47.) * .4;
      if (up > .6) {
        vec2 p = vWP.xy / 64.; float f = fade(p);
        col = mix(cF, cT, step(24., rise) * step(rise, 5000.)) * (.86 + .24 * big);
        col *= 1. + f * ((h21(floor(p)) - .5) * .11 - .2 * joint(p, .018));
        float fine = fade(vWP.xy / 5.); col *= 1. + fine * (vn(vWP.xy / 4.) - .5) * .16;
      } else {
        vec2 t = normalize(vec2(-wn.y, wn.x) + 1e-5); vec2 q = vec2(dot(vWP.xy, t), vWP.z);
        col = cW * (.84 + .28 * vn(q / 130.));
        vec2 s = uKind < .5 ? vec2(1e5, 1e5) : uKind < 1.5 ? vec2(24., 9.) : uKind < 2.5 ? vec2(10., 1e5) : vec2(56., 28.);
        if (uKind < .5) { float f = fade(q / 7.); col *= 1. + f * (vn(q / 6.) - .5) * .16; col = mix(col, cW * .74, smoothstep(.62, .8, vn(q / 70. + 9.)) * .5); }
        else { vec2 p = q / s; if (uKind != 2.) p.x += .5 * mod(floor(p.y), 2.); float f = fade(p);
          if (uKind > 1.5 && uKind < 2.5) col *= 1. + f * .13 * sin(q.x / 10. * 6.2832);
          else col *= 1. + f * ((h21(floor(p)) - .5) * .24 - .28 * joint(p, .045)); }
        col *= .78 + .22 * smoothstep(0., 60., rise); // к полу стены темнее
      }
      if (uRoof < .5) { vec2 cuv = (vWP.xy - uBox.xy) / uBox.zw; float d = min(texture2D(uCeil, cuv).r, uCut) - vWP.z; col = mix(cT * 1.08, col, smoothstep(3., 9., d)); } // светлая кромка среза
      diffuseColor.rgb = col;`);
  };
  const mesh = new THREE.Mesh(g, mat); mesh.receiveShadow = mesh.castShadow = true;
  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  depth.onBeforeCompile = s => { Object.assign(s.uniforms, U); vert(s); s.fragmentShader = HEAD + s.fragmentShader.replace('#include <clipping_planes_fragment>', DISCARD); };
  mesh.customDepthMaterial = depth;
  group.add(mesh);
  return { group, U, ray: rayGrid(map), dispose() { g.dispose(); mat.dispose(); depth.dispose(); c.tex.dispose(); } };
}

// Равномерная сетка по XY: куда попадает луч (для трассеров)
function rayGrid({ V, I }) {
  const C = 160, W = 256, H = W / 2, count = new Uint32Array(W * W + 1), n = I.length / 3;
  const cell = v => Math.max(0, Math.min(W - 1, Math.floor(v / C) + H));
  const each = (t, fn) => {
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    const x0 = cell(Math.min(V[a], V[b], V[c])), x1 = cell(Math.max(V[a], V[b], V[c])), y0 = cell(Math.min(V[a + 1], V[b + 1], V[c + 1])), y1 = cell(Math.max(V[a + 1], V[b + 1], V[c + 1]));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) fn(y * W + x);
  };
  for (let t = 0; t < n; t++) each(t, k => count[k + 1]++);
  for (let i = 0; i < W * W; i++) count[i + 1] += count[i];
  const list = new Uint32Array(count[W * W]), at = count.slice();
  for (let t = 0; t < n; t++) each(t, k => { list[at[k]++] = t; });
  return (o, d, max) => { // → расстояние до препятствия
    let x = cell(o[0]), y = cell(o[1]), best = max;
    const sx = d[0] > 0 ? 1 : -1, sy = d[1] > 0 ? 1 : -1, ix = Math.abs(C / d[0]), iy = Math.abs(C / d[1]);
    let tx = d[0] ? ((x - H + (sx > 0 ? 1 : 0)) * C - o[0]) / d[0] : 1e9, ty = d[1] ? ((y - H + (sy > 0 ? 1 : 0)) * C - o[1]) / d[1] : 1e9;
    for (let step = 0; step < 200; step++) {
      const k = y * W + x;
      for (let j = count[k]; j < count[k + 1]; j++) {
        const t = list[j], a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
        const e1x = V[b] - V[a], e1y = V[b + 1] - V[a + 1], e1z = V[b + 2] - V[a + 2], e2x = V[c] - V[a], e2y = V[c + 1] - V[a + 1], e2z = V[c + 2] - V[a + 2];
        const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x, det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-6) continue;
        const qx = o[0] - V[a], qy = o[1] - V[a + 1], qz = o[2] - V[a + 2], u = (qx * px + qy * py + qz * pz) / det; if (u < 0 || u > 1) continue;
        const rx = qy * e1z - qz * e1y, ry = qz * e1x - qx * e1z, rz = qx * e1y - qy * e1x, v = (d[0] * rx + d[1] * ry + d[2] * rz) / det; if (v < 0 || u + v > 1) continue;
        const h = (e2x * rx + e2y * ry + e2z * rz) / det; if (h > 1 && h < best) best = h;
      }
      const edge = Math.min(tx, ty); if (edge > best) break;
      if (tx < ty) { x += sx; tx += ix; } else { y += sy; ty += iy; }
      if (x < 0 || y < 0 || x >= W || y >= W) break;
    }
    return best;
  };
}

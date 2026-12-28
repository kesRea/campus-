/* Сжимает коллизии карт для веба: node make-maps.js папка_с_mesh. Источник: релизы pnxenopoulos/awpy-data (формат AWMH).
   Геометрия карт принадлежит Valve. Формат: varint-дельты вершин и индексов в base64. */
const fs = require('fs'), path = require('path'), src = process.argv[2];
const MAPS = 'de_ancient de_anubis de_cache de_dust2 de_inferno de_mirage de_nuke de_overpass de_train de_vertigo de_cbble cs_italy cs_office'.split(' ');
for (const m of MAPS) {
  const b = fs.readFileSync(path.join(src, m + '.mesh'));
  if (b.toString('latin1', 0, 4) !== 'AWMH') throw new Error(m + ': не тот формат');
  const nv = b.readUInt32LE(8), nt = b.readUInt32LE(12), V = new Float32Array(b.buffer.slice(b.byteOffset + 16, b.byteOffset + 16 + nv * 12)), I = new Uint32Array(b.buffer.slice(b.byteOffset + 16 + nv * 12, b.byteOffset + 16 + nv * 12 + nt * 12));
  const out = { v: [], i: [] }, put = (a, x) => { while (x > 127) { a.push(x & 127 | 128); x >>>= 7; } a.push(x); }, zz = x => x < 0 ? -2 * x - 1 : 2 * x;
  const id = new Int32Array(nv).fill(-1), last = [0, 0, 0]; let next = 0, tris = 0;
  for (let t = 0; t < nt; t++) {
    const q = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]];
    if (q.some(k => Math.abs(V[k * 3]) > 16000 || Math.abs(V[k * 3 + 1]) > 16000 || Math.abs(V[k * 3 + 2]) > 16000)) continue;
    tris++;
    for (const k of q) {
      if (id[k] < 0) { id[k] = next++; put(out.i, 0); for (let a = 0; a < 3; a++) { const x = Math.round(V[k * 3 + a]); put(out.v, zz(x - last[a])); last[a] = x; } }
      else put(out.i, next - id[k]);
    }
  }
  const f = path.join(__dirname, 'maps', m + '.json');
  fs.writeFileSync(f, JSON.stringify({ map: m, verts: next, tris, v: Buffer.from(out.v).toString('base64'), i: Buffer.from(out.i).toString('base64') }));
  console.log(m, 'треуг.', tris, 'КБ', fs.statSync(f).size >> 10);
}

/* Собирает sample.json из демки: node make-sample.js match.dem [раундов]. Ники и SteamID заменяются. */
const DP = require('./demoparser.js'), fs = require('fs');
const p = new DP({ step: 8 }), d = fs.readFileSync(process.argv[2]);
for (let i = 0; i < d.length; i += 1 << 20) p.push(d.subarray(i, i + (1 << 20)));
const r = p.finish(), n = +process.argv[3] || 3, M = r.players.length;
r.rounds = r.rounds.slice(0, n);
const a = r.rounds[0].start, b = r.rounds[n - 1].end, i0 = r.ticks.findIndex(t => t >= a), i1 = r.ticks.findLastIndex(t => t <= b) + 1;
const b64 = x => Buffer.from(x.buffer, x.byteOffset, x.byteLength).toString('base64'), inR = x => x.start >= a && x.start <= b, rd = x => Math.round(x);
const keep = ['name', 'tick', 'userid', 'attacker', 'assister', 'weapon', 'headshot', 'penetrated', 'thrusmoke', 'noscope', 'dmg_health', 'health'];
const out = { header: { map: r.header.map }, players: r.players.map((_, i) => ({ steamid: '0', name: 'Игрок ' + (i + 1) })), grid: r.grid, items: r.items, rounds: r.rounds,
  events: r.events.filter(e => e.tick >= a && e.tick <= b && /death|hurt|fire/.test(e.name)).map(e => Object.fromEntries(keep.filter(k => e[k]!== undefined && e[k] !== false).map(k => [k, e[k]]))),
  nades: r.nades.filter(inR).map(g => ({ ...g, pts: g.pts.map(q => q.map(rd)) })), fires: r.fires.filter(inR).map(f => ({ ...f, snaps: f.snaps.map(([t, q]) => [t, q.map(v => v.map(rd))]) })), bombs: r.bombs.filter(inR),
  ticks: b64(r.ticks.slice(i0, i1)), st: b64(r.st.slice(i0 * M * 5, i1 * M * 5)), def: b64(r.def.slice(i0 * M, i1 * M)), money: b64(r.money.slice(i0 * M, i1 * M)),
  pos: b64(Int16Array.from(r.pos.slice(i0 * M * 5, i1 * M * 5), (v, i) => rd(i % 5 < 3 ? v * 2 : (((v + 540) % 360) - 180) * 90))),
  c4: b64(Int16Array.from(r.c4.slice(i0 * 4, i1 * 4), (v, i) => rd(i % 4 ? v * 2 : v))), floor: b64(Int16Array.from(r.floor, rd)) };
fs.writeFileSync(__dirname + '/sample.json', JSON.stringify(out));

/* Разбор демки в фоне. Файл читается прямо на устройстве, никуда не отправляется. */
importScripts('demoparser.js', 'vendor/fzstd.js');

onmessage = async ({ data: file }) => {
  try {
    const m = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const is = (...b) => b.every((x, i) => m[i] === x);
    if (is(0x42, 0x5a, 0x68) || is(0x50, 0x4b) || is(0x52, 0x61, 0x72)) throw new Error('Это архив bz2, zip или rar. Распакуйте его и откройте файл .dem.');
    const p = new DemoParser({ step: 4 });
    let stream = file.stream(), read = 0, shown = 0;
    const count = new TransformStream({ transform(c, ctl) {
      read += c.length;
      if (read - shown > 4e6) { shown = read; postMessage({ progress: read / file.size, map: p.header.map, players: p.players.length, tick: p.tick }); }
      ctl.enqueue(c);
    } });
    stream = stream.pipeThrough(count);
    if (is(0x1f, 0x8b)) stream = stream.pipeThrough(new DecompressionStream('gzip'));
    let feed = c => p.push(c);
    let z = null;
    if (is(0x28, 0xb5, 0x2f, 0xfd)) { z = new fzstd.Decompress(c => p.push(c)); feed = c => z.push(c); }
    const rd = stream.getReader();
    for (;;) { const { done, value } = await rd.read(); if (done) break; if (p.done) break; feed(value); }
    const r = p.finish();
    r.file = file.name;
    postMessage({ result: r }, [r.ticks, r.pos, r.st, r.def, r.money, r.c4, r.floor].map(a => a.buffer));
  } catch (e) {
    postMessage({ error: e && e.message || String(e) });
  }
};

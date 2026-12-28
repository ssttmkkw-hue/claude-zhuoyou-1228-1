/* 擂台：让两种难度分坐村民与年兽，量出谁更强。纯本地计算。
   node tools/arena.js [局数=1000] [年景=轮流] [村民难度=normal,hard,master] [年兽难度=同左]   同一批种子，发牌相同，便于比较 */
const os = require('os'), cp = require('child_process');
function worker(from, to, step, vill, beast, only) {
  for (const f of ['data', 'game', 'dialogue', 'brain', 'ai']) require('../js/' + f + '.js');
  const { data: D, game: G, ai: A } = globalThis.NianShou, years = Object.keys(D.years), seats = D.chars.map(c => ({ name: c.name, persona: c.key }));
  const o = { n: 0, win: 0, hit: 0, ms: 0, year: {} };
  for (let i = from; i < to; i += step) {
    let s = G.createGame({ seed: 'arena-' + i, seats, options: { year: only || years[i % years.length] } });
    const t = A.createTable('arena-' + i, s.seats, s.seats.map(p => p.role === 'beast' ? beast : vill));
    while (!G.isOver(s)) { const t0 = performance.now(), a = A.nextAction(s, t); o.ms = Math.max(o.ms, performance.now() - t0); s = G.applyAction(s, a); }
    const w = s.result.side === 'village', y = o.year[s.year] = o.year[s.year] || [0, 0];
    o.n++; o.win += w; o.hit += s.final.hit; y[0] += w; y[1]++;
  }
  process.stdout.write(JSON.stringify(o));
}
if (process.argv[2] === '--worker') { const a = process.argv.slice(3); worker(+a[0], +a[1], +a[2], a[3], a[4], a[5]); return; }
const games = +process.argv[2] || 1000, year = process.argv[3] && process.argv[3] !== 'all' ? process.argv[3] : '', levels = (process.argv[4] || 'normal,hard,master').split(','), foes = process.argv[5] ? process.argv[5].split(',') : levels, n = os.cpus().length;
const run = (v, b) => Promise.all([...Array(n).keys()].map(k => new Promise((ok, no) => {
  const c = cp.spawn(process.execPath, [__filename, '--worker', k, games, n, v, b, year], { stdio: ['ignore', 'pipe', 'inherit'] }), buf = [];
  c.stdout.on('data', d => buf.push(d)); c.on('close', code => code ? no(new Error('对局进程出错')) : ok(JSON.parse(Buffer.concat(buf))));
})));
(async () => {
  console.log(`每组 ${games} 局，村民胜率（标准误约 ${(50 / Math.sqrt(games)).toFixed(1)} 个百分点）`);
  for (const v of levels) for (const b of foes) {
    const r = await run(v, b), sum = f => r.reduce((a, x) => a + f(x), 0), pc = (a, b) => (a / b * 100).toFixed(1) + '%', N = sum(x => x.n);
    const ys = [...new Set(r.flatMap(x => Object.keys(x.year)))].map(y => `${y} ${pc(sum(x => (x.year[y] || [0])[0]), sum(x => (x.year[y] || [0, 0])[1]))}`);
    console.log(`村民 ${v} 对 年兽 ${b}：${pc(sum(x => x.win), N)}，平均揭穿 ${(sum(x => x.hit) / N).toFixed(2)} 只，最慢一步 ${Math.max(...r.map(x => x.ms)).toFixed(0)} 毫秒｜${ys.join('，')}`);
  }
})();

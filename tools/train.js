/* 训练「阅历」：让宗师 AI 自我对局，再用条件逻辑回归学出 js/brain.js 的权重。纯本地计算，不联网。
   node tools/train.js [局数=6000] [轮数=2]   每轮用上一轮的权重重新对局，免得学到过时的习惯 */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const FILE = path.join(__dirname, '../js/brain.js'), N = 7, PAIRS = [];
for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) PAIRS.push([a, b]);

/* 一局取三个样本：每天发言结束时的公开视图 → 21 种组合各自的特征与原有对数权重 */
function worker(from, to, step) {
  for (const f of ['data', 'game', 'dialogue', 'brain', 'ai']) if (f !== 'brain' || fs.existsSync(FILE)) require('../js/' + f + '.js');
  const { data: D, game: G, ai: A } = globalThis.NianShou, years = Object.keys(D.years), seats = D.chars.map(c => ({ name: c.name, persona: c.key })), out = [];
  for (let i = from; i < to; i += step) {
    const seed = 'train-' + i, k = Math.floor(i / step);
    let s = G.createGame({ seed, seats, options: { year: years[k % years.length] } });
    const t = A.createTable(seed, s.seats, k % 3 ? 'master' : 'hard'), beasts = PAIRS.findIndex(p => p.every(x => s.seats[x].role === 'beast'));
    while (!G.isOver(s)) {
      const before = s.phase;
      s = G.applyAction(s, A.nextAction(s, t));
      if (before !== 'speech' || s.phase === 'speech') continue;
      const v = G.viewFor(s, -1), rec = A.record(v), P = A.pairsOf(A.worlds(v, rec, -1, 1)), x = A.traits(v, rec, P.map(r => r.reduce((m, q) => m + q, 0)));
      out.push({ i, y: beasts, p: PAIRS.map(([a, b]) => Math.log(P[a][b] + 1e-9)), f: PAIRS.map(([a, b]) => A.pairTraits(x, a, b).map(q => +q.toFixed(4))) });
    }
  }
  process.stdout.write(JSON.stringify(out));
}
if (process.argv[2] === '--worker') { worker(...process.argv.slice(3).map(Number)); return; }

const spawn = (k, n, games, base) => new Promise((ok, no) => {
  const c = cp.spawn(process.execPath, [__filename, '--worker', base + k, base + games, n], { stdio: ['ignore', 'pipe', 'inherit'] }), buf = [];
  c.stdout.on('data', d => buf.push(d)); c.on('close', code => code ? no(new Error('对局进程出错')) : ok(JSON.parse(Buffer.concat(buf))));
});
function probs(e, w) {
  const u = e.f.map((f, j) => e.p[j] + Math.max(-4, Math.min(4, f.reduce((n, v, k) => n + v * w[k], 0)))), top = Math.max(...u), q = u.map(x => Math.exp(x - top)), s = q.reduce((a, b) => a + b);
  return q.map(x => x / s);
}
const loss = (data, w) => data.reduce((n, e) => n - Math.log(probs(e, w)[e.y] + 1e-12), 0) / data.length;
function solve(A, b) { // 高斯消元
  const n = b.length, m = A.map((r, i) => r.concat(b[i]));
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(m[r][i]) > Math.abs(m[p][i])) p = r;
    [m[i], m[p]] = [m[p], m[i]];
    for (let r = i + 1; r < n; r++) { const f = m[r][i] / m[i][i]; if (f) for (let c = i; c <= n; c++) m[r][c] -= f * m[i][c]; }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { x[i] = m[i][n]; for (let c = i + 1; c < n; c++) x[i] -= m[i][c] * x[c]; x[i] /= m[i][i]; }
  return x;
}
/* 牛顿法；ridge 压住权重，避免对真人的打法过度自信 */
function fit(data, ridge) {
  const K = data[0].f[0].length; let w = Array(K).fill(0);
  for (let it = 0; it < 8; it++) {
    const g = w.map(x => -ridge * x), H = w.map((_, i) => w.map((__, j) => i === j ? ridge : 0));
    for (const e of data) {
      const q = probs(e, w), mean = Array(K).fill(0);
      e.f.forEach((f, j) => f.forEach((v, k) => { mean[k] += q[j] * v; }));
      for (let k = 0; k < K; k++) g[k] += e.f[e.y][k] - mean[k];
      e.f.forEach((f, j) => { if (q[j] < 1e-4) return; const d = f.map((v, k) => v - mean[k]); for (let a = 0; a < K; a++) if (d[a]) for (let b = 0; b < K; b++) H[a][b] += q[j] * d[a] * d[b]; });
    }
    const s = solve(H, g); w = w.map((x, k) => x + s[k]);
  }
  return w;
}
(async () => {
  const games = +process.argv[2] || 6000, rounds = +process.argv[3] || 2, n = os.cpus().length;
  for (let r = 0; r < rounds; r++) {
    const all = (await Promise.all([...Array(n).keys()].map(k => spawn(k, n, games, r * games)))).flat();
    const test = all.filter(e => e.i % 5 === 0), train = all.filter(e => e.i % 5), w = fit(train, 30), zero = w.map(() => 0);
    console.log(`第 ${r + 1} 轮：${all.length} 个样本；留出集对数损失 ${loss(test, zero).toFixed(4)} → ${loss(test, w).toFixed(4)}`);
    fs.writeFileSync(FILE, `/* 「阅历」权重，由 tools/train.js 自我对局训练得出，请勿手改 */\n(function (root) {\n  const NS = root.NianShou = root.NianShou || {};\n  NS.brain = [${w.map(x => +x.toFixed(3)).join(', ')}];\n})(typeof window !== 'undefined' ? window : globalThis);\n`);
  }
})();

/* 无头测试：node test/simulate.js [局数] [难度] [年景]   规则单元测试 + 全 AI 对局统计 */
const assert = require('assert');
for (const f of ['data', 'game', 'dialogue', 'brain', 'ai', 'extra']) require('../js/' + f + '.js');
const NS = globalThis.NianShou, { data: D, game: G, ai: A, dialogue: DL, extra: X } = globalThis.NianShou;
const seats = D.chars.map(c => ({ name: c.name, persona: c.key, human: false }));
const clone = o => JSON.parse(JSON.stringify(o));
const total = +process.argv[2] || 200, diff = process.argv[3] || 'normal', only = process.argv[4];
const YEARS = Object.keys(D.years), yearOf = i => only || YEARS[i % YEARS.length];
if (!D.difficulties[diff] || (only && !D.years[only])) { console.error('难度可选 ' + Object.keys(D.difficulties).join(' / ') + '；年景可选 ' + YEARS.join(' / ')); process.exit(1); }

/* ---------- 规则单元测试 ---------- */
// 座位：0、1 年兽；2 灶婆；3 更夫；4 账房；5 门神；6 灶婆
function fixed(mod) {
  const s = G.createGame({ seed: 'unit', seats });
  ['beast', 'beast', 'zao', 'geng', 'zhang', 'men', 'zao'].forEach((r, i) => { s.seats[i].role = r; s.seats[i].drunk = false; });
  if (mod) mod(s);
  return s;
}
function night(s, steal, guard, zao) {
  for (let i = 0; i < 7; i++) {
    const l = G.legalActions(s, i)[0];
    const t = l.ability === 'steal' ? (steal < 0 ? [] : [steal]) : l.ability === 'men' ? [guard] : l.ability === 'rest' ? [] : (zao && l.ability === 'zao' ? zao.filter(x => x !== i) : l.targets.slice(0, 2));
    s = G.applyAction(s, { type: 'night', seat: i, targets: t });
  }
  return s;
}
const talk = s => { while (s.phase === 'speech') s = G.applyAction(s, { type: 'speak', seat: s.turn, claims: [{ k: 'silent' }], say: '……' }); return s; };
const vote = (s, by) => { by.forEach((t, i) => { s = G.applyAction(s, { type: 'vote', seat: i, target: t }); }); return s; };
{
  let s = night(fixed(), 2, 6);
  assert.equal(s.nights[0].robbed, 2); assert.equal(s.seats[2].info.length, 0, '丢福者失去当夜信息');
  assert.equal(s.seats[6].info[0].result, true); assert.equal(s.seats[4].info.length, 1);
  assert.equal(s.seats[4].info[0].targets.filter(t => t < 2).length, 1, '账房恰有一只');
  assert.equal(s.turn, 2, '从丢福者开始'); assert.deepEqual(s.order, [2, 3, 4, 5, 6, 0, 1]);
  s = talk(s); assert.equal(s.phase, 'vote');
  s = vote(s, [2, 2, 0, 0, 0, 0, 0]); assert.equal(s.sealed, 0);
  s = night(s, 3, 4); assert.equal(s.nights[1].robbed, -1, '贴中年兽则偷窃失败'); assert.equal(s.nights[1].goer, -1); assert.deepEqual(s.nights[1].out, [5]);
  assert.throws(() => vote(talk(s), [0]), /不能投/);
  s = vote(talk(s), [2, 3, 0, 0, 1, 1, -1]); assert.equal(s.sealed, -1, '并列不贴');
  assert(!G.legalActions(s, 5)[0].targets.includes(4), '门神不能连守一人');
  s = night(s, -1, 6); assert.equal(s.nights[2].robbed, -1, '年兽收手'); assert.equal(s.nights[2].goer, -1);
  s = talk(s); assert.equal(s.phase, 'final');
  [[2, 3], [2, 3], [0, 1], [0, 1], [0, 1], [0, 1], [0, 1]].forEach((t, i) => { s = G.applyAction(s, { type: 'final', seat: i, targets: t }); });
  assert.equal(G.isOver(s).side, 'village');
}
{ const s = night(fixed(), 3, 3); assert.equal(s.nights[0].robbed, -1, '门神挡偷'); assert(s.nights[0].goer >= 0, '被挡也算出门'); }
{ const s = night(fixed(), 4, 3); assert.equal(s.nights[0].robbed, 4); assert.equal(s.seats[4].info.length, 0, '账房第 1 夜被偷也失去线索'); }
{ const s = night(fixed(), 0, 3); assert.equal(s.nights[0].goer, 1, '苦肉计由另一只动手'); }
{ // 红符让村民能力失效，且只管一夜
  let s = vote(talk(night(fixed(), 2, 6)), [3, 3, 3, -1, -1, -1, -1]); assert.equal(s.sealed, 3); assert.equal(G.legalActions(s, 3)[0].ability, 'rest');
  s = night(s, 4, 3); assert.equal(s.seats[3].info.length, 1); assert.equal(s.nights[1].robbed, 4); assert.equal(s.sealed, -1);
}
{ let s = vote(talk(night(fixed(), 2, 6)), [2, 2, 0, 0, -1, -1, -1]); assert.equal(s.sealed, -1, '不足三票不贴'); }
assert.deepEqual(G.rankFinal([3, 3, 3, 0, 0, 0, 0], [0, 2, 1, 0, 0, 0, 0], 0).slice(0, 2), [1, 2], '终审平票先比累计票');
assert.deepEqual(G.rankFinal([3, 3, 3, 0, 0, 0, 0], [1, 1, 1, 0, 0, 0, 0], 2).slice(0, 2), [2, 0], '再比离首位发言者的距离');
{ // 胜负：揭穿一只时看是否丢过福
  const end = lost => { let s = fixed(); for (let r = 1; r <= 3; r++) { s = talk(night(s, lost && r === 1 ? 2 : -1, r % 2 ? 6 : 4)); if (r < 3) s = vote(s, Array(7).fill(-1)); }
    [[2, 3], [2, 3], [0, 3], [0, 2], [0, 3], [0, 3], [0, 3]].forEach((t, i) => { s = G.applyAction(s, { type: 'final', seat: i, targets: t }); }); return G.isOver(s).side; };
  assert.equal(end(false), 'village'); assert.equal(end(true), 'beast');
}
{ // 指定身份
  for (const role of Object.keys(D.roles)) for (let i = 0; i < 7; i++) {
    const s = G.createGame({ seed: role + i, seats, options: { force: { seat: i, role } } });
    assert.equal(s.seats[i].role, role); assert.equal(s.seats.filter(p => p.role === 'beast').length, 2);
    assert.equal(s.seats.filter(p => p.drunk).length, 2); assert(!s.seats.some(p => p.drunk && ['men', 'beast'].includes(p.role)));
    for (const r in D.roles) assert(s.seats.filter(p => p.role === r).length <= D.roles[r].limit);
  }
}
assert(DL.count() >= 250);
for (const k of ['role', 'info', 'suspect', 'trust', 'ask', 'drunk', 'silent']) { assert(DL.lines[k].gen.length >= 6); D.chars.forEach(c => assert(DL.lines[k][c.key].length >= 4)); }
console.log(`规则单元测试通过；语料 ${DL.count()} 条`);

/* ---------- 押注与评语 ---------- */
{
  const b = i => i < 2;
  assert.deepEqual(X.scoreBet([{ seat: 0, round: 1 }, { seat: 1, round: 3 }], b), { hits: 2, points: 8 });
  assert.deepEqual(X.scoreBet([{ seat: 0, round: 2 }, { seat: 5, round: 1 }], b), { hits: 1, points: 2 });
  assert.deepEqual(X.scoreBet([], b), { hits: 0, points: 0 });
}

/* ---------- 推理 ---------- */
{ // 年兽 0、1；门神 5 守住 6 且无人贴符：公开报出后，6 应比先前更像人
  let s = night(fixed(), 6, 6); assert.equal(s.nights[0].robbed, -1);
  const v = G.viewFor(s, 5), own = A.belief(v, 5).sus;
  assert(own[6] < Math.min(...[0, 1, 2, 3, 4].map(i => own[i])), '门神应看出被守的人多半是人');
}
{ // 投过对方的两人不像一伙
  const s = vote(talk(night(fixed(), 2, 6)), [1, -1, -1, -1, -1, -1, -1]), v = G.viewFor(s, 6), r = A.record(v);
  assert(A.belief(v, -1, r, 1).sus[1] < A.belief(v, -1, r, 0).sus[1] + 1e-9);
}

/* ---------- 年景 ---------- */
{ // 同一种子换年景，身份与醉汉不变；random 可复现且每种都会出现
  const mk = year => G.createGame({ seed: 'year', seats, options: { year } }), base = JSON.stringify(mk('plain').seats);
  const plain = JSON.parse(base);
  YEARS.forEach(y => mk(y).seats.forEach((p, i) => { assert.equal(p.role, plain[i].role); assert(p.drunk || !plain[i].drunk, '换年景不应让醉汉变清醒'); if (!D.years[y].drunk) assert.equal(p.drunk, plain[i].drunk); }));
  assert.equal(new Set([...Array(60).keys()].map(i => G.createGame({ seed: 'r' + i, seats, options: { year: 'random' } }).year)).size, YEARS.length);
  assert.throws(() => mk('x'), /年景/);
}
{ // 瑞雪：脚印数 = 动手的年兽 + 守人的门神，平常年不公布
  const y = k => s => { s.year = k; };
  let s = night(fixed(y('snow')), 2, 6); assert.equal(G.viewFor(s, 3).nights[0].steps, 2);
  assert.equal(G.viewFor(night(fixed(y('snow')), -1, 6), 3).nights[0].steps, 1);
  assert.equal(G.viewFor(night(fixed(), 2, 6), 3).nights[0].steps, undefined);
  // 贴中年兽则只剩门神一行；贴错人又挡下偷窃则有两行，被贴的人洗清嫌疑
  s = night(vote(talk(s), [2, 2, 0, 0, 0, 0, 0]), 3, 4); let v = G.viewFor(s, 6); assert.equal(v.nights[1].steps, 1);
  const hot = A.belief(v, -1).sus[0];
  s = night(vote(talk(night(fixed(y('snow')), 2, 6)), [3, 3, 3, -1, -1, 3, -1]), 4, 4); v = G.viewFor(s, 6); assert.equal(v.nights[1].robbed, -1); assert.equal(v.nights[1].steps, 2);
  assert(A.belief(v, -1).sus[3] < 0.1 && hot > 0.5, '脚印应能洗清或坐实被贴的人');
  assert(A.evidence(v, 6, A.record(v)).some(e => e.target === 3 && e.reason === 'stepclear'));
}
{ // 托梦：第二天公布，至少一只，且只在托梦年
  for (let i = 0; i < 40; i++) { let s = fixed(x => { x.year = 'dream'; x.rngState = i; }); s = night(s, 2, 6); assert.equal(G.viewFor(s, 3).dream, null); s = night(vote(talk(s), Array(7).fill(-1)), 3, 4); const t = G.viewFor(s, 3).dream.targets; assert.equal(new Set(t).size, 3); assert(t.some(x => x < 2)); }
}
{ // 大雾：谁投了谁不外泄
  const by = [2, 3, 0, 0, 0, 0, 0], s = vote(talk(night(fixed(x => { x.year = 'fog'; }), 2, 6)), by), v = G.viewFor(s, 4);
  assert.equal(v.votes[0].by, null); assert.equal(v.votes[0].count[0], 5); assert(!v.log.some(e => /→/.test(e.text) || e.data.by), '日志泄露了匿名票');
  assert.deepEqual(G.viewFor(s, 'god').votes[0].by, by);
}

{ // 酒香：三位醉汉；第三夜消息必真，前两夜照样会错
  assert(NS.brain && NS.brain.length === 33, '阅历权重未加载');
  let wrong = 0;
  for (let i = 0; i < 40; i++) {
    let s = G.createGame({ seed: 'wine' + i, seats, options: { year: 'wine' } });
    assert.equal(s.seats.filter(p => p.drunk).length, 3);
    s = fixed(x => { x.year = 'wine'; x.rngState = i; [2, 3, 6].forEach(k => { x.seats[k].drunk = true; }); });
    for (let r = 1; r <= 3; r++) { s = talk(night(s, -1, r % 2 ? 6 : 4)); if (r < 3) s = vote(s, Array(7).fill(-1)); }
    s.nights.forEach(n => n.infos.forEach(x => { if (n.round === 3) assert(x.truth && !x.drunk, '第三夜酒已醒'); else if (!x.truth) wrong++; }));
    assert(Math.abs(A.belief(G.viewFor(s, -1), -1).sus.reduce((a, b) => a + b, 0) - 2) < 1e-6);
  }
  assert(wrong > 20, '前两夜应有醉话');
}

/* ---------- 今日一局、成就、战报 ---------- */
{
  const d = X.dailySeed(new Date(2026, 11, 31)); assert.equal(X.dailyDate(d), '2026-12-31'); assert.equal(X.dailyDate('abc'), '');
  let r = X.dailyMark({ last: '', streak: 0 }, '2026-12-31'); assert.equal(r.streak, 1);
  r = X.dailyMark(r, '2026-12-31'); assert.equal(r.streak, 1); r = X.dailyMark(r, '2027-01-01'); assert.equal(r.streak, 2, '跨年连打');
  assert.equal(X.dailyMark(r, '2027-01-03').streak, 1); assert.deepEqual(X.dailyMark(r, '2026-12-30'), r, '补打旧局不影响连打');
  assert.equal(new Set(X.medals.map(m => m.key)).size, X.medals.length);
}

/* ---------- 年兽不留破绽：会问同伴，也会假装认醉 ---------- */
function tells() {
  let ask = 0, sham = 0;
  for (let i = 0; i < 40; i++) { const s = play('tell-' + i, false).s; s.statements.forEach(st => { if (s.seats[st.seat].role === 'beast') st.claims.forEach(c => { if (c.k === 'ask' && s.seats[c.target].role === 'beast') ask++; if (c.k === 'drunk') sham++; }); }); }
  if (D.difficulties[diff].plan) assert(ask > 0 && sham > 0, `破绽：问同伴 ${ask} 次，认醉 ${sham} 次`);
}

/* ---------- 真人随时入座、乱打、离席 ---------- */
function fuzz(seed) {
  const rng = A.makeRng(seed + 'kk'), pick = l => l[Math.floor(rng() * l.length)];
  let s = G.createGame({ seed, seats, options: { year: yearOf(+seed.split('-')[1]) } }), steps = 0;
  let t = A.createTable(seed, seats, diff);
  const some = (l, n) => { l = l.slice(); const o = []; while (o.length < n) o.push(l.splice(Math.floor(rng() * l.length), 1)[0]); return o; };
  while (!G.isOver(s)) {
    assert(++steps < 400, '真人局步数超限');
    if (rng() < 0.05) [s, t] = [clone(s), A.unpackTable(clone(A.packTable(t)))]; // 随时存档、读档
    let me = s.seats.findIndex(p => p.human);
    if (rng() < 0.12) { me = me < 0 ? Math.floor(rng() * 7) : -1; s = G.setHuman(s, me, me >= 0); }
    const a = A.nextAction(s, t);
    if (a) { s = G.applyAction(s, a); continue; }
    if (rng() < 0.15) { s = G.applyAction(s, A.act(s, t, me)); continue; } // 替我决定
    if (rng() < 0.15) { // 锦囊：给出的主意必须合法，且不改动牌桌
      const before = JSON.stringify([s, A.packTable(t)]), a = A.advise(s, t, me); assert.equal(JSON.stringify([s, A.packTable(t)]), before, '锦囊改动了牌桌'); assert(a.reason);
      if (a.type === 'speak') { const d = DL.compose(G.viewFor(s, me), me, a.claims, { rng, persona: null }); a.say = d.say; a.tpl = d.tpl; }
      s = G.applyAction(s, a); continue;
    }
    const l = G.legalActions(s, me)[0], o = [0, 1, 2, 3, 4, 5, 6].filter(i => i !== me);
    if (l.type === 'speak') {
      const v = G.viewFor(s, me), rec = A.record(v), role = pick(D.villagerRoles.filter(r => D.roles[r].nights[0] <= s.round)), R = D.roles[role], tg = pick(o);
      const info = { k: 'info', role, night: pick(R.nights.filter(n => n <= s.round)), targets: some(o, R.pick) }; if (R.pick === 2) info.result = rng() < 0.5;
      const e = pick(A.evidence(v, me, rec).filter(x => x.target === tg)), q = pick(A.askTopics(v, me, tg, rec));
      const claims = [pick([{ k: 'role', role: pick(Object.keys(D.roles)) }, info, { k: e.k, target: tg, reason: e.reason, refs: e.refs, slots: e.slots }, { k: 'drunk' }])].concat(rng() < 0.5 ? [q] : []);
      const d = DL.compose(v, me, claims, { rng, persona: null });
      assert(!/[{}]|undefined|null|NaN/.test(d.say), '坏句子：' + d.say);
      s = G.applyAction(s, { type: 'speak', seat: me, claims, say: d.say, tpl: d.tpl });
    } else if (l.type === 'vote') s = G.applyAction(s, { type: 'vote', seat: me, target: pick(l.targets) });
    else s = G.applyAction(s, { type: l.type, seat: me, targets: some(l.targets, l.pick) });
  }
  s.log.filter(e => e.kind === 'say').forEach(e => assert(!/[{}]|undefined|null|NaN/.test(e.text), '坏句子：' + e.text));
  X.awards(G.viewFor(s, 'god'));
  for (const me of [-1, 0, 3]) {
    const c = { v: G.viewFor(s, 'god'), me, win: me >= 0 && s.result.winners.includes(me), bets: null, early: false, tips: 0, difficulty: diff, years: 1 }, got = X.earned(c), text = X.report(c, s.seed);
    assert.equal(got.includes('first'), me >= 0); assert(me >= 0 || !got.length); assert(!/undefined|NaN/.test(text)); assert(!D.chars.some(x => text.includes(x.short)), '战报剧透');
  }
  X.timeline(G.viewFor(s, 'god')).forEach(r => assert(Math.abs(r.reduce((a, b) => a + b, 0) - 2) < 1e-6, '风向之和应为 2'));
}
for (let i = 0; i < 150; i++) { try { fuzz('fuzz-' + i); } catch (e) { e.message = `fuzz-${i}：${e.message}`; throw e; } }
console.log('真人随机入座、乱打、离席 150 局通过');

/* ---------- 全 AI 对局 ---------- */
let maxMs = 0;
function play(seed, deep, reload) {
  let s = G.createGame({ seed, seats, options: { year: yearOf(+seed.split('-')[1]) } }), steps = 0;
  let t = A.createTable(seed, seats, diff); const acts = [];
  while (!G.isOver(s)) {
    assert(++steps < 250, '步数超限');
    if (deep) fairness(s, t);
    if (reload && steps % 7 === 0) [s, t] = [clone(s), A.unpackTable(clone(A.packTable(t)))];
    const t0 = process.hrtime.bigint();
    const a = A.nextAction(s, t);
    maxMs = Math.max(maxMs, Number(process.hrtime.bigint() - t0) / 1e6);
    assert(a, '无人可行动');
    if (a.type !== 'interject') assert(G.legalActions(s, a.seat).length);
    const before = deep && JSON.stringify(s), n = G.applyAction(s, a);
    if (deep) assert.equal(JSON.stringify(s), before, '旧状态被修改');
    s = n; acts.push(JSON.stringify(a));
  }
  return { s, acts, steps };
}
/* 改动某座位看不到的隐藏信息，视图与决策都不应变化 */
function fairness(s, t) {
  const seat = G.actors(s).find(i => !s.pending[i]), x = clone(s);
  x.seats.forEach(p => { if (p.role !== 'beast' && p.role !== 'men') p.drunk = !p.drunk; });
  if (s.seats[seat].role !== 'beast') {
    const o = [...Array(7).keys()].filter(i => i !== seat);
    x.seats[o[0]].role = 'men'; x.seats[o[1]].role = 'beast'; x.seats[o[2]].info = [];
    x.nights.forEach(n => { n.note = '改'; n.goer = 3; n.target = 2; n.guard = 1; });
  }
  if (s.year === 'fog') x.votes.forEach(v => v.by.reverse());
  x.rngState = 1; x.seed = 'x';
  const v1 = G.viewFor(s, seat), v2 = G.viewFor(x, seat);
  assert.deepStrictEqual(v2, v1, '视图泄露隐藏信息');
  const run = v => A.decide(v, clone(t.mem[seat]), t.personas[seat], A.makeRng('f'), diff);
  assert.deepStrictEqual(run(v2), run(v1));
  if (!s.seats[seat].human) assert(!/drunk"|"truth|"god":[^f]/.test(JSON.stringify(v1).replace(/"k":"drunk"/g, '')), '视图含有隐藏字段');
}
function checkText(s) {
  const says = s.log.filter(e => e.kind === 'say');
  says.forEach((e, i) => {
    assert(!/[{}]|undefined|null|NaN/.test(e.text), '坏句子：' + e.text);
    if (i) assert.notEqual(e.text, says[i - 1].text, '连续重复');
    assert(e.text.length >= 8, '句子过短：' + e.text);
    e.text.split(/[。！？…]+/).forEach(q => assert(q.length <= 45, '句子过长：' + q));
    const mine = says.filter(x => x.seat === e.seat); const k = mine.indexOf(e);
    if (k) assert.notEqual(e.text, mine[k - 1].text, '同一人连续重复');
  });
  // 指出的矛盾必须有两条对应发言
  s.statements.forEach(st => st.claims.forEach(c => {
    if (!['clash', 'flip', 'crowd'].includes(c.reason)) return;
    assert(c.refs.length >= 2 && c.refs.every(r => r <= st.sid && s.statements[r].claims.some(x => x.k === 'info' || x.k === 'role')), '矛盾缺少出处');
  }));
}
tells();
const st = { year: {}, beast: 0, hit: [0, 0, 0], lost: 0, steps: 0, seal: 0, sealHit: 0 };
for (let i = 0; i < total; i++) {
  const seed = 'sim-' + i, r = play(seed, i < 12);
  checkText(r.s);
  X.awards(G.viewFor(r.s, 'god')).forEach(a => assert(a.seat >= 0 && a.seat < 7 && !/undefined|NaN/.test(a.why), '评语有误'));
  if (i < 20) assert.deepEqual(play(seed, false, true).acts, r.acts, '同种子不可复现，或存档读档后走样');
  const y = st.year[r.s.year] = st.year[r.s.year] || [0, 0]; y[1]++;
  if (r.s.result.side === 'beast') { st.beast++; y[0]++; }
  st.hit[r.s.final.hit]++; st.lost += r.s.lost; st.steps = Math.max(st.steps, r.steps);
  r.s.votes.forEach(v => { if (v.sealed >= 0) { st.seal++; if (r.s.seats[v.sealed].role === 'beast') st.sealHit++; } });
}
const p = x => (x / total * 100).toFixed(1) + '%';
console.log(`${total} 局（${D.difficulties[diff].name}）全部正常终局：年兽胜率 ${p(st.beast)}；揭穿 2/1/0 只 ${st.hit.slice().reverse().map(p).join(' / ')}`);
console.log(`平均丢福 ${(st.lost / total).toFixed(2)}；每局贴符 ${(st.seal / total).toFixed(2)} 次，贴中 ${(st.sealHit / st.seal * 100).toFixed(0)}%；单局最多 ${st.steps} 步；单次决策最长 ${maxMs.toFixed(1)} 毫秒`);
console.log('各年景年兽胜率：' + Object.keys(st.year).map(k => `${D.years[k].name} ${(st.year[k][0] / st.year[k][1] * 100).toFixed(1)}%（${st.year[k][1]} 局）`).join('，'));
module.exports = { play };

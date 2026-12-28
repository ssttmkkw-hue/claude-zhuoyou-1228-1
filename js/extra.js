/* 席间趣味：观战押注的计分、终局评语。纯函数，不碰 DOM，不影响规则。 */
(function (root) {
  const NS = root.NianShou = root.NianShou || {};
  const D = NS.data, N = D.N, ids = [...Array(N).keys()];

  /* 押注：picks 为 [{seat, round}]，越早押中分越高，两只全中翻倍 */
  const betPoint = round => Math.max(1, 4 - round);
  function scoreBet(picks, isBeast) {
    const hits = picks.filter(p => isBeast(p.seat));
    const base = hits.reduce((n, p) => n + betPoint(p.round), 0);
    return { hits: hits.length, points: hits.length === 2 ? base * 2 : base };
  }

  /* 终局评语。v 为终局后的视图；每项都有公开记录可查，返回 [{title, seat, why}] */
  function awards(v) {
    const beast = i => v.seats[i].role === 'beast', out = [];
    const acts = ids.map(() => ({ hit: 0, all: 0, blamed: 0, praised: 0 }));
    v.votes.forEach(x => x.by.forEach((t, i) => { if (t >= 0) { acts[i].all++; if (beast(t)) acts[i].hit++; } }));
    v.final.by.forEach((l, i) => l.forEach(t => { acts[i].all++; if (beast(t)) acts[i].hit++; }));
    const got = i => v.final.prior[i] + v.final.count[i];
    v.statements.forEach(s => s.claims.forEach(c => { if (c.k === 'suspect') acts[c.target].blamed++; if (c.k === 'trust') acts[c.target].praised++; }));
    const top = (list, f, min) => { const l = list.slice().sort((a, b) => f(b) - f(a)); return l.length && f(l[0]) >= min ? l[0] : -1; };
    const add = (title, seat, why) => { if (seat >= 0) out.push({ title, seat, why: why(seat) }); };
    const vill = ids.filter(i => !beast(i)), wolves = ids.filter(beast);
    add('火眼金睛', top(vill, i => acts[i].hit - (acts[i].all - acts[i].hit) * 0.5, 2), i => `写下的 ${acts[i].all} 个名字里，${acts[i].hit} 个真是年兽`);
    add('影帝', top(wolves.filter(i => !v.final.exposed.includes(i)), i => 20 - got(i), 1), i => `披着人皮坐到最后，三次投票共挨 ${got(i)} 票`);
    add('六月飞雪', top(vill, i => got(i), 4), i => `明明是人，却前后挨了 ${got(i)} 票，被点名 ${acts[i].blamed} 次`);
    const wrong = ids.map(i => v.nights.reduce((n, x) => n + x.infos.filter(y => y.seat === i && y.info && !y.truth).length, 0));
    add('醉话连篇', top(vill, i => wrong[i], 1), i => `醉眼昏花，得了 ${wrong[i]} 条错消息还浑然不知`);
    const block = v.nights.filter(n => n.guard >= 0 && n.guard === n.target);
    // 最早把两只年兽都点出来、且没怎么冤枉人的村民
    const named = i => { const hit = new Set(), miss = new Set(); for (const s of v.statements) if (s.seat === i) { for (const c of s.claims) if (c.k === 'suspect') (beast(c.target) ? hit : miss).add(c.target); if (hit.size === 2) return miss.size <= 1 ? { sid: s.sid, round: s.round } : null; } return null; };
    const seer = vill.map(i => ({ i, at: named(i) })).filter(x => x.at).sort((a, b) => a.at.sid - b.at.sid)[0];
    if (seer) add('先见之明', seer.i, () => `${D.dayName[seer.at.round]}就把两只年兽都点了出来`);
    const cut = i => v.statements.filter(s => s.seat === i).reduce((n, s) => n + s.claims.filter(c => c.k === 'suspect' && beast(c.target)).length, 0) + v.votes.filter(x => x.by[i] >= 0 && beast(x.by[i])).length;
    add('大义灭亲', top(wolves, cut, 3), i => `身为年兽，却指认、投票对付同伴共 ${cut(i)} 次`);
    if (block.length) add('铜墙铁壁', block[0].men, () => `替人挡下 ${block.length} 次偷窃`);
    return out;
  }
  /* 风向回放：把终局视图截到每天发言结束时，重算一遍众人眼中的可疑度 */
  function timeline(v) {
    return v.nights.map((_, k) => {
      const r = k + 1, cut = Object.assign({}, v, { me: null, nights: v.nights.slice(0, r), votes: v.votes.filter(x => x.round < r), statements: v.statements.filter(s => s.round <= r), dream: r >= 2 ? v.dream : null });
      return NS.ai.belief(cut, -1, null, 0.6).sus;
    });
  }
  /* ---------- 今日一局：同一天、同一难度，人人拿到同一副牌 ---------- */
  const PRE = '每日-', two = n => String(n).padStart(2, '0');
  const dayOf = d => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const dailySeed = d => PRE + dayOf(d);
  const dailyDate = seed => { const m = /^每日-(\d{4}-\d{2}-\d{2})$/.exec(seed); return m ? m[1] : ''; };
  /* 连打天数：rec 为 {last, streak}，同一天重复打不累加 */
  function dailyMark(rec, date) {
    if (rec.last && date <= rec.last) return rec;
    const [y, m, d] = date.split('-').map(Number), prev = dayOf(new Date(y, m - 1, d - 1));
    return { last: date, streak: rec.last === prev ? rec.streak + 1 : 1 };
  }

  /* ---------- 成就簿 ----------
     c：{ v 终局视图, me 座位或 -1, win, bets 押注结果或 null, early 两注都押在第一天, tips 用掉的锦囊, difficulty, years 打过的年景数 } */
  const mine = c => c.me >= 0 ? c.v.seats[c.me] : null, isB = (c, i) => c.v.seats[i].role === 'beast';
  const medals = [
    ['first', '初来乍到', '入座打完一局', c => c.me >= 0],
    ['village', '守岁人', '以村民身份获胜', c => c.win && !isB(c, c.me)],
    ['beast', '画皮', '以年兽身份获胜', c => c.win && isB(c, c.me)],
    ['clean', '滴水不漏', '身为年兽获胜，且自己没被揭穿', c => c.win && isB(c, c.me) && !c.v.final.exposed.includes(c.me)],
    ['seer', '明察秋毫', '身为村民，终审写下的两个名字都是年兽', c => c.me >= 0 && !isB(c, c.me) && c.v.final.by[c.me].every(i => isB(c, i))],
    ['drunk', '众人皆醒', '身为醉汉仍然获胜', c => c.win && mine(c).drunk],
    ['guard', '铁门闩', '身为门神，挡下至少一次偷窃', c => c.me >= 0 && mine(c).role === 'men' && c.v.nights.some(n => n.guard >= 0 && n.guard === n.target)],
    ['whole', '福气满门', '身为村民获胜，三夜一枚福字都没丢', c => c.win && !isB(c, c.me) && c.v.lost === 0],
    ['alone', '不假外求', '一个锦囊都不用，赢下高手或宗师局', c => c.win && !c.tips && ['hard', 'master'].includes(c.difficulty)],
    ['master', '宗师之上', '在宗师局中获胜', c => c.win && c.difficulty === 'master'],
    ['bet', '神机妙算', '押注两只全中', c => !!c.bets && c.bets.hits === 2],
    ['early', '一眼看穿', '两注都在第一天押下，且全中', c => !!c.bets && c.bets.hits === 2 && c.early],
    ['years', '五味年景', '看完或打完每一种年景', c => c.years >= Object.keys(D.years).length]
  ].map(([key, name, desc, test]) => ({ key, name, desc, test }));
  const earned = c => medals.filter(m => m.test(c)).map(m => m.key);

  /* 战报：可以发给别人的几行字，不透露谁是年兽 */
  function report(c, seed) {
    const v = c.v, day = dailyDate(seed), top = timeline(v).map(s => ids.slice().sort((a, b) => s[b] - s[a]).slice(0, 2).filter(i => isB(c, i)).length);
    return [`年兽在席 · ${day ? '今日一局 ' + day : '种子 ' + seed}`, `${D.years[v.year].name} · ${D.difficulties[c.difficulty].name} AI`,
      `${v.result.side === 'village' ? '村民胜' : '年兽胜'}：揭穿 ${v.final.hit} 只，丢福 ${v.lost} 枚`,
      c.me >= 0 ? `我${c.win ? '赢了' : '输了'}，用了 ${c.tips} 个锦囊` : c.bets ? `我押中 ${c.bets.hits} 只，得 ${c.bets.points} 分` : '我在一旁观战',
      `众人最疑的两人里真有几只年兽：${top.map((n, i) => D.dayName[i + 1] + ' ' + '●'.repeat(n) + '○'.repeat(2 - n)).join('，')}`].join('\n');
  }
  NS.extra = { betPoint, scoreBet, awards, timeline, dailySeed, dailyDate, dailyMark, medals, earned, report };
})(typeof window !== 'undefined' ? window : globalThis);

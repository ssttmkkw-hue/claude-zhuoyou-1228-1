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
    add('影帝', top(wolves.filter(i => !v.final.exposed.includes(i)), i => 20 - got(i), 1), i => `披着人皮坐到最后，三次投票共挨  ${got(i)} 票`);
    add('六月飞雪', top(vill, i => got(i), 4), i => `明明是人，却前后挨了 ${got(i)} 票，被点名 ${acts[i].blamed} 次`);
    const wrong = ids.map(i => v.nights.reduce((n, x) => n + x.infos.filter(y => y.seat === i && y.info && !y.truth).length, 0));
    add('醉话连篇', top(vill, i => wrong[i], 1), i => `醉眼昏花，得了 ${wrong[i]} 条错消息还浑然不知`);
    const block = v.nights.filter(n => n.guard >= 0 && n.guard === n.target);
    if (block.length) add('铜墙铁壁', block[0].men, () => `替人挡下 ${block.length} 次偷窃`);
    return out;
  }
  NS.extra = { betPoint, scoreBet, awards };
})(typeof window !== 'undefined' ? window : globalThis);

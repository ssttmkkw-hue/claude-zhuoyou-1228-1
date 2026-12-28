/* AI：可能世界推理、决策、人格。只接收 viewFor 的结果，不碰 DOM，不看完整状态。 */
(function (root) {
  const NS = root.NianShou = root.NianShou || {};
  const D = NS.data, G = NS.game, DL = NS.dialogue, N = D.N;
  const ids = [...Array(N).keys()];
  const EPS = 0.02, NIL = 1e-4; // 不太可能 / 按规则绝无可能

  function makeRng(seed) {
    let a = G.hashSeed(seed);
    const next = () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), a | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    next.save = () => a; next.load = x => { a = x; return next; }; // 供存档续局
    return next;
  }
  /* 大雾年不公布谁投了谁；终局视图里虽能看到，推算时也不用，免得风向前后不一 */
  const ballots = view => view.year === 'fog' ? [] : view.votes;

  /* 醉汉的编号记在 d1、d2，酒香年多一位 d3（其余年景为 -1） */
  const tipsy = (w, i) => i === w.d1 || i === w.d2 || i === w.d3;
  /* 酒香年：第三夜醉汉已醒，当夜的消息不再出错 */
  const sobered = (view, round) => view.year === 'wine' && round === D.ROUNDS;

  /* ---------- 公开记录整理 ---------- */
  const keyOf = c => [c.role, c.night, c.targets.join(), c.result].join('|');

  function record(view) {
    const rec = ids.map(() => ({ claims: [], reports: [], role: null, drunk: false, flips: [], bad: [], spoke: 0 }));
    for (const st of view.statements) {
      const r = rec[st.seat]; r.spoke++;
      for (const c of st.claims) {
        if (c.k === 'drunk') r.drunk = true;
        if (c.k !== 'role' && c.k !== 'info') continue;
        const item = { c, sid: st.sid, seat: st.seat };
        if (r.role && r.role !== c.role) r.flips.push([r.claims.filter(x => x.c.role === r.role).pop(), item]);
        r.role = c.role;
        r.claims.push(item);
        if (c.k === 'info') {
          if (r.reports.some(x => keyOf(x.c) === keyOf(c))) continue;
          const old = r.reports.find(x => x.c.role === c.role && x.c.night === c.night);
          if (old) { r.flips.push([old, item]); r.reports.splice(r.reports.indexOf(old), 1); }
          r.reports.push(item);
          const n = view.nights[c.night - 1];
          if (n && (n.sealed === st.seat || (n.robbed === st.seat && c.role !== 'men'))) r.bad.push({ item, why: n.sealed === st.seat ? 'sealed' : 'robbed' });
          else if (n && c.role === 'men' && n.robbed === c.targets[0]) r.bad.push({ item, why: 'guard' });
        }
      }
    }
    return rec;
  }

  /* ---------- 可能世界（年兽、醉汉的全部组合） ---------- */
  /* 更夫听门：两人中有人出门的概率。偷窃只由一只年兽动手，门神清醒且没被贴符就一定出门 */
  function pOut(w, c, view, rec, seat) {
    const n = view.nights[c.night - 1], sealed = n ? n.sealed : view.sealed;
    const isB = t => t === w.a || t === w.b;
    const steps = n && n.steps != null ? n.steps : -1; // 瑞雪年的脚印
    const go = isB(sealed) ? 0 : !n ? 0.85 : n.robbed >= 0 ? 1 : steps >= 0 ? +(steps === 2) : 0.65;
    const menOut = steps < 0 ? -1 : steps - (n.robbed >= 0 || steps === 2 ? 1 : 0);
    const nb = c.targets.filter(isB).length;
    let no = nb === 2 ? 1 - go : nb ? 1 - go / 2 : 1;
    const men = ids.filter(i => rec[i].role === 'men' && !isB(i)), blank = ids.filter(i => !rec[i].role && !isB(i) && i !== seat);
    if (menOut) for (const t of c.targets) if (!isB(t) && t !== sealed) {
      if (men.includes(t)) no *= 0.1;
      else if (!men.length && blank.includes(t)) no *= 1 - 0.7 / Math.max(2, blank.length);
    }
    return 1 - no;
  }

  function likeReport(w, rep, view, rec, read) {
    const c = rep.c, a = w.a, b = w.b, me = rep.seat, liar = me === a || me === b;
    // 年兽编消息时偏爱替同伴洗白，按统计得来的比例折算
    const lie = () => { const l = D.tuning.lie[c.role + (c.result == null ? '' : +c.result)]; return l && read ? Math.pow(l[c.targets.includes(me === a ? b : a) ? 0 : 1], read) : 1; };
    if (c.role === 'men') return liar ? lie() : 1; // 守护报告在 worlds 里结合丢福情况计算
    if (c.role === 'beast') return 1;
    const base = c.role === 'zhang' ? 0.45 : 0.5;
    if (liar) return base * lie();
    if (tipsy(w, me) && !sobered(view, c.night)) return base;
    const isB = t => t === a || t === b;
    let p;
    if (c.role === 'zao') p = c.targets.some(isB) === c.result ? 1 : EPS;
    else if (c.role === 'zhang') p = c.targets.filter(isB).length === 1 ? 1 : EPS;
    else { const q = pOut(w, c, view, rec, me); p = Math.max(EPS, c.result ? q : 1 - q); }
    return rec[me].drunk && !sobered(view, c.night) ? (p + base) / 2 : p; // 已认醉者的消息打折
  }

  /* 公开举动里的亲疏：若 i、j 同为年兽，i 对 j 的这些举动有多合理。年兽很少投、很少指认同伴 */
  function bonds(view, read) {
    const m = ids.map(() => Array(N).fill(1));
    if (!read) return m;
    const T = D.tuning.bond, pow = x => Math.pow(x, read);
    for (const v of ballots(view)) v.by.forEach((t, i) => { if (t >= 0) ids.forEach(j => { if (j !== i) m[i][j] *= pow(j === t ? T.vote : T.noVote); }); });
    const seen = new Set();
    for (const st of view.statements) for (const c of st.claims) {
      if (c.k !== 'suspect' && c.k !== 'trust') continue;
      const key = st.seat + c.k + c.target;
      if (seen.has(key)) continue;
      seen.add(key); m[st.seat][c.target] *= pow(c.k === 'suspect' ? T.suspect : T.trust);
    }
    return m;
  }

  /* 门神当夜出过门的可能：看自称门神的村民是否被贴符 */
  function pMen(rec, n, isB) {
    const c = ids.filter(i => rec[i].role === 'men'), real = c.filter(i => !isB(i));
    if (real.length) return real.includes(n.sealed) ? 0.03 : 0.97;
    return c.length ? 0.4 : 0.65;
  }

  /* ---------- 阅历：从大量自我对局里学来的察言观色 ----------
     每人若干项公开举止、每两人若干项往来，乘上权重后修正「这两人是一伙」的可能。权重由 tools/train.js 训练，见 js/brain.js */
  const base27 = 2 / N, uniq = l => l.filter((x, i) => l.indexOf(x) === i);
  function traits(view, rec, sus) {
    const heat = t => sus[t] - base27, said = ids.map(() => ({ suspect: [], trust: [], ask: [], gut: 0, mine: 0, first: -1 })), pair = ids.map(() => ids.map(() => Array(8).fill(0)));
    const turns = Array(N).fill(0), got = ids.map(() => ({ suspect: new Set(), trust: new Set() }));
    for (const st of view.statements) {
      const o = said[st.seat], k = turns[st.seat]++;
      for (const c of st.claims) {
        if (o.first < 0 && (c.k === 'role' || c.k === 'info')) o.first = k;
        if (!o[c.k]) continue;
        o[c.k].push(c.target);
        if (/^gut/.test(c.reason)) o.gut++; else if (/^mine/.test(c.reason)) o.mine++;
        if (got[c.target][c.k]) got[c.target][c.k].add(st.seat);
      }
    }
    const seat = ids.map(i => {
      const r = rec[i], o = said[i], n = Math.max(1, turns[i]), S = uniq(o.suspect), T = uniq(o.trust), sum = l => l.reduce((x, t) => x + heat(t), 0);
      S.forEach(t => { pair[i][t][1] = 1; }); T.forEach(t => { pair[i][t][2] = 1; }); o.ask.forEach(t => { pair[i][t][3] = 1; });
      let hot = 0, none = 0, agree = 0, stray = 0;
      for (const v of ballots(view)) {
        const t = v.by[i];
        if (t === undefined) continue; // 推演中还没投的票
        if (t < 0) { none++; continue; }
        hot += heat(t); agree += (v.count[t] - 1) / 6; pair[i][t][0]++;
        if (!S.includes(t)) stray++;
        v.by.forEach((x, j) => { if (j > i && x === t) pair[i][j][7]++; });
      }
      let yes = 0, no = 0;
      for (const { c } of r.reports) {
        const k = c.role === 'men' ? 6 : c.result === false ? 5 : 4;
        if (k === 4) yes++; else if (k === 5) no++;
        c.targets.forEach(t => { pair[i][t][k]++; });
      }
      return [+(r.role === 'zao'), +(r.role === 'geng'), +(r.role === 'zhang'), +(r.role === 'men'), +(!r.role && turns[i] > 0), +r.drunk,
        S.length / n, T.length / n, o.ask.length / n, sum(S), sum(T), hot, none, agree, stray,
        view.nights.filter(x => x.robbed === i).length, view.nights.filter(x => x.sealed === i).length,
        got[i].suspect.size / 6, got[i].trust.size / 6, yes, no, Math.max(0, o.first), r.flips.length, o.gut / n, o.mine / n];
    });
    return { seat, pair };
  }
  /* 两人组合的特征：各人之和、往来之和 */
  function pairTraits(x, a, b) { return x.seat[a].map((v, k) => v + x.seat[b][k]).concat(x.pair[a][b].map((v, k) => v + x.pair[b][a][k])); }
  function insight(view, rec, read, lore) {
    const W = NS.brain; if (!W) return null;
    const x = traits(view, rec, summarize(worlds(view, rec, -1, read)).sus), m = ids.map(() => Array(N).fill(1));
    for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) m[a][b] = Math.exp(lore * Math.max(-4, Math.min(4, pairTraits(x, a, b).reduce((n, v, k) => n + v * W[k], 0))));
    return m;
  }

  /* who：以谁的眼光看；-1 为「众人眼中」。知道自己身份的村民会排除自己。 */
  function worlds(view, rec, who, read, lore) {
    const self = who >= 0 && view.me && view.me.role !== 'beast' ? who : -1;
    const wise = lore ? insight(view, rec, read, lore) : null;
    if (self >= 0) rec = rec.map((r, i) => i === self ? Object.assign({}, r, { role: view.me.role }) : r);
    const reports = [], bond = bonds(view, read || 0);
    rec.forEach((r, i) => { if (i !== self) reports.push(...r.reports); });
    if (self >= 0) view.me.info.forEach(c => reports.push({ c, seat: self }));
    const guards = reports.filter(r => r.c.role === 'men');
    const out = [];
    for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) {
      if (a === self || b === self) continue;
      const vill = ids.filter(i => i !== a && i !== b);
      let w = bond[a][b] * bond[b][a] * (wise ? wise[a][b] : 1);
      const cnt = {};
      vill.forEach(i => { const r = rec[i].role; if (r) cnt[r] = (cnt[r] || 0) + 1; });
      for (const r in cnt) if (r === 'beast' || cnt[r] > D.roles[r].limit) w *= EPS;
      for (const i of vill) if (i !== self) {
        for (let k = 0; k < rec[i].flips.length; k++) w *= 0.15;
        for (let k = 0; k < rec[i].bad.length; k++) w *= 0.15;
      }
      const isB = t => t === a || t === b;
      for (const n of view.nights) {
        const shut = n.sealed >= 0 && isB(n.sealed), pm = n.steps == null ? 1 : pMen(rec, n, isB);
        if (n.robbed >= 0) {
          if (shut) w *= NIL;
          if (isB(n.robbed)) w *= 0.15;
          if (n.steps != null) w *= Math.max(EPS, n.steps === 2 ? pm : 1 - pm);
        } else if (shut) { if (n.steps != null) w *= Math.max(NIL, [1 - pm, pm, 0][n.steps]); }
        else {
          // 没镇住年兽却平安：要么门神恰好守中（被守的人因此像人），要么年兽收手；两样都不常见
          const Q = D.tuning.quiet, g = guards.find(x => x.c.night === n.round && !isB(x.seat));
          const block = g && isB(g.c.targets[0]) ? Q.blockBeast : Q.block, hold = n.sealed >= 0 ? Q.hold : 0.01;
          w *= n.steps == null ? hold + block : Math.max(NIL, [hold * (1 - pm), hold * pm, block * pm][n.steps]);
        }
      }
      if (view.dream) w *= [NIL, 1, 2][view.dream.targets.filter(isB).length]; // 三人里有两只时，被念到的机会翻倍
      let can = vill.filter(i => rec[i].role !== 'men');
      const three = D.years[view.year].drunk === 3;
      if (can.length < 2 + three) can = vill;
      const n = can.length, combos = three ? n * (n - 1) * (n - 2) / 6 : n * (n - 1) / 2;
      // 消息的可信度只取决于年兽是谁、报的人醉没醉，先算好再套进各种醉汉组合
      const like = reports.map(rep => ({
        seat: rep.seat, sober: likeReport({ a, b, d1: -1, d2: -1 }, rep, view, rec, read), drunk: likeReport({ a, b, d1: rep.seat, d2: -1 }, rep, view, rec, read)
      }));
      for (let x = 0; x < can.length; x++) for (let y = x + 1; y < can.length; y++) {
        for (let z = three ? y + 1 : -1; z < (three ? can.length : 0); z++) {
          const o = { a, b, d1: can[x], d2: can[y], d3: z < 0 ? -1 : can[z], w: w / combos };
          for (const l of like) o.w *= tipsy(o, l.seat) ? l.drunk : l.sober;
          out.push(o);
        }
      }
    }
    return out;
  }

  /* 消息的可信度只看年兽是谁、报信人醉没醉，先把世界按此归拢，免得逐个重算 */
  function grouped(ws, seat) {
    const m = {};
    for (const o of ws) { const d = +tipsy(o, seat), k = (o.a * N + o.b) * 2 + d; (m[k] = m[k] || { a: o.a, b: o.b, d1: d ? seat : -1, d2: -1, w: 0 }).w += o.w; }
    return Object.values(m);
  }

  /* 两人同为年兽的概率表 */
  function pairsOf(ws) {
    const m = ids.map(() => Array(N).fill(0));
    let sum = 0;
    for (const o of ws) { m[o.a][o.b] += o.w; m[o.b][o.a] += o.w; sum += o.w; }
    return sum > 0 ? m.map(r => r.map(x => x / sum)) : m.map(r => r.map(() => 1 / 21));
  }
  /* 查这两人预计能消除多少疑云（对年兽组合的互信息） */
  function infoGain(view, rec, ws, c, seat) {
    const yes = {}, all = {}; let sum = 0, py = 0;
    for (const o of grouped(ws, seat)) {
      const l = likeReport(o, { c: Object.assign({ result: true }, c), seat }, view, rec), k = o.a * N + o.b;
      all[k] = (all[k] || 0) + o.w; yes[k] = (yes[k] || 0) + o.w * l; sum += o.w; py += o.w * l;
    }
    if (!(sum > 0)) return 0;
    const H = x => x > 0 && x < 1 ? -x * Math.log(x) - (1 - x) * Math.log(1 - x) : 0;
    let cond = 0;
    for (const k in all) if (all[k] > 0) cond += all[k] / sum * H(yes[k] / all[k]);
    return H(py / sum) - cond;
  }

  function summarize(ws) {
    const sus = Array(N).fill(0), drunk = Array(N).fill(0);
    let sum = 0;
    for (const o of ws) { sum += o.w; sus[o.a] += o.w; sus[o.b] += o.w; for (const d of [o.d1, o.d2, o.d3]) if (d >= 0) drunk[d] += o.w; }
    if (!(sum > 0)) return { sus: Array(N).fill(2 / N), drunk };
    return { sus: sus.map(x => x / sum), drunk: drunk.map(x => x / sum) };
  }
  const belief = (view, who, rec, read, lore) => summarize(worlds(view, rec || record(view), who, read, lore));

  /* ---------- 抽样 ---------- */
  function std(a) { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / a.length); }
  function softmax(cands, score, temp, rng) {
    const u = cands.map(score), sd = std(u) || 1, top = Math.max(...u);
    const p = u.map(x => Math.exp((x - top) / sd / temp));
    let r = rng() * p.reduce((x, y) => x + y, 0);
    for (let i = 0; i < p.length; i++) { r -= p[i]; if (r <= 0) return cands[i]; }
    return cands[cands.length - 1];
  }

  /* ---------- 证据：每条都能在公开记录中找到出处 ---------- */
  function incompatible(x, y) {
    const c = x.c, d = y.c;
    if (x.seat === y.seat) return false;
    const pairOk = (a, b, q) => {
      const h = q.targets.filter(t => t === a || t === b).length;
      return q.role === 'zao' ? (h > 0) === q.result : q.role === 'zhang' ? h === 1 : true;
    };
    if (['zao', 'zhang'].includes(c.role) && ['zao', 'zhang'].includes(d.role)) {
      for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) {
        if ([a, b].includes(x.seat) || [a, b].includes(y.seat)) continue;
        if (pairOk(a, b, c) && pairOk(a, b, d)) return false;
      }
      return true;
    }
    if (c.night !== d.night) return false;
    if (c.role === 'geng' && d.role === 'geng') return c.targets.join() === d.targets.join() && c.result !== d.result;
    return (c.role === 'geng' && d.role === 'men' && !c.result && c.targets.includes(y.seat)) ||
      (d.role === 'geng' && c.role === 'men' && !d.result && d.targets.includes(x.seat));
  }

  function evidence(view, seat, rec) {
    const sh = i => DL.short(view, i), night = n => D.nightName[n], out = [];
    const add = (k, target, reason, weight, refs, slots) => { if (target !== seat) out.push({ k, target, reason, weight, refs: refs || [], slots: slots || {} }); };
    const all = rec.flatMap(r => r.reports);
    rec.forEach((r, t) => {
      for (const [x, y] of r.flips.slice(-1)) {
        const c1 = x.c, c2 = y.c, same = c1.role === c2.role;
        const f = c => same ? DL.brief(view, c) : '自己是' + D.roles[c.role].name;
        if (f(c1) !== f(c2)) add('suspect', t, 'flip', 1, [x.sid, y.sid], { 结论一: f(c1), 结论二: f(c2) });
      }
      for (const b of r.bad.slice(-1)) {
        if (b.why === 'guard') add('suspect', t, 'noability', 1, [b.item.sid], { variant: 'noguard', 夜: night(b.item.c.night), 甲: sh(b.item.c.targets[0]) });
        else add('suspect', t, 'noability', 1, [b.item.sid], { 夜: night(b.item.c.night), 缘故: b.why === 'sealed' ? '门上贴着红符' : '自己丢了福字' });
      }
      if (r.role && D.roles[r.role].limit < rec.filter(x => x.role === r.role).length && r.role !== 'beast') {
        const g = rec.map((x, i) => ({ x, i })).filter(o => o.x.role === r.role);
        add('suspect', t, 'crowd', 0.8, g.map(o => o.x.claims.filter(q => q.c.role === r.role).pop().sid), { 身份: D.roles[r.role].name, 数字: '零一两三四五六七'[g.length], 名额: '零一两'[D.roles[r.role].limit] });
      }
      if (!r.role && r.spoke >= 1) add('suspect', t, 'norole', 0.35);
    });
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (incompatible(all[i], all[j])) {
      const slots = { 甲: sh(all[i].seat), 乙: sh(all[j].seat), 结论一: DL.brief(view, all[i].c), 结论二: DL.brief(view, all[j].c) };
      if (all[i].seat === seat || all[j].seat === seat) { // 自己是当事人时，把「我」放进句子
        if (all[i].seat === seat) slots.甲 = '我'; else slots.乙 = '我';
      }
      add('suspect', all[i].seat, 'clash', 0.7, [all[i].sid, all[j].sid], slots);
      add('suspect', all[j].seat, 'clash', 0.7, [all[i].sid, all[j].sid], slots);
    }
    for (const rep of all) {
      const c = rep.c, mine = rep.seat === seat;
      if (c.role === 'men' || (mine && rec[seat].drunk && !sobered(view, c.night))) continue; // 认醉后不再拿自己的消息说事
      for (const t of c.targets) {
        if (t === rep.seat) continue;
        if (c.role === 'zhang' || c.result) { if (!(c.role === 'geng' && rec[t].role === 'men')) add('suspect', t, mine ? 'mine' : 'report', mine ? 0.6 : 0.5, [rep.sid], { 甲: sh(rep.seat) }); }
        else add('trust', t, mine ? 'mineNo' : 'reportNo', mine ? 0.6 : 0.5, [rep.sid], { 甲: sh(rep.seat) });
      }
    }
    for (const n of view.nights) {
      if (n.sealed >= 0) { if (n.robbed >= 0) add('trust', n.sealed, 'sealrob', 1); else if (n.steps === 2) add('trust', n.sealed, 'stepclear', 1); else add('suspect', n.sealed, 'peace', n.steps == null ? 0.6 : 0.8); }
      // 雪地上没有门神的脚印，自称门神又没被贴符的人就在说谎
      if (n.steps != null && n.steps < (n.robbed >= 0 ? 2 : 1)) rec.forEach((r, t) => { if (r.role === 'men' && n.sealed !== t) add('suspect', t, 'nosteps', 1, [], { 夜: night(n.round), 脚印: n.steps ? '只有年兽那一行脚印' : '一行脚印也没有' }); });
      if (n.robbed >= 0) add('trust', n.robbed, 'robbed', 0.6);
      else for (const g of all) if (g.c.role === 'men' && g.c.night === n.round && !(n.sealed >= 0)) add('trust', g.c.targets[0], 'guarded', 0.65, [g.sid], { 甲: g.seat === seat ? '我' : sh(g.seat), 夜: night(n.round) });
      // 贴着符仍丢福，说明贴错了人；投过这一票的都有嫌疑
      const v = n.sealed >= 0 && n.robbed >= 0 && ballots(view).find(x => x.round === n.round - 1);
      if (v) v.by.forEach((t, i) => { if (t === n.sealed) add('suspect', i, 'misvote', 0.4, [], { 天: D.dayName[v.round], 甲: t === seat ? '我' : sh(t) }); });
    }
    if (view.dream) view.dream.targets.forEach(t => add('suspect', t, 'dream', 0.55));
    ids.forEach(t => { add('suspect', t, 'gut', 0.05); add('trust', t, 'gutTrust', 0.05); });
    return out;
  }

  /* 可以向某人提的问题，均有事实依据 */
  function askTopics(view, seat, target, rec) {
    const r = rec[target], out = [{ topic: 'plain', w: 0.1 }];
    if (!r.role) out.push({ topic: 'role', w: 0.7 });
    if (r.flips.length) out.push({ topic: 'flip', w: 1 });
    if (r.role && r.role !== 'beast' && r.role !== 'men' && r.spoke) {
      const R = D.roles[r.role];
      const heardUpTo = Math.max(...view.statements.filter(x => x.seat === target).map(x => x.round)); // 给过机会说，才算没说
      const n = view.nights.find(x => x.round <= heardUpTo && R.nights.includes(x.round) && x.sealed !== target && x.robbed !== target && !r.reports.some(q => q.c.night === x.round));
      if (n) out.push({ topic: 'info', w: 0.6, slots: { 夜: D.nightName[n.round] } });
    }
    const v = ballots(view).slice(-1)[0];
    if (v && v.by[target] >= 0) out.push({ topic: 'vote', w: v.by[target] === seat ? 0.8 : 0.35, slots: { 天: D.dayName[v.round], 甲: v.by[target] === seat ? '我' : DL.short(view, v.by[target]) } });
    return out.map(o => Object.assign({ k: 'ask', target }, o));
  }

  /* ---------- 记忆 ---------- */
  function newMemory(seat, persona, rng, difficulty) {
    const k = (D.difficulties[difficulty] || D.difficulties.normal).bias;
    return { seat, bias: ids.map(() => (rng() * 2 - 1) * D.tuning.bias * persona.bias * k), cover: null, fake: {}, mood: '平静', calm: 0, moodRound: '' };
  }

  function accusers(view, seat, sinceRound) {
    const s = new Set();
    view.statements.filter(x => x.round >= sinceRound).forEach(x => x.claims.forEach(c => { if (c.k === 'suspect' && c.target === seat) s.add(x.seat); }));
    return [...s];
  }

  function updateMood(view, m, pub) {
    const tag = view.round + '-' + view.circle;
    if (m.moodRound === tag) return;
    m.moodRound = tag;
    const seat = m.seat, mine = view.statements.filter(s => s.seat === seat).pop();
    const since = view.statements.filter(s => !mine || s.sid > mine.sid);
    const has = k => since.some(s => s.claims.some(c => c.k === k && c.target === seat));
    const last = view.nights[view.nights.length - 1];
    const hurt = has('suspect') || (last && last.robbed === seat && view.circle === 1);
    if (hurt) { m.mood = '恼火'; m.calm = 0; m.accused = has('suspect'); return; }
    m.accused = false;
    if (m.mood === '恼火') { if (++m.calm >= 2) m.mood = '平静'; return; }
    if (has('trust')) m.mood = '得意';
    else if (pub.sus[seat] > 0.5) m.mood = '焦虑';
    else m.mood = '平静';
  }

  /* ---------- 决策 ---------- */
  function think(view, memory, persona, iq) {
    const rec = record(view), seat = view.me.seat, beast = view.me.role === 'beast';
    const wise = belief(view, -1, rec, iq.read, iq.lore), plain = beast && iq.lore ? belief(view, -1, rec, iq.read) : null;
    // 擂台实测：年兽编消息、挑替罪羊时按朴素的眼光来更不露馅，阅历只用在开口前的推演
    const pub = plain || wise, ws = beast ? null : worlds(view, rec, seat, iq.read, iq.lore), own = beast ? pub : summarize(ws);
    updateMood(view, memory, pub);
    const angry = memory.mood === '恼火' ? accusers(view, seat, view.round - 1) : [];
    const feel = ids.map(i => i === seat ? -1 : (own.sus[i] + memory.bias[i]) * (angry.includes(i) ? 1.1 : 1));
    return { view, rec, seat, beast, pub, wise, plain, crowd: wise.sus.indexOf(Math.max(...wise.sus)), own, ws, iq, feel, mate: view.me.mate, persona, memory };
  }
  /* 投票只在最可疑的几人里斟酌，不会把票投给明显干净的人 */
  const shortlist = (list, score, k) => list.slice().sort((a, b) => score(b) - score(a)).slice(0, k);
  const memo = f => { const m = {}; return k => k in m ? m[k] : (m[k] = f(k)); };
  const pct = x => Math.round(Math.max(0, Math.min(1, x)) * 100) + '%';

  function pickCover(view, T, rng) {
    if (D.villagerRoles.includes(T.rec[T.seat].role)) return T.rec[T.seat].role;
    const prop = view.me.proposal;
    const w = D.villagerRoles.map(r => {
      const n = T.rec.filter(x => x.role === r).length;
      let k = r === 'men' ? (n ? 0.2 : 1) : (n >= 2 ? 0.5 : 1);
      if (prop && prop.cover === r) k *= 0.3;
      return k;
    });
    let r = rng() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) return D.villagerRoles[i]; }
    return 'geng';
  }

  /* 编造与冒充身份相符、且使两只年兽最不可疑的消息 */
  function fabricate(view, T, role, night, temp, rng) {
    const seat = T.seat, mate = T.mate, n = view.nights[night - 1], ot = ids.filter(i => i !== seat), R = D.roles[role];
    if (!n || n.sealed === seat || (n.robbed === seat && role !== 'men') || !R.nights.includes(night)) return null;
    if (role === 'men') {
      const prev = T.rec[seat].reports.find(x => x.c.role === 'men' && x.c.night === night - 1);
      const c = ot.filter(t => t !== n.robbed && !(prev && prev.c.targets[0] === t));
      return { k: 'info', role, night, targets: [softmax(c, t => -T.pub.sus[t], temp, rng)] };
    }
    const cands = [];
    for (let i = 0; i < ot.length; i++) for (let j = i + 1; j < ot.length; j++) {
      if (R.pick === 2) for (const result of [true, false]) cands.push({ k: 'info', role, night, targets: [ot[i], ot[j]], result });
      else for (let k = j + 1; k < ot.length; k++) cands.push({ k: 'info', role, night, targets: [ot[i], ot[j], ot[k]] });
    }
    const bus = rng() < D.tuning.bus;
    let list = bus ? cands.filter(c => c.targets.includes(mate) && c.result !== false) : cands;
    // 编出的消息不与自己人的公开说法直接打架
    const mateReps = T.rec[mate].reports;
    const calm = list.filter(c => !mateReps.some(x => incompatible({ c, seat }, x)));
    if (calm.length) list = calm;
    const rec2 = T.rec.map(r => Object.assign({}, r)); rec2[seat].role = role;
    const ws = grouped(worlds(view, rec2, -1, T.iq.read), seat);
    return softmax(list, c => {
      let sum = 0, bad = 0;
      for (const o of ws) { const w = o.w * likeReport(o, { c, seat }, view, rec2, T.iq.read); sum += w; bad += w * ([o.a, o.b].includes(seat) + [o.a, o.b].includes(mate)); }
      return sum > 0 ? -bad / sum / 2 : 0;
    }, temp, rng);
  }

  /* 站在知情的年兽一边，推算每人清醒的可能 */
  function soberness(view, T) {
    const s = summarize(worlds(view, T.rec, -1, 0).filter(o => [o.a, o.b].includes(T.seat) && [o.a, o.b].includes(T.mate)));
    return s.drunk.map(x => 1 - x);
  }
  /* 年兽的预演：若我对 t 做出这个举动，众人眼中我和同伴的可疑度合计变多少（负数为有利） */
  function exposure(T, kind) {
    const P = T.pairs = T.pairs || pairsOf(worlds(T.view, T.rec, -1, T.iq.read)), B = D.tuning.bond, { seat, mate } = T;
    const before = T.pub.sus[seat] + T.pub.sus[mate];
    return t => {
      let sum = 0, bad = 0;
      for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) {
        const o = a === seat ? b : b === seat ? a : -1;
        const f = o < 0 ? 1 : Math.pow(kind === 'vote' ? (o === t ? B.vote : B.noVote) : (o === t ? B[kind] : 1), T.iq.read);
        const w = P[a][b] * f; sum += w;
        bad += w * ([a, b].includes(seat) + [a, b].includes(mate));
      }
      return sum > 0 ? bad / sum - before : 0;
    };
  }
  /* 宗师年兽的推演：把这句话（或这一票）当真说出去，整套重算一遍众人的看法，看自己和同伴合计多了几分嫌疑 */
  function foresee(T, extra) {
    const { view, seat, mate, iq } = T, v = Object.assign({}, view, extra.claims
      ? { statements: view.statements.concat({ sid: view.statements.length, seat, round: view.round, circle: view.circle, claims: extra.claims }) }
      : { votes: view.votes.concat({ round: view.round, by: ids.map(i => i === seat ? extra.vote : undefined), count: ids.map(i => +(i === extra.vote) + (i === T.crowd ? 4 : 0)), sealed: -1 }) }); // 预计多数人会投众矢之的，独自投偏最显眼
    const rec = record(v), dif = (s, o) => s[seat] + s[mate] - o[seat] - o[mate];
    // 席上未必人人有阅历：老练的和朴素的眼光各算一遍，两头都要瞒得过
    return T.plain ? (dif(belief(v, -1, rec, iq.read, iq.lore).sus, T.wise.sus) + dif(belief(v, -1, rec, iq.read).sus, T.plain.sus)) / 2 : dif(belief(v, -1, rec, iq.read, iq.lore).sus, T.pub.sus);
  }
  const duos = list => list.flatMap((a, i) => list.slice(i + 1).map(b => [a, b]));

  function decideNight(view, T, spec, temp, rng) {
    const m = T.memory, sh = i => DL.short(view, i), seat = T.seat;
    if (spec.ability === 'rest') return { targets: [], reason: '今夜无事可做' };
    if (spec.ability === 'steal') {
      if (!m.cover || T.rec[seat].role) m.cover = pickCover(view, T, rng);
      const cover = m.cover, p = view.me.proposal;
      if (p && (p.target < 0 || spec.targets.includes(p.target)) && rng() < 0.9)
        return { targets: p.target < 0 ? [] : [p.target], cover, reason: '听同伴的，口径也对好了' };
      if (view.sealed === T.mate) return { targets: [], cover, reason: '同伴被红符镇住，今夜动不了手' };
      const mustSteal = view.round === D.ROUNDS && view.lost === 0;
      if (view.sealed >= 0 && !mustSteal && rng() < D.tuning.hold) return { targets: [], cover, reason: `红符贴在${sh(view.sealed)}身上，收手栽赃` };
      const own = [seat, T.mate].filter(i => view.seats[i].fu);
      if (own.length === 2 && rng() < D.tuning.selfHarm) { const t = own[Math.floor(rng() * 2)]; return { targets: [t], cover, reason: `偷${sh(t)}，演一出苦肉计` }; }
      const c = spec.targets.filter(i => !own.includes(i));
      // 年兽知道谁是同伴，便看得出谁的消息属实：优先让清醒、今夜还有消息可得的人闭嘴
      const sober = T.iq.plan ? soberness(view, T) : null;
      const pick = softmax(c.length ? c : spec.targets, i => {
        const R = D.roles[T.rec[i].role], live = R && ['zao', 'zhang', 'geng'].includes(T.rec[i].role);
        return 1 - T.pub.sus[i] + (!live ? 0 : !sober ? 0.1 : R.nights.includes(view.round) ? D.tuning.silence * sober[i] : 0);
      }, temp, rng);
      return { targets: [pick], cover, reason: `${sh(pick)}说话有分量（众人眼中可疑度 ${pct(T.pub.sus[pick])}），先下手` };
    }
    if (spec.ability === 'men') {
      const c = spec.targets.filter(i => view.seats[i].fu);
      const t = softmax(c.length ? c : spec.targets, i => -T.feel[i] + (rng() - 0.5) * 0.5, temp, rng);
      return { targets: [t], reason: `${sh(t)}可疑度只有 ${pct(T.own.sus[t])}，值得守` };
    }
    if (T.iq.plan) { // 灶婆、更夫：挑预计最能分清局面的两人
      const role = spec.ability, rec = T.rec.map((r, i) => i === seat ? Object.assign({}, r, { role }) : r);
      const list = duos(spec.targets).map(t => ({ t, g: infoGain(view, rec, T.ws, { role, night: view.round, targets: t }, seat) + rng() * 0.004 }));
      const best = softmax(shortlist(list, x => x.g, 5), x => x.g, temp, rng), t = best.t;
      return { targets: t, reason: `${sh(t[0])}（${pct(T.own.sus[t[0]])}）与${sh(t[1])}（${pct(T.own.sus[t[1]])}）一起查，最能分清局面` };
    }
    if (spec.ability === 'zao') {
      const a = softmax(spec.targets, i => -Math.abs(T.feel[i] - 0.4), temp, rng);
      const b = softmax(spec.targets.filter(i => i !== a), i => -Math.abs(T.feel[i] - 0.4), temp, rng);
      return { targets: [a, b], reason: `${sh(a)}与${sh(b)}虚实难辨，看一眼最有用` };
    }
    const c = spec.targets.filter(i => T.rec[i].role !== 'men');
    const a = softmax(c, i => T.feel[i], temp, rng), rest = c.filter(i => i !== a);
    const b = rest[Math.floor(rng() * rest.length)];
    return { targets: [a, b], reason: `最疑${sh(a)}，再搭上${sh(b)}一起听` };
  }

  function decideVote(view, T, spec, temp, rng) {
    const sh = i => DL.short(view, i), p = T.persona, heat = Array(N).fill(0);
    view.statements.filter(s => s.round === view.round && s.seat !== T.seat).forEach(s => s.claims.forEach(c => { if (c.k === 'suspect') heat[c.target]++; if (c.k === 'trust') heat[c.target] -= 0.5; }));
    const cand = ids.filter(i => i !== T.seat);
    if (T.beast) {
      const risk = T.iq.plan && spec.type === 'vote' && view.year !== 'fog' ? T.iq.look ? memo(t => foresee(T, { vote: t })) : exposure(T, 'vote') : () => 0;
      const hot = i => T.pub.sus[i] + heat[i] * 0.05 - D.tuning.guile * risk(i);
      const top = cand.slice().sort((a, b) => hot(b) - hot(a))[0];
      if (spec.type === 'vote' && (top === T.mate || (T.iq.look && T.crowd === T.mate)) && rng() < (T.iq.look ? D.tuning.busVoteMaster : D.tuning.busVote)) return { target: T.mate, reason: `${sh(T.mate)}保不住了，跟票自保` };
      const vill = cand.filter(i => i !== T.mate);
      const a = softmax(vill, hot, temp, rng);
      if (spec.type === 'vote') return { target: a, reason: `顺水推舟，${sh(a)}正受怀疑` };
      const b = softmax(vill.filter(i => i !== a), hot, temp, rng);
      return { targets: [a, b], reason: `把${sh(a)}和${sh(b)}推出去顶罪` };
    }
    const u = i => T.feel[i] + heat[i] * p.follow;
    const best = Math.max(...cand.map(i => T.feel[i]));
    if (spec.type === 'vote' && view.round === 1 && p.abstain && best < 0.35 + p.threshold) return { target: -1, reason: `最高可疑度才 ${pct(best)}，证据不足，弃票` };
    if (spec.type === 'final' && T.iq.plan) {
      // 丢过福就必须两只都抓对，要看谁和谁像一伙；没丢过福，抓到一只便够
      const P = pairsOf(T.ws), s = t => (u(t[0]) + u(t[1])) / 2 + (view.lost ? D.tuning.joint * P[t[0]][t[1]] : 0);
      const t = softmax(shortlist(duos(cand), s, 4), s, temp, rng);
      return { targets: t, reason: `${sh(t[0])} ${pct(T.own.sus[t[0]])}、${sh(t[1])} ${pct(T.own.sus[t[1]])}，两人同伙的可能 ${pct(P[t[0]][t[1]])}` };
    }
    const a = softmax(shortlist(cand, u, 3), u, temp, rng);
    if (spec.type === 'vote') return { target: a, reason: `${sh(a)}可疑度 ${pct(T.own.sus[a])}` };
    const b = softmax(shortlist(cand.filter(i => i !== a), u, 3), u, temp, rng);
    return { targets: [a, b], reason: `${sh(a)} ${pct(T.own.sus[a])}、${sh(b)} ${pct(T.own.sus[b])}，最可疑` };
  }

  function decideSpeech(view, T, spec, temp, rng) {
    const { rec, seat, persona: p, memory: m, beast } = T, me = rec[seat], sh = i => DL.short(view, i);
    // 接手真人留下的座位时，公开自称可能是「年兽」，那就另找一个身份圆回来
    const role = beast ? (D.villagerRoles.includes(me.role) ? me.role : (m.cover = m.cover || pickCover(view, T, rng))) : view.me.role;
    // 自己的消息：村民用真实所得，年兽用编造的
    let infos;
    if (beast) {
      infos = [];
      for (let n = 1; n <= view.nights.length; n++) {
        const said = me.reports.find(x => x.c.night === n && x.c.role === role);
        const key = role + n;
        if (said) continue;
        if (m.fake[key] === undefined) m.fake[key] = fabricate(view, T, role, n, temp, rng);
        if (m.fake[key]) infos.push(m.fake[key]);
      }
    } else infos = view.me.info.map(c => Object.assign({ k: 'info' }, c));
    const fresh = infos.filter(c => !me.reports.some(x => keyOf(x.c) === keyOf(c)));

    const today = view.statements.filter(s => s.seat === seat && s.round === view.round).flatMap(s => s.claims);
    const saidToday = (k, t) => today.some(c => c.k === k && c.target === t);
    const ev = evidence(view, seat, rec), cands = [];
    fresh.forEach(c => cands.push({ c, u: 3 + c.night * 0.1, why: beast ? '把编好的消息放出去' : '把所得消息告诉大家' }));
    if (!me.role && !fresh.length) cands.push({ c: { k: 'role', role }, u: 2.6, why: beast ? `冒充${D.roles[role].name}` : '报出身份，方便推理' });
    else if (!me.role) cands.push({ c: { k: 'role', role }, u: 1.2, why: '先报身份再报消息', role: true });
    // 酒香年醉的人本就多，要更有把握才认；第三夜的消息不必认
    const unsure = me.reports.some(x => !sobered(view, x.c.night));
    const drunkP = beast ? 0 : T.own.drunk[seat];
    if (!beast && !me.drunk && unsure && drunkP > (view.year === 'wine' ? 0.8 : 0.6)) cands.push({ c: { k: 'drunk' }, u: 2.4, why: `自己醉酒的可能有 ${pct(drunkP)}` });

    // 年兽被疑得紧时也会假装认醉，否则「认醉」就成了好人证明
    if (beast && T.iq.plan && !me.drunk && unsure && T.pub.sus[seat] > 0.35 && rng() < D.tuning.sham) cands.push({ c: { k: 'drunk' }, u: 2.4, why: '假装认醉，把编的消息推给酒' });

    const other = ids.filter(i => i !== seat);
    // 同伴已经很可疑、而指认他能洗清自己时，更愿意切割
    const cut = beast && T.iq.plan ? Math.max(0, -exposure(T, 'suspect')(T.mate)) * D.tuning.cut : 0;
    const bus = beast && rng() < D.tuning.bus + cut;
    const feel = i => !beast ? T.feel[i] : i === T.mate ? (bus ? 2 : -1) : T.pub.sus[i] + m.bias[i];
    const best = (k, t) => {
      const l = ev.filter(e => e.k === k && e.target === t);
      // 自己说过的理由、桌上刚说过的理由都不急着重复
      const mineSaid = r => view.statements.some(s => s.seat === seat && s.claims.some(c => c.reason === r && c.target === t));
      const heard = r => view.statements.slice(-6).filter(s => s.claims.some(c => c.reason === r && c.target === t)).length;
      const heardAny = r => view.statements.slice(-5).filter(s => s.claims.some(c => c.reason === r)).length;
      return l.map(e => ({ e, s: e.weight + rng() * 0.25 - (e.weight < 0.1 ? 0 : (mineSaid(e.reason) ? 0.35 : 0) + heard(e.reason) * 0.12 + heardAny(e.reason) * 0.08) })).sort((a, b) => b.s - a.s)[0].e;
    };
    const trusted = t => view.statements.some(s => s.seat === seat && s.claims.some(c => c.k === 'trust' && c.target === t)) &&
      !view.statements.some(s => s.seat === seat && s.claims.some(c => c.k === 'suspect' && c.target === t));
    // 宗师年兽先把「指认每个人」都推演一遍，再决定把火引向谁
    const risk = beast && T.iq.look ? memo(t => { const e = best('suspect', t); return foresee(T, { claims: [{ k: 'suspect', target: t, reason: e.reason, refs: e.refs }] }); }) : null;
    const S = softmax(risk ? other.filter(i => i !== T.mate || bus) : other, i => feel(i) - (risk ? T.iq.look * risk(i) : 0), temp, rng);
    if (!saidToday('suspect', S) && !saidToday('trust', S)) {
      const e = best('suspect', S), limit = 0.33 + p.threshold;
      cands.push({
        c: { k: 'suspect', target: S, reason: e.reason, refs: e.refs, slots: e.slots, turn: trusted(S) }, u: feel(S) > limit ? 1.6 + feel(S) : 0.7,
        why: beast ? (S === T.mate ? '指认同伴，做一次切割' : `把火引到${sh(S)}身上`) : `${sh(S)}可疑度 ${pct(T.own.sus[S])}`
      });
    }
    const rest = other.filter(i => i !== S);
    const Tt = softmax(rest, i => -(beast && i === T.mate ? T.pub.sus[i] - 0.1 : feel(i)), temp, rng);
    if (!saidToday('trust', Tt) && !saidToday('suspect', Tt)) {
      const e = best('trust', Tt);
      cands.push({ c: { k: 'trust', target: Tt, reason: e.reason, refs: e.refs, slots: e.slots }, u: 0.6 + (e.weight > 0.1 ? 0.7 : 0), why: beast && Tt === T.mate ? '替同伴说句好话' : `${sh(Tt)}看着干净` });
    }
    if (view.round < D.ROUNDS || view.circle === 1) {
      const asks = rest.filter(t => !(beast && !T.iq.plan && t === T.mate) && !view.questions.some(q => q.to === t && !q.answered) && !saidToday('ask', t))
        .flatMap(t => askTopics(view, seat, t, rec).map(a => ({ a, s: a.w + (beast ? T.pub.sus[t] : feel(t)) * 0.4 + rng() * 0.2 }))).sort((a, b) => b.s - a.s);
      if (asks.length) { const a = asks[0].a; cands.push({ c: { k: 'ask', target: a.target, topic: a.topic, slots: a.slots }, u: 0.7 + a.w * 0.8 + p.ask * 1.5, why: beast && a.target === T.mate ? '当众问一句同伴，免得显得太亲近' : `想听${sh(a.target)}亲口解释` }); }
    }
    if (!today.some(c => c.k === 'silent')) cands.push({ c: { k: 'silent' }, u: 0.1, why: '暂时不表态' });

    if (risk) cands.forEach(x => { if (x.c.k !== 'silent') x.u -= T.iq.look * foresee(T, { claims: [x.c] }); });

    // 依次 softmax 抽样，不放回
    let want = p.min + Math.floor(rng() * (p.max - p.min + 1));
    const chosen = [];
    const heavy = c => ['role', 'info', 'suspect', 'trust', 'drunk'].includes(c.k);
    let pool = cands.slice();
    if (spec.askers.length && pool.some(x => heavy(x.c))) pool = pool.filter(x => heavy(x.c));
    while (chosen.length < want && pool.length) {
      const x = softmax(pool, q => q.u, temp * 0.7, rng);
      chosen.push(x);
      if (x.c.k === 'silent') break;
      pool = cands.filter(q => !chosen.includes(q) && q.c.k !== 'silent');
    }
    if (!chosen.length || (spec.askers.length && !chosen.some(x => heavy(x.c)))) {
      const e = best('suspect', S);
      chosen.length = 0; chosen.push({ c: { k: 'suspect', target: S, reason: e.reason, refs: e.refs, slots: e.slots }, why: '被人追问，只好再表一次态' });
    }
    const rank = { role: 0, info: 1, drunk: 2, trust: 3, suspect: 4, ask: 5, silent: 6 };
    chosen.sort((a, b) => rank[a.c.k] - rank[b.c.k]);
    // 刚认了醉，就不再拿自己的消息当理由
    if (chosen.some(x => x.c.k === 'drunk')) for (let i = chosen.length - 1; i >= 0; i--) if (/^mine/.test(chosen[i].c.reason || '')) chosen.splice(i, 1);
    const claims = chosen.map(x => x.c);

    // 开场白：都以真实发生的事为前提
    let opener = null;
    const last = view.nights[view.nights.length - 1], foes = accusers(view, seat, Math.max(1, view.round - 1));
    const quarrel = last.robbed >= 0 && last.robbed !== seat && view.circle === 1 &&
      [[seat, last.robbed], [last.robbed, seat]].every(([a, b]) => view.statements.some(s => s.round < view.round && s.seat === a && s.claims.some(c => c.k === 'suspect' && c.target === b)));
    if (spec.askers.length) opener = { intent: 'answer', slots: { 甲: sh(spec.askers[0]) } };
    else if (view.circle === 1 && view.idx === 0) {
      if (last.robbed === seat) opener = { intent: 'robbed' };
      else if (last.robbed >= 0) opener = null;
      else if (last.sealed >= 0 && last.sealed !== seat) opener = { intent: 'peace', slots: { 目标: sh(last.sealed) } };
      else if (last.sealed < 0) opener = { intent: 'peace0' };
    } else if (view.circle === 1 && view.idx === 1 && last.robbed >= 0 && last.sealed >= 0 && last.sealed !== seat) opener = { intent: 'stillrob', slots: { 目标: sh(last.sealed) } };
    else if (quarrel && foes.length) opener = { intent: 'quarrel', slots: { 丢福者: sh(last.robbed) } };
    else if (m.accused && rng() < 0.45) opener = { intent: rng() < 0.6 ? 'defend' : 'mood_恼火' };
    else if ((m.mood === '得意' || m.mood === '焦虑') && rng() < 0.3) opener = { intent: 'mood_' + m.mood };
    if (p.key === 'he' && opener && opener.intent !== 'answer' && rng() < 0.6) opener = null;
    if (claims[0].k === 'silent' && opener && /answer|defend|mood/.test(opener.intent)) opener = null;

    const d = DL.compose(view, seat, claims, { rng, persona: p.key, opener });
    return { claims, say: d.say, tpl: d.tpl, reason: chosen.map(x => x.why).join('；') };
  }

  /* 统一入口：只能传入 viewFor 的结果 */
  function decide(view, memory, persona, rng, difficulty, keep) {
    const iq = D.difficulties[difficulty] || D.difficulties.normal, temp = iq.temp, spec = view.me.legal[0];
    const T = think(view, memory, persona, iq);
    const r = spec.type === 'night' ? decideNight(view, T, spec, temp, rng)
      : spec.type === 'speak' ? decideSpeech(view, T, spec, temp, rng) : decideVote(view, T, spec, temp, rng);
    const action = Object.assign({ type: spec.type, seat: view.me.seat }, r);
    if (action.claims && !keep) action.claims = action.claims.map(c => { const x = Object.assign({}, c); delete x.slots; delete x.turn; return x; });
    return { action, say: r.say || '', reason: r.reason };
  }

  /* ---------- 牌桌：界面与测试共用的 AI 调度 ---------- */
  function createTable(seed, seats, difficulty) {
    const personas = seats.map(s => D.chars.find(c => c.key === s.persona));
    const rngs = ids.map(i => makeRng(seed + '#ai' + i));
    return { difficulty, personas, rngs, side: makeRng(seed + '#aside'), mem: ids.map(i => newMemory(i, personas[i], rngs[i], Array.isArray(difficulty) ? difficulty[i] : difficulty)), asideTag: '' };
  }
  function act(state, table, seat) {
    return decide(G.viewFor(state, seat), table.mem[seat], table.personas[seat], table.rngs[seat], Array.isArray(table.difficulty) ? table.difficulty[seat] : table.difficulty).action;
  }
  /* 锦囊：用宗师的脑子、不带个人直觉替某座位想一手；不动用牌桌的随机数和记忆 */
  function advise(state, table, seat) {
    const m = JSON.parse(JSON.stringify(table.mem[seat])); m.bias = ids.map(() => 0);
    return decide(G.viewFor(state, seat), m, table.personas[seat], makeRng(`tip${state.seed}-${state.log.length}`), 'master', true).action;
  }
  /* 存档用：把闭包里的随机数状态取出、放回 */
  const packTable = t => JSON.parse(JSON.stringify(Object.assign({}, t, { personas: t.personas.map(p => p.key), rngs: t.rngs.map(r => r.save()), side: t.side.save() })));
  const unpackTable = x => Object.assign({}, x, { personas: x.personas.map(k => D.chars.find(c => c.key === k)), rngs: x.rngs.map(a => makeRng('').load(a)), side: makeRng('').load(x.side) });
  /* 插话：每圈至多一次，概率 25%；被贴符者入夜前可说一句 */
  function aside(state, table) {
    const v = G.viewFor(state, -1);
    let seat = -1, intent, slots = {};
    if (v.phase === 'night') {
      const tag = 'n' + v.round;
      if (v.sealed < 0 || table.asideTag === tag || Object.keys(state.pending).length) return null;
      table.asideTag = tag; seat = v.sealed; intent = 'sealed';
    } else if (v.phase === 'speech' && v.idx > 0) {
      const tag = v.round + '-' + v.circle;
      if (table.asideTag === tag) return null;
      if (!table.plan || table.plan.tag !== tag) table.plan = { tag, at: table.side() < 0.25 ? 1 + Math.floor(table.side() * (N - 1)) : -1 };
      if (table.plan.at !== v.idx) return null;
      table.asideTag = tag;
      const sp = v.order[v.idx - 1], c = ids.filter(i => i !== sp && i !== v.turn);
      seat = c[Math.floor(table.side() * c.length)]; intent = 'interject'; slots = { 目标: DL.short(v, sp) };
    }
    if (seat < 0 || state.seats[seat].human) return null;
    const d = DL.compose(v, seat, [], { rng: table.side, persona: table.personas[seat].key, opener: { intent, slots } });
    return { type: 'interject', seat, say: d.say, tpl: d.tpl };
  }
  /* 下一个 AI 行动；只剩人类未行动时返回 null */
  function nextAction(state, table) {
    const x = aside(state, table);
    if (x) return x;
    const seat = G.actors(state).find(i => !state.seats[i].human);
    return seat == null ? null : act(state, table, seat);
  }

  NS.ai = { traits, pairTraits, worlds, pairsOf, decide, record, belief, evidence, askTopics, incompatible, createTable, packTable, unpackTable, advise, nextAction, act, makeRng, newMemory };
})(typeof window !== 'undefined' ? window : globalThis);

/* AI：可能世界推理、决策、人格。只接收 viewFor 的结果，不碰 DOM，不看完整状态。 */
(function (root) {
  const NS = root.NianShou = root.NianShou || {};
  const D = NS.data, G = NS.game, DL = NS.dialogue, N = D.N;
  const ids = [...Array(N).keys()];
  const EPS = 0.02;

  function makeRng(seed) {
    let a = G.hashSeed(seed);
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), a | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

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

  /* ---------- 可能世界（不超过 210 个） ---------- */
  function likeReport(w, rep, view, rec) {
    const c = rep.c, a = w.a, b = w.b, me = rep.seat;
    if (c.role === 'men' || c.role === 'beast') return 1; // 守护报告只在矛盾时起作用
    const base = c.role === 'zhang' ? 0.45 : 0.5;
    if (me === a || me === b || me === w.d1 || me === w.d2) return base;
    const isB = t => t === a || t === b;
    let p;
    if (c.role === 'zao') p = c.targets.some(isB) === c.result ? 1 : EPS;
    else if (c.role === 'zhang') p = c.targets.filter(isB).length === 1 ? 1 : EPS;
    else {
      const sealed = view.nights[c.night - 1] ? view.nights[c.night - 1].sealed : -1;
      let no = 1;
      for (const t of c.targets) {
        const q = isB(t) ? (isB(sealed) ? 0 : 0.42) : rec[t].role === 'men' ? (t === sealed ? 0 : 0.9) : 0;
        no *= 1 - q;
      }
      p = Math.max(EPS, c.result ? 1 - no : no);
    }
    return rec[me].drunk ? (p + base) / 2 : p; // 已认醉者的消息打折
  }

  /* who：以谁的眼光看；-1 为「众人眼中」。知道自己身份的村民会排除自己。 */
  function worlds(view, rec, who) {
    const self = who >= 0 && view.me && view.me.role !== 'beast' ? who : -1;
    const roleOf = i => i === self ? view.me.role : rec[i].role;
    const reports = [];
    rec.forEach((r, i) => { if (i !== self) reports.push(...r.reports); });
    if (self >= 0) view.me.info.forEach(c => reports.push({ c, seat: self }));
    const out = [];
    for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) {
      if (a === self || b === self) continue;
      const vill = ids.filter(i => i !== a && i !== b);
      let w = 1;
      const cnt = {};
      vill.forEach(i => { const r = roleOf(i); if (r) cnt[r] = (cnt[r] || 0) + 1; });
      for (const r in cnt) if (r === 'beast' || cnt[r] > D.roles[r].limit) w *= EPS;
      for (const i of vill) if (i !== self) {
        for (let k = 0; k < rec[i].flips.length; k++) w *= 0.15;
        for (let k = 0; k < rec[i].bad.length; k++) w *= 0.15;
      }
      const isB = t => t === a || t === b;
      for (const n of view.nights) {
        if (n.robbed >= 0) { if (n.sealed >= 0 && isB(n.sealed)) w *= EPS; if (isB(n.robbed)) w *= 0.15; }
        else if (!(n.sealed >= 0 && isB(n.sealed))) w *= 0.45;
      }
      let can = vill.filter(i => roleOf(i) !== 'men');
      if (can.length < 2) can = vill;
      const pairs = can.length * (can.length - 1) / 2;
      for (let x = 0; x < can.length; x++) for (let y = x + 1; y < can.length; y++) {
        const o = { a, b, d1: can[x], d2: can[y], w: w / pairs };
        for (const rep of reports) o.w *= likeReport(o, rep, view, rec);
        out.push(o);
      }
    }
    return out;
  }

  function summarize(ws) {
    const sus = Array(N).fill(0), drunk = Array(N).fill(0);
    let sum = 0;
    for (const o of ws) { sum += o.w; sus[o.a] += o.w; sus[o.b] += o.w; drunk[o.d1] += o.w; drunk[o.d2] += o.w; }
    if (!(sum > 0)) return { sus: Array(N).fill(2 / N), drunk };
    return { sus: sus.map(x => x / sum), drunk: drunk.map(x => x / sum) };
  }
  const belief = (view, who, rec) => summarize(worlds(view, rec || record(view), who));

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
        add('suspect', t, 'crowd', 0.8, g.map(o => o.x.claims.filter(q => q.c.role === r.role).pop().sid), { 身份: D.roles[r.role].name, 数字: g.length, 名额: D.roles[r.role].limit });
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
      if (c.role === 'men' || (mine && rec[seat].drunk)) continue; // 认醉后不再拿自己的消息说事
      for (const t of c.targets) {
        if (t === rep.seat) continue;
        if (c.role === 'zhang' || c.result) { if (!(c.role === 'geng' && rec[t].role === 'men')) add('suspect', t, mine ? 'mine' : 'report', mine ? 0.6 : 0.5, [rep.sid], { 甲: sh(rep.seat) }); }
        else add('trust', t, mine ? 'mineNo' : 'reportNo', mine ? 0.6 : 0.5, [rep.sid], { 甲: sh(rep.seat) });
      }
    }
    for (const n of view.nights) {
      if (n.sealed >= 0) { if (n.robbed >= 0) add('trust', n.sealed, 'sealrob', 1); else add('suspect', n.sealed, 'peace', 0.45); }
      if (n.robbed >= 0) add('trust', n.robbed, 'robbed', 0.6);
    }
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
    const v = view.votes[view.votes.length - 1];
    if (v && v.by[target] >= 0) out.push({ topic: 'vote', w: v.by[target] === seat ? 0.8 : 0.35, slots: { 天: D.dayName[v.round], 甲: v.by[target] === seat ? '我' : DL.short(view, v.by[target]) } });
    return out.map(o => Object.assign({ k: 'ask', target }, o));
  }

  /* ---------- 记忆 ---------- */
  function newMemory(seat, persona, rng) {
    return { seat, bias: ids.map(() => (rng() * 2 - 1) * D.tuning.bias * persona.bias), cover: null, fake: {}, mood: '平静', calm: 0, moodRound: '' };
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
  function think(view, memory, persona) {
    const rec = record(view), seat = view.me.seat, beast = view.me.role === 'beast';
    const pub = belief(view, -1, rec), own = beast ? pub : belief(view, seat, rec);
    updateMood(view, memory, pub);
    const angry = memory.mood === '恼火' ? accusers(view, seat, view.round - 1) : [];
    const feel = ids.map(i => i === seat ? -1 : (own.sus[i] + memory.bias[i]) * (angry.includes(i) ? 1.1 : 1));
    return { rec, seat, beast, pub, own, feel, mate: view.me.mate, persona, memory };
  }
  /* 投票只在最可疑的几人里斟酌，不会把票投给明显干净的人 */
  const shortlist = (list, score, k) => list.slice().sort((a, b) => score(b) - score(a)).slice(0, k);
  const pct = x => Math.round(Math.max(0, Math.min(1, x)) * 100) + '%';

  function pickCover(view, T, rng) {
    if (T.rec[T.seat].role) return T.rec[T.seat].role;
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
    const ws = worlds(view, rec2, -1);
    return softmax(list, c => {
      const s = summarize(ws.map(o => ({ a: o.a, b: o.b, d1: o.d1, d2: o.d2, w: o.w * likeReport(o, { c, seat }, view, rec2) })));
      return -(s.sus[seat] + s.sus[mate]) / 2;
    }, temp, rng);
  }

  function decideNight(view, T, spec, temp, rng) {
    const m = T.memory, sh = i => DL.short(view, i), seat = T.seat;
    if (spec.ability === 'rest') return { targets: [], reason: '今夜无事可做' };
    if (spec.ability === 'steal') {
      if (!m.cover) m.cover = pickCover(view, T, rng);
      const cover = m.cover, p = view.me.proposal;
      if (p && (p.target < 0 || spec.targets.includes(p.target)) && rng() < 0.9)
        return { targets: p.target < 0 ? [] : [p.target], cover, reason: '听同伴的，口径也对好了' };
      if (view.sealed === T.mate) return { targets: [], cover, reason: '同伴被红符镇住，今夜动不了手' };
      const mustSteal = view.round === D.ROUNDS && view.lost === 0;
      if (view.sealed >= 0 && !mustSteal && rng() < D.tuning.hold) return { targets: [], cover, reason: `红符贴在${sh(view.sealed)}身上，收手栽赃` };
      const own = [seat, T.mate].filter(i => view.seats[i].fu);
      if (own.length === 2 && rng() < D.tuning.selfHarm) { const t = own[Math.floor(rng() * 2)]; return { targets: [t], cover, reason: `偷${sh(t)}，演一出苦肉计` }; }
      const c = spec.targets.filter(i => !own.includes(i));
      const pick = softmax(c.length ? c : spec.targets, i => 1 - T.pub.sus[i] + (['zao', 'zhang', 'geng'].includes(T.rec[i].role) ? 0.1 : 0), temp, rng);
      return { targets: [pick], cover, reason: `${sh(pick)}说话有分量（众人眼中可疑度 ${pct(T.pub.sus[pick])}），先下手` };
    }
    if (spec.ability === 'men') {
      const c = spec.targets.filter(i => view.seats[i].fu);
      const t = softmax(c.length ? c : spec.targets, i => -T.feel[i] + (rng() - 0.5) * 0.5, temp, rng);
      return { targets: [t], reason: `${sh(t)}可疑度只有 ${pct(T.own.sus[t])}，值得守` };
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
      const hot = i => T.pub.sus[i] + heat[i] * 0.05;
      const top = cand.slice().sort((a, b) => hot(b) - hot(a))[0];
      if (spec.type === 'vote' && top === T.mate && rng() < D.tuning.busVote) return { target: T.mate, reason: `${sh(T.mate)}保不住了，跟票自保` };
      const vill = cand.filter(i => i !== T.mate);
      const a = softmax(vill, hot, temp, rng);
      if (spec.type === 'vote') return { target: a, reason: `顺水推舟，${sh(a)}正受怀疑` };
      const b = softmax(vill.filter(i => i !== a), hot, temp, rng);
      return { targets: [a, b], reason: `把${sh(a)}和${sh(b)}推出去顶罪` };
    }
    const u = i => T.feel[i] + heat[i] * p.follow;
    const best = Math.max(...cand.map(i => T.feel[i]));
    if (spec.type === 'vote' && view.round === 1 && p.abstain && best < 0.35 + p.threshold) return { target: -1, reason: `最高可疑度才 ${pct(best)}，证据不足，弃票` };
    const a = softmax(shortlist(cand, u, 3), u, temp, rng);
    if (spec.type === 'vote') return { target: a, reason: `${sh(a)}可疑度 ${pct(T.own.sus[a])}` };
    const b = softmax(shortlist(cand.filter(i => i !== a), u, 3), u, temp, rng);
    return { targets: [a, b], reason: `${sh(a)} ${pct(T.own.sus[a])}、${sh(b)} ${pct(T.own.sus[b])}，最可疑` };
  }

  function decideSpeech(view, T, spec, temp, rng) {
    const { rec, seat, persona: p, memory: m, beast } = T, me = rec[seat], sh = i => DL.short(view, i);
    const role = beast ? (me.role || (m.cover = m.cover || pickCover(view, T, rng))) : view.me.role;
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
    const drunkP = beast ? 0 : T.own.drunk[seat];
    if (!beast && !me.drunk && me.reports.length && drunkP > 0.6) cands.push({ c: { k: 'drunk' }, u: 2.4, why: `自己醉酒的可能有 ${pct(drunkP)}` });

    const other = ids.filter(i => i !== seat);
    const bus = beast && rng() < D.tuning.bus;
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
    const S = softmax(other, feel, temp, rng);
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
      const asks = rest.filter(t => !(beast && t === T.mate) && !view.questions.some(q => q.to === t && !q.answered) && !saidToday('ask', t))
        .flatMap(t => askTopics(view, seat, t, rec).map(a => ({ a, s: a.w + feel(t) * 0.4 + rng() * 0.2 }))).sort((a, b) => b.s - a.s);
      if (asks.length) { const a = asks[0].a; cands.push({ c: { k: 'ask', target: a.target, topic: a.topic, slots: a.slots }, u: 0.7 + a.w * 0.8 + p.ask * 1.5, why: `想听${sh(a.target)}亲口解释` }); }
    }
    if (!today.some(c => c.k === 'silent')) cands.push({ c: { k: 'silent' }, u: 0.1, why: '暂时不表态' });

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
  function decide(view, memory, persona, rng, difficulty) {
    const temp = (D.difficulties[difficulty] || D.difficulties.normal).temp, spec = view.me.legal[0];
    const T = think(view, memory, persona);
    const r = spec.type === 'night' ? decideNight(view, T, spec, temp, rng)
      : spec.type === 'speak' ? decideSpeech(view, T, spec, temp, rng) : decideVote(view, T, spec, temp, rng);
    const action = Object.assign({ type: spec.type, seat: view.me.seat }, r);
    if (action.claims) action.claims = action.claims.map(c => { const x = Object.assign({}, c); delete x.slots; delete x.turn; return x; });
    return { action, say: r.say || '', reason: r.reason };
  }

  /* ---------- 牌桌：界面与测试共用的 AI 调度 ---------- */
  function createTable(seed, seats, difficulty) {
    const personas = seats.map(s => D.chars.find(c => c.key === s.persona));
    const rngs = ids.map(i => makeRng(seed + '#ai' + i));
    return { difficulty, personas, rngs, side: makeRng(seed + '#aside'), mem: ids.map(i => newMemory(i, personas[i], rngs[i])), asideTag: '' };
  }
  function act(state, table, seat) {
    return decide(G.viewFor(state, seat), table.mem[seat], table.personas[seat], table.rngs[seat], table.difficulty).action;
  }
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

  NS.ai = { decide, record, belief, evidence, askTopics, incompatible, createTable, nextAction, act, makeRng, newMemory };
})(typeof window !== 'undefined' ? window : globalThis);

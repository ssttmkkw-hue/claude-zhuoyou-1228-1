/* 规则引擎：不碰 DOM、不碰 AI。状态为可 JSON 序列化的普通对象。 */
(function (root) {
  const NS = root.NianShou = root.NianShou || {};
  const D = NS.data, N = D.N;
  const clone = o => JSON.parse(JSON.stringify(o));
  const fail = m => { throw new Error(m); };

  function rand(s) { // mulberry32，状态存于 s.rngState
    s.rngState = (s.rngState + 0x6D2B79F5) | 0;
    let t = s.rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function hashSeed(seed) {
    let h = 2166136261;
    for (const c of String(seed)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    return h | 0;
  }
  function shuffle(s, arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand(s) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  const others = seat => [...Array(N).keys()].filter(i => i !== seat);
  const isBeast = (s, i) => s.seats[i].role === 'beast';
  const nm = (s, i) => s.seats[i].name;

  function log(s, kind, text, data, visibleTo, seat) {
    s.log.push({ id: s.log.length, round: s.round, phase: s.phase, seat: seat == null ? -1 : seat, kind, text, data: data || {}, visibleTo: visibleTo || 'all' });
  }

  function createGame(cfg) {
    const o = cfg.options || {};
    const s = {
      seed: String(cfg.seed), rngState: hashSeed(cfg.seed), phase: 'night', round: 1, turn: -1,
      seats: [], pending: {}, sealed: -1, lastGuard: -1, lost: 0,
      nights: [], votes: [], final: null, statements: [], questions: [],
      year: 'plain', dream: null, order: [], idx: 0, circle: 0, first: -1, interjected: false, sealedSaid: false,
      result: null, log: []
    };
    if (!cfg.seats || cfg.seats.length !== N) fail('必须正好七个座位');
    // 年景单独取自种子，不动用发牌的随机数：同一种子换年景，身份不变
    const years = Object.keys(D.years);
    s.year = o.year === 'random' ? years[(hashSeed(s.seed + '#year') >>> 0) % years.length] : o.year || 'plain';
    if (!D.years[s.year]) fail('没有这种年景');
    const f = o.force; // {seat, role}
    let pool = shuffle(s, D.pool), five;
    if (f && f.role && f.role !== 'beast') {
      if (!D.roles[f.role]) fail('没有这个身份');
      pool.splice(pool.indexOf(f.role), 1);
      five = [f.role].concat(pool.slice(0, 4));
    } else five = pool.slice(0, 5);
    const roles = shuffle(s, five.concat(['beast', 'beast']));
    if (f && f.role && roles[f.seat] !== f.role) {
      const cand = others(f.seat).filter(i => roles[i] === f.role);
      const j = cand[Math.floor(rand(s) * cand.length)];
      [roles[f.seat], roles[j]] = [roles[j], roles[f.seat]];
    }
    const drunk = shuffle(s, others(-1).filter(i => roles[i] !== 'beast' && roles[i] !== 'men')).slice(0, D.years[s.year].drunk || 2);
    s.seats = cfg.seats.map((p, i) => ({ name: p.name, persona: p.persona, human: !!p.human, role: roles[i], drunk: drunk.includes(i), fu: 1, info: [] }));
    log(s, 'system', `除夕守岁，七人围炉。其中两个是披着人皮的年兽，还有${D.years[s.year].drunk === 3 ? '三' : '两'}位村民喝醉了，自己却不知道。`, { cue: 'open' });
    if (s.year !== 'plain') log(s, 'system', `今年是${D.years[s.year].name}。${D.years[s.year].desc}`, { cue: 'year' });
    startNight(s);
    return s;
  }

  function startNight(s) {
    s.phase = 'night'; s.turn = -1; s.pending = {}; s.sealedSaid = false;
    log(s, 'system', `${D.nightName[s.round]}。灯火压低，各自回屋。` + (s.sealed >= 0 ? `红符贴在${nm(s, s.sealed)}门上。` : ''), { cue: 'night' });
  }

  function nightSpec(s, seat) {
    const p = s.seats[seat], spec = { type: 'night', ability: 'rest', pick: 0, targets: [] };
    if (s.sealed === seat) return spec;
    if (p.role === 'beast') return { type: 'night', ability: 'steal', pick: 1, optional: true, targets: others(-1).filter(i => s.seats[i].fu) };
    if (p.role === 'men') return { type: 'night', ability: 'men', pick: 1, targets: others(seat).filter(i => i !== s.lastGuard) };
    if (p.role === 'zhang' || !D.roles[p.role].nights.includes(s.round)) return spec;
    return { type: 'night', ability: p.role, pick: 2, targets: others(seat) };
  }

  function legalActions(s, seat) {
    if (s.phase === 'over' || !(seat >= 0 && seat < N)) return [];
    if (s.phase === 'speech') {
      if (s.turn !== seat) return [];
      return [{ type: 'speak', max: 3, askers: [...new Set(s.questions.filter(q => q.to === seat && !q.answered).map(q => q.from))] }];
    }
    if (s.pending[seat]) return [];
    if (s.phase === 'night') return [nightSpec(s, seat)];
    if (s.phase === 'vote') return [{ type: 'vote', targets: others(seat).concat(-1) }];
    return [{ type: 'final', pick: 2, targets: others(seat) }];
  }
  const actors = s => others(-1).filter(i => legalActions(s, i).length > 0);

  function checkTargets(list, pick, allowed) {
    if (!Array.isArray(list) || list.length !== pick) fail(`需要选择 ${pick} 人`);
    if (new Set(list).size !== list.length) fail('不能重复选择同一人');
    if (list.some(t => !allowed.includes(t))) fail('选择的对象不合法');
  }

  function checkClaim(s, seat, c) {
    const okSeat = t => Number.isInteger(t) && t >= 0 && t < N && t !== seat;
    switch (c && c.k) {
      case 'role': if (!D.villagerRoles.concat('beast').includes(c.role)) fail('没有这个身份'); return { k: 'role', role: c.role };
      case 'info': {
        const r = D.roles[c.role];
        if (!r || c.role === 'beast') fail('这个身份没有可报的消息');
        if (!r.nights.includes(c.night) || c.night > s.round) fail('那一夜没有这种消息');
        checkTargets(c.targets, r.pick, others(seat));
        const x = { k: 'info', role: c.role, night: c.night, targets: c.targets.slice().sort((a, b) => a - b) };
        if (r.pick === 2) { if (typeof c.result !== 'boolean') fail('请选择结果'); x.result = c.result; }
        return x;
      }
      case 'suspect': case 'trust': {
        if (!okSeat(c.target)) fail('请选择另一名玩家');
        const list = c.k === 'suspect' ? D.suspectReasons : D.trustReasons;
        if (!list.includes(c.reason)) fail('请选择理由');
        return { k: c.k, target: c.target, reason: c.reason, refs: (c.refs || []).filter(i => s.statements[i]) };
      }
      case 'ask': if (!okSeat(c.target)) fail('请选择质问的对象'); if (!D.topicName[c.topic]) fail('请选择问题');
        return { k: 'ask', target: c.target, topic: c.topic };
      case 'drunk': return { k: 'drunk' };
      case 'silent': return { k: 'silent' };
      default: return fail('未知的声明');
    }
  }

  function applyAction(state, a) {
    const s = clone(state), seat = a.seat;
    if (a.type === 'interject') return interject(s, a);
    const spec = legalActions(s, seat)[0];
    if (!spec) fail('现在还没轮到这个座位行动');
    if (a.type !== spec.type) fail('当前阶段不能这样行动');
    if (a.type === 'speak') return speak(s, a, spec);
    const why = { god: a.reason || '' };
    if (a.type === 'night') {
      const t = a.targets || [];
      if (!(spec.optional && t.length === 0)) checkTargets(t, spec.pick, spec.targets);
      const cover = D.villagerRoles.includes(a.cover) ? a.cover : null;
      s.pending[seat] = { targets: t.slice(), cover, n: Object.keys(s.pending).length };
      if (spec.ability === 'steal') {
        log(s, 'action', `${nm(s, seat)}提议：${t.length ? '去偷' + nm(s, t[0]) + '的福字' : '今夜收手'}${cover ? '，对外自称' + D.roles[cover].name : ''}。`, why, others(-1).filter(i => isBeast(s, i)), seat);
      } else if (spec.ability !== 'rest') {
        const verb = { zao: '去看灶火', geng: '去听门轴', men: '去守门' }[spec.ability];
        log(s, 'action', `${nm(s, seat)}${verb}：${t.map(i => nm(s, i)).join('、')}。`, why, [seat], seat);
      }
    } else if (a.type === 'vote') {
      if (!spec.targets.includes(a.target)) fail('不能投给这个对象');
      s.pending[seat] = { target: a.target };
      log(s, 'action', `${nm(s, seat)}写下：${a.target < 0 ? '弃票' : nm(s, a.target)}。`, why, [seat], seat);
    } else {
      checkTargets(a.targets, 2, spec.targets);
      s.pending[seat] = { targets: a.targets.slice() };
      log(s, 'action', `${nm(s, seat)}写下：${a.targets.map(i => nm(s, i)).join('、')}。`, why, [seat], seat);
    }
    if (Object.keys(s.pending).length === N) {
      if (s.phase === 'night') resolveNight(s); else if (s.phase === 'vote') resolveVote(s); else resolveFinal(s);
    }
    return s;
  }

  function resolveNight(s) {
    const beasts = others(-1).filter(i => isBeast(s, i)), sealed = s.sealed, r = s.round;
    const men = others(-1).find(i => s.seats[i].role === 'men' && i !== sealed);
    const guard = men == null ? -1 : s.pending[men].targets[0];
    s.lastGuard = guard;
    const beastSealed = beasts.includes(sealed);
    // 两只年兽意见不同时，以后提交者为准（被贴符者没有发言权）
    const last = beasts.filter(b => b !== sealed).sort((x, y) => s.pending[y].n - s.pending[x].n)[0];
    const pick = s.pending[last].targets, target = pick.length ? pick[0] : -1;
    let goer = -1, robbed = -1, note;
    if (beastSealed) note = '红符镇住了一只年兽，叼福字需要两只合力，今夜动不了手';
    else if (target < 0) note = '两只年兽收手，无人出门';
    else {
      goer = beasts.includes(target) ? beasts.find(b => b !== target) : beasts[Math.floor(rand(s) * 2)];
      if (guard === target) note = `${nm(s, goer)}去偷${nm(s, target)}，被门神挡下`;
      else { robbed = target; s.seats[target].fu = 0; s.lost++; note = `${nm(s, goer)}偷走了${nm(s, target)}的福字` + (beasts.includes(target) ? '（苦肉计）' : ''); }
    }
    const out = [];
    if (goer >= 0) out.push(goer);
    if (men != null) out.push(men);
    const night = { round: r, sealed, robbed, guard, men: men == null ? -1 : men, target, goer, out, note, infos: [] };
    if (s.year === 'snow') night.steps = out.length; // 只有瑞雪年才公开，其余年景不留此项
    log(s, 'result', `真相：${note}。` + (guard >= 0 ? `门神${nm(s, men)}守着${nm(s, guard)}。` : ''), {}, []);
    for (const i of others(-1)) {
      const p = s.seats[i], role = p.role;
      if (role === 'beast' || role === 'men' || !D.roles[role].nights.includes(r)) {
        if (role === 'men' && i !== sealed) { const info = { role, night: r, targets: [guard] }; p.info.push(info); }
        if (role === 'men' && i === sealed) log(s, 'result', '红符贴门，你今夜守不了人。', {}, [i], i);
        continue;
      }
      if (i === sealed || i === robbed) {
        log(s, 'result', i === sealed ? '红符贴门，你今夜什么也没探到。' : '你的福字被叼走了，慌乱中什么也没探到。', {}, [i], i);
        night.infos.push({ seat: i, role, none: true });
        continue;
      }
      const hazy = p.drunk && !(s.year === 'wine' && r === D.ROUNDS); // 酒香年第三夜，醉汉已醒
      let info, truth;
      if (role === 'zhang') {
        let t;
        if (p.drunk) t = shuffle(s, others(i)).slice(0, 3);
        else {
          const b = beasts[Math.floor(rand(s) * 2)];
          t = [b].concat(shuffle(s, others(i).filter(x => !beasts.includes(x))).slice(0, 2));
        }
        info = { role, night: r, targets: t.sort((a, b) => a - b) };
        truth = t.filter(x => beasts.includes(x)).length === 1;
      } else {
        const t = s.pending[i].targets.slice().sort((a, b) => a - b);
        const real = role === 'zao' ? t.some(x => beasts.includes(x)) : t.some(x => out.includes(x));
        const res = hazy ? rand(s) < (role === 'zao' ? 0.5 : 0.45) : real;
        info = { role, night: r, targets: t, result: res };
        truth = res === real;
      }
      p.info.push(info);
      night.infos.push({ seat: i, role, info, truth, drunk: hazy });
      log(s, 'result', '你得知：' + infoText(s, info) + '。', { god: hazy ? (truth ? '醉酒，碰巧蒙对' : '醉酒，消息有误') : '清醒，消息属实' }, [i], i);
    }
    s.nights.push(night);
    s.sealed = -1; // 红符只管一夜
    s.phase = 'speech'; s.pending = {}; s.circle = 1; s.idx = 0; s.interjected = false;
    log(s, 'system', robbed >= 0 ? `天亮了。${nm(s, robbed)}门上的福字不见了！` : '天亮了。福字都在，一夜平安。', { cue: 'dawn', robbed });
    if (s.year === 'snow') log(s, 'system', ['雪地上干干净净，昨夜没有人出门。', '雪地上有一行脚印，昨夜只有一人出门。', '雪地上有两行脚印，昨夜有两人出门。'][out.length], { cue: 'steps' });
    if (s.year === 'dream' && r === 2) {
      const b = beasts[Math.floor(rand(s) * 2)];
      s.dream = { targets: [b].concat(shuffle(s, others(b)).slice(0, 2)).sort((x, y) => x - y) };
      log(s, 'system', `土地公托梦，当众念出三个名字：${s.dream.targets.map(i => nm(s, i)).join('、')}。其中至少有一只年兽。`, { cue: 'dream' });
    }
    if (s.year === 'wine' && r === D.ROUNDS) log(s, 'system', '酒气散尽，醉汉也醒了。昨夜的消息句句作数，前两夜的可就难说了。', { cue: 'wine' });
    s.first = robbed >= 0 ? robbed : Math.floor(rand(s) * N);
    s.order = others(-1).map(i => (s.first + i) % N);
    s.turn = s.order[0];
    log(s, 'system', `第一圈发言，从${nm(s, s.first)}开始。`, { cue: 'circle' });
  }

  function infoText(s, x) {
    const n = x.targets.map(i => nm(s, i));
    const w = D.nightName[x.night];
    if (x.role === 'zao') return `${w}看${n.join('与')}的灶火，${x.result ? '至少有一只年兽' : '两人都不是年兽'}`;
    if (x.role === 'geng') return `${w}听${n.join('与')}的门轴，${x.result ? '有人出过门' : '两人都没出门'}`;
    if (x.role === 'zhang') return `${w}账上有${n.join('、')}，其中恰有一只年兽`;
    return `${w}守护${n[0]}`;
  }

  function speak(s, a, spec) {
    const seat = a.seat;
    if (!Array.isArray(a.claims) || a.claims.length < 1 || a.claims.length > 3) fail('每次发言需要 1 到 3 条声明');
    const claims = a.claims.map(c => checkClaim(s, seat, c));
    if (claims.some(c => c.k === 'silent') && claims.length > 1) fail('沉默不能与其他声明同时使用');
    if (spec.askers.length && !claims.some(c => ['role', 'info', 'suspect', 'trust', 'drunk'].includes(c.k))) fail('你被质问了，这次必须正面回应，不能沉默或只反问');
    s.questions.forEach(q => { if (q.to === seat) q.answered = true; });
    const sid = s.statements.length;
    s.statements.push({ sid, seat, round: s.round, circle: s.circle, claims });
    claims.forEach(c => { if (c.k === 'ask') s.questions.push({ from: seat, to: c.target, topic: c.topic, sid, answered: false }); });
    log(s, 'say', String(a.say || '……'), { sid, claims, tpl: a.tpl || [], god: a.reason || '', truth: truthOf(s, seat, claims) }, 'all', seat);
    s.idx++;
    if (s.idx < N) s.turn = s.order[s.idx];
    else if (s.circle === 1) {
      s.circle = 2; s.idx = 0; s.interjected = false; s.order.reverse(); s.turn = s.order[0];
      log(s, 'system', `第二圈发言，倒过来，从${nm(s, s.turn)}开始。`, { cue: 'circle' });
    } else {
      s.turn = -1; s.pending = {}; s.phase = s.round < D.ROUNDS ? 'vote' : 'final';
      log(s, 'system', s.phase === 'vote' ? '投票：谁的门上该贴红符？至少三票，且不能并列。' : '终审：每人写下两个名字，得票最高的两人当场揭穿。', { cue: 'vote' });
    }
    return s;
  }

  /* 上帝视角标签：true 真话 / wrong 醉话有误 / lie 谎话 / view 只是看法 */
  function truthOf(s, seat, claims) {
    const p = s.seats[seat];
    let tag = 'view';
    const rank = { view: 0, 'true': 1, wrong: 2, lie: 3 };
    const up = t => { if (rank[t] > rank[tag]) tag = t; };
    for (const c of claims) {
      if (c.k === 'role') up(c.role === p.role ? 'true' : 'lie');
      else if (c.k === 'info') {
        const key = x => [x.role, x.night, x.targets.join(), x.result].join('|');
        if (!p.info.some(x => key(x) === key(c))) up('lie');
        else {
          const rec = (s.nights[c.night - 1].infos || []).find(x => x.seat === seat && x.info);
          up(rec && !rec.truth ? 'wrong' : 'true');
        }
      } else if (p.role === 'beast' && ((c.k === 'suspect' && !isBeast(s, c.target)) || (c.k === 'trust' && isBeast(s, c.target)) || c.k === 'drunk')) up('lie');
    }
    return tag;
  }

  function interject(s, a) { // 插话只是气氛，不影响规则
    const inSpeech = s.phase === 'speech' && !s.interjected && s.idx > 0 && a.seat !== s.order[s.idx - 1];
    const sealedLine = s.phase === 'night' && s.sealed === a.seat && !s.sealedSaid && !Object.keys(s.pending).length;
    if (!inSpeech && !sealedLine) fail('现在不能插话');
    if (inSpeech) s.interjected = true; else s.sealedSaid = true;
    log(s, 'say', String(a.say), { aside: true, tpl: a.tpl || [] }, 'all', a.seat);
    return s;
  }

  function tally(list) { const c = Array(N).fill(0); list.forEach(t => { if (t >= 0) c[t]++; }); return c; }

  function resolveVote(s) {
    const by = others(-1).map(i => s.pending[i].target), c = tally(by), max = Math.max(...c);
    const top = others(-1).filter(i => c[i] === max);
    s.sealed = max >= 3 && top.length === 1 ? top[0] : -1;
    s.votes.push({ round: s.round, by, count: c, sealed: s.sealed });
    if (s.year === 'fog') {
      log(s, 'result', '大雾遮眼，只看得清票数：' + others(-1).filter(i => c[i]).sort((a, b) => c[b] - c[a]).map(i => `${nm(s, i)} ${c[i]} 票`).concat(by.includes(-1) ? `弃票 ${by.filter(t => t < 0).length} 张` : []).join('，') + '。', { cue: 'fog' });
      log(s, 'result', '雾里的票：' + by.map((t, i) => `${nm(s, i)}→${t < 0 ? '弃票' : nm(s, t)}`).join('；') + '。', {}, []);
    } else log(s, 'result', '开票：' + by.map((t, i) => `${nm(s, i)}→${t < 0 ? '弃票' : nm(s, t)}`).join('；') + '。', { cue: 'votes', by });
    log(s, 'system', s.sealed >= 0 ? `${nm(s, s.sealed)}得 ${max} 票，今夜门上贴红符。` : (max < 3 ? '没有人满三票，今夜不贴红符。' : '最高票并列，今夜不贴红符。'), { cue: 'seal', sealed: s.sealed });
    s.round++;
    startNight(s);
  }

  function rankFinal(count, prior, first) {
    return others(-1).sort((a, b) => count[b] - count[a] || prior[b] - prior[a] || (a - first + N) % N - (b - first + N) % N);
  }

  function resolveFinal(s) {
    const by = others(-1).map(i => s.pending[i].targets), c = tally(by.flat());
    const prior = others(-1).map(i => s.votes.reduce((n, v) => n + v.count[i], 0));
    const ex = rankFinal(c, prior, s.first).slice(0, 2), hit = ex.filter(i => isBeast(s, i)).length;
    s.final = { by, count: c, prior, exposed: ex, hit };
    log(s, 'result', '终审开票：' + by.map((t, i) => `${nm(s, i)}→${t.map(x => nm(s, x)).join('、')}`).join('；') + '。', { cue: 'votes', by });
    ex.forEach(i => log(s, 'system', `揭穿${nm(s, i)}（${c[i]} 票）……${isBeast(s, i) ? '皮囊落地，果然是年兽！' : '是人，不是年兽。'}`, { cue: 'expose', seat: i }));
    const village = hit === 2 || (hit === 1 && s.lost === 0);
    const reason = hit === 2 ? '两只年兽都被揭穿，村民守住了这个年。'
      : hit === 1 ? (s.lost ? `只揭穿一只，而福字已丢了 ${s.lost} 枚，年兽得逞。` : '只揭穿一只，但三夜一枚福字都没丢，村民胜。')
        : '两只年兽一只都没揭穿，年兽大摇大摆出了村。';
    s.result = {
      winners: others(-1).filter(i => isBeast(s, i) !== village), side: village ? 'village' : 'beast',
      scores: others(-1).map(i => isBeast(s, i) !== village ? 1 : 0), reason
    };
    s.phase = 'over'; s.turn = -1; s.pending = {};
    log(s, 'system', `${village ? '村民' : '年兽'}胜。${reason}`, { cue: 'over' });
  }

  function viewFor(s, seat) {
    const god = seat === 'god', open = god || s.phase === 'over', me = god ? -1 : seat;
    const v = {
      seat, god, open, phase: s.phase, round: s.round, turn: s.turn, circle: s.circle, idx: s.idx,
      order: s.order.slice(), first: s.first, sealed: s.sealed, lost: s.lost, year: s.year, dream: clone(s.dream),
      interjected: s.interjected,
      seats: s.seats.map((p, i) => {
        const x = { name: p.name, persona: p.persona, human: p.human, fu: p.fu };
        if (open) { x.role = p.role; x.drunk = p.drunk; }
        return x;
      }),
      nights: s.nights.map(n => open ? clone(n) : { round: n.round, sealed: n.sealed, robbed: n.robbed, steps: n.steps }),
      votes: s.votes.map(x => { const y = clone(x); if (s.year === 'fog' && !open) y.by = null; return y; }), statements: clone(s.statements), questions: clone(s.questions),
      final: open ? clone(s.final) : null, result: open ? clone(s.result) : null, me: null, log: []
    };
    for (const e of s.log) {
      if (!(open || e.visibleTo === 'all' || e.visibleTo.includes(me))) continue;
      const x = clone(e);
      if (!open) { delete x.data.god; delete x.data.truth; delete x.visibleTo; }
      v.log.push(x);
    }
    if (me >= 0) {
      const p = s.seats[me];
      v.me = { seat: me, role: p.role, info: clone(p.info), submitted: !!s.pending[me], legal: clone(legalActions(s, me)) };
      if (p.role === 'beast') {
        v.me.mate = others(me).find(i => isBeast(s, i));
        const mp = s.phase === 'night' && s.pending[v.me.mate];
        v.me.proposal = mp && s.sealed !== v.me.mate ? { target: mp.targets.length ? mp.targets[0] : -1, cover: mp.cover } : null;
      }
    }
    return v;
  }

  const isOver = s => s.result ? clone(s.result) : null;
  /* 接管 / 离席：只改变由谁操作，不影响规则 */
  function setHuman(state, seat, on) { const s = clone(state); s.seats.forEach((p, i) => { p.human = on && i === seat; }); return s; }

  NS.game = { createGame, legalActions, applyAction, viewFor, isOver, actors, setHuman, infoText, rankFinal, hashSeed };
})(typeof window !== 'undefined' ? window : globalThis);

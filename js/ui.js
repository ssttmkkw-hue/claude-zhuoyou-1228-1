/* 渲染、输入、对局调度 */
(function (root) {
  const NS = root.NianShou, D = NS.data, G = NS.game, A = NS.ai, X = NS.extra, DL = NS.dialogue, N = D.N;
  const $ = id => document.getElementById(id);
  const ids = [...Array(N).keys()];

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = v;
      else if (k === 'value') e.value = v;
      else if (k.startsWith('--')) e.style.setProperty(k, v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    kids.flat().forEach(c => { if (c != null && c !== false) e.append(c); });
    return e;
  }
  const opts = (list, cur) => list.map(([v, t]) => { const o = h('option', { value: String(v) }, t); if (String(v) === String(cur)) o.selected = true; return o; });

  /* ---------- 设置 ---------- */
  const KEY = 'nianshou-v1';
  const cfg = { seat: -1, role: '', year: 'random', difficulty: 'normal', speed: '1', auto: false, wind: true, lines: true, medals: {}, years: {}, daily: { last: '', streak: 0 }, stats: { games: 0, village: 0, beast: 0, kk: 0, kkWin: 0, bets: 0, betHit: 0, betPts: 0, betBest: 0 } };
  try {
    const x = JSON.parse(localStorage.getItem(KEY)) || {};
    for (const k in cfg) if (typeof x[k] === typeof cfg[k] && x[k] !== null) cfg[k] = k === 'stats' ? Object.assign(cfg.stats, x[k]) : x[k];
  } catch (e) { /* 使用默认值 */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* 忽略 */ } };

  /* 存档：刷新或误关页面后接着打。只存一局，终局即清 */
  const SAVE = 'nianshou-save-2';
  function persist() {
    if (!state || ended) return;
    try { localStorage.setItem(SAVE, JSON.stringify({ state, table: A.packTable(table), human, played, sawGod, marks, bets, tips })); } catch (e) { /* 存不下就算了 */ }
  }
  function forget() { try { localStorage.removeItem(SAVE); } catch (e) { /* 忽略 */ } }
  function saved() {
    try { const x = JSON.parse(localStorage.getItem(SAVE)); return x && x.state && x.table && x.state.seats.length === N && D.years[x.state.year] ? x : null; } catch (e) { return null; }
  }

  /* ---------- 对局状态 ---------- */
  let state = null, table = null, gen = 0, timer = 0;
  let shown = -1;          // 已展示到的日志编号
  let boardState = null;   // 座位区所对应的状态，避免抢先剧透
  let paused = false, human = -1, god = false, sawGod = false, played = false, marks = {}, stick = true, ended = false, panelKey = '';
  let bets = [];           // 观战押注 [{seat, round}]
  const TIPS = 3; let tips = TIPS; // 每局锦囊数

  const vp = () => god ? 'god' : human;
  const canSee = e => god || e.visibleTo === 'all' || (human >= 0 && e.visibleTo.includes(human));
  function clearTimer() { clearTimeout(timer); timer = 0; }
  function schedule(fn, ms) { clearTimer(); const g = gen; timer = setTimeout(() => { timer = 0; if (g === gen) fn(); }, ms); }

  function newGame(seed, daily) {
    clearTimer(); gen++;
    seed = seed || Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
    human = cfg.seat; god = false; sawGod = false; played = human >= 0; marks = {}; bets = []; tips = TIPS; ended = false; panelKey = ''; lastSeal = ''; stick = true; paused = false; shown = -1;
    const seats = D.chars.map((c, i) => ({ name: c.name, persona: c.key, human: i === human }));
    const force = human >= 0 && cfg.role && !daily ? { seat: human, role: cfg.role } : null;
    state = boardState = G.createGame({ seed, seats, options: { force, year: daily ? 'random' : cfg.year } });
    table = A.createTable(seed, state.seats, cfg.difficulty);
    $('stream').replaceChildren(); $('latest').hidden = true;
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
    renderAll(); pump(false);
  }

  function resume(x) {
    clearTimer(); gen++;
    try { table = A.unpackTable(x.table); G.viewFor(x.state, x.human); } catch (e) { forget(); newGame(); return; }
    state = boardState = x.state; human = x.human; played = x.played; sawGod = x.sawGod; marks = x.marks || {}; bets = x.bets || []; tips = x.tips;
    god = false; ended = false; panelKey = ''; stick = true; paused = false; shown = state.log.length - 1;
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
    $('latest').hidden = true; rerenderStream(); renderAll(); pump(false);
  }

  /* 推进一条可见事件。single：单步模式 */
  function pump(single) {
    clearTimer();
    if (!state) return;
    if (!single && $('seatDlg').open) { schedule(() => pump(false), 150); return; } // kk 正在挑座位，牌桌等一等
    for (let guard = 0; guard < 400; guard++) {
      while (shown < state.log.length - 1) {
        const e = state.log[++shown];
        if (!canSee(e)) continue;
        append(e);
        while (shown < state.log.length - 1 && !canSee(state.log[shown + 1])) shown++;
        if (shown === state.log.length - 1) boardState = state;
        renderAll(); persist();
        if (!paused && !single) schedule(() => pump(false), dwell(e.text) * (e.data.cue === 'expose' ? 1.6 : 1));
        return;
      }
      boardState = state;
      if (G.isOver(state)) { finish(); return; }
      const a = A.nextAction(state, table);
      if (!a) { renderAll(); persist(); return; } // 等待 kk
      state = G.applyAction(state, a);
    }
  }
  function dwell(text) {
    const v = +cfg.speed;
    return v ? Math.min(3500, 900 + 45 * text.length) / v : 0;
  }
  const waiting = () => state && human >= 0 && shown === state.log.length - 1 && !G.isOver(state) &&
    G.actors(state).includes(human) && !G.actors(state).some(i => !state.seats[i].human);

  function submit(action) {
    try { state = G.applyAction(state, action); } catch (e) { const x = $('panelErr'); if (x) x.textContent = e.message; return; }
    panelKey = ''; $('panel').hidden = true; stick = true; paused = false; // 已经行动，就接着往下走
    pump(false);
  }

  function finish() {
    if (ended) { renderAll(); return; }
    ended = true; forget(); renderAll();
    const r = G.isOver(state), st = cfg.stats;
    st.games++; st[r.side]++;
    if (human >= 0) { st.kk++; if (r.winners.includes(human)) st.kkWin++; }
    if (bets.length) { const b = betResult(); st.bets++; st.betHit += b.hits; st.betPts += b.points; st.betBest = Math.max(st.betBest, b.points); }
    cfg.years[state.year] = 1;
    const day = X.dailyDate(state.seed);
    if (day && (human >= 0 || bets.length)) cfg.daily = X.dailyMark(cfg.daily, day);
    fresh = X.earned(context()).filter(k => !cfg.medals[k]); fresh.forEach(k => { cfg.medals[k] = 1; });
    save(); showResult();
    autoNext();
  }
  let fresh = []; // 本局新得的成就
  const context = () => ({ v: G.viewFor(state, 'god'), me: human, win: human >= 0 && G.isOver(state).winners.includes(human), bets: bets.length ? betResult() : null,
    early: bets.length === 2 && bets.every(b => b.round === 1), tips: TIPS - tips, difficulty: table.difficulty, years: Object.keys(cfg.years).filter(y => D.years[y]).length });
  function autoNext() {
    if (!ended || !cfg.auto || human >= 0) return;
    let left = 8;
    const tick = () => {
      const c = $('count'); if (c) c.textContent = left > 0 ? `${left} 秒后开始下一局` : '';
      if (left-- <= 0) { cfg.seat = -1; newGame(); } else schedule(tick, 1000);
    };
    tick();
  }

  /* ---------- 观战押注 ---------- */
  const betResult = () => X.scoreBet(bets, i => state.seats[i].role === 'beast');
  const betOpen = () => human < 0 && !played && !sawGod && !G.isOver(state);
  function betPanel(p) {
    const open = betOpen(), pt = X.betPoint(boardState.round);
    const btn = i => {
      const b = bets.find(x => x.seat === i);
      return h('button', { type: 'button', 'data-bet': i, disabled: !open, 'aria-pressed': String(!!b), 'aria-label': `押${shortName(i)}是年兽${b ? `，已押，押中得 ${X.betPoint(b.round)} 分` : ''}`, onclick: () => {
        if (!betOpen()) return;
        if (b) bets = bets.filter(x => x !== b); else { bets.push({ seat: i, round: boardState.round }); if (bets.length > 2) bets.shift(); }
        panelKey = ''; renderAll(); persist(); const e = p.querySelector(`[data-bet="${i}"]`); if (e) e.focus({ preventScroll: true });
      } }, shortName(i), b ? h('small', {}, X.betPoint(b.round) + '分') : null);
    };
    p.replaceChildren(h('div', { class: 'betline' }, h('b', {}, '押两只年兽'), h('span', { class: 'note' }, open ? `现在押，每中一只 ${pt} 分，全中翻倍` : sawGod ? '看过上帝视角，已封盘' : '已封盘，等着揭晓')), h('div', { class: 'bets' }, ids.map(btn)));
  }
  function overPanel(p) {
    p.replaceChildren(h('div', { class: 'row' }, h('button', { type: 'button', class: 'main', onclick: rematch }, '再来一局'), h('button', { type: 'button', onclick: () => { clearTimer(); showResult(); } }, '看结算')));
  }
  function rematch() { if (human >= 0 && cfg.seat !== human) { cfg.seat = human; cfg.role = ''; save(); } newGame(); }

  /* ---------- 渲染 ---------- */
  const char = i => D.chars.find(c => c.key === state.seats[i].persona);
  const face = i => h('span', { class: 'face', '--c': char(i).color, 'aria-hidden': 'true' }, char(i).face);
  const shortName = i => char(i).short;

  function renderAll() {
    if (!state) return;
    const v = G.viewFor(boardState, vp());
    const phase = { night: '夜晚', speech: `白天 · 第${v.circle === 1 ? '一' : '二'}圈`, vote: '贴符投票', final: '终审', over: '终局' }[v.phase];
    $('progress').replaceChildren(h('span', { class: 'dots', 'aria-hidden': 'true' }, '●'.repeat(v.round) + '○'.repeat(D.ROUNDS - v.round)), ` 第${'一二三'[v.round - 1]}${v.phase === 'night' ? '夜' : '天'} · ${phase}`);
    $('year').textContent = D.years[v.year].name; $('year').title = D.years[v.year].desc;
    $('lost').textContent = `丢福 ${v.lost}`;
    document.body.classList.toggle('night', v.phase === 'night');
    renderSeats(v); renderBoard(v); renderPanel();
    $('bPause').textContent = paused ? '继续' : '暂停';
    $('bPause').setAttribute('aria-pressed', String(paused));
    $('bView').textContent = god ? '上帝' : '悬念';
    $('bView').setAttribute('aria-pressed', String(god));
    $('bSit').textContent = human >= 0 && !ended ? '离席' : '入座';
    document.title = waiting() ? '轮到你了 · 年兽在席' : '年兽在席';
    $('bView').disabled = human >= 0 && !G.isOver(boardState);
    if (stick) { const s = $('stream'); s.scrollTop = s.scrollHeight; }
  }

  /* 众人风向：只据公开信息推算每人是年兽的可能，谁看都一样 */
  const windOf = (v, rec) => A.belief(v, -1, rec, 0.6).sus;
  let lastSeal = '';
  function renderSeats(v) {
    const rec = A.record(v), wind = cfg.wind ? windOf(v, rec) : null, focus = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.seat : null;
    const sealKey = v.sealed + '-' + v.round, stamp = v.sealed >= 0 && sealKey !== lastSeal; lastSeal = sealKey;
    $('table').replaceChildren(...ids.map(i => {
      const p = v.seats[i], cl = rec[i].role, a = (i / N) * 2 * Math.PI - Math.PI / 2, tags = [];
      if (p.role) tags.push(h('span', { class: 'tag ' + (p.role === 'beast' ? 'beast' : 'true') }, D.roles[p.role].name + (p.drunk ? '·醉' : '')));
      else if (v.me && i === human) tags.push(h('span', { class: 'tag true' }, '我是' + D.roles[v.me.role].name));
      else if (v.me && v.me.mate === i) tags.push(h('span', { class: 'tag beast' }, '同伴'));
      tags.push(h('span', { class: 'tag' }, cl ? '自称' + D.roles[cl].name : '未报身份'));
      return h('button', {
        type: 'button', class: 'seat' + (v.turn === i ? ' turn' : '') + (i === human ? ' me' : ''), 'data-seat': i,
        '--x': 50 + 34 * Math.cos(a) + '%', '--y': 50 + 41 * Math.sin(a) + '%', '--c': char(i).color,
        'aria-label': `${p.name}，${cl ? '自称' + D.roles[cl].name : '未报身份'}，${p.fu ? '福字还在' : '丢了福字'}${v.sealed === i ? '，贴着红符' : ''}`,
        onclick: () => seatDialog(i)
      }, h('span', {}, face(i), h('span', { class: 'fu' + (p.fu ? '' : ' gone') }, h('i', {}, p.fu ? '福' : '空'))),
      h('span', { class: 'nm' }, shortName(i) + (i === human ? '·kk' : '')), tags,
      wind ? h('span', { class: 'wind', '--w': Math.round(wind[i] * 100) + '%', 'aria-hidden': 'true' }) : null,
      v.sealed === i ? h('span', { class: 'seal' + (stamp ? ' stamp' : '') }, '符') : null,
      marks[i] ? h('span', { class: 'mark' }, marks[i]) : null);
    }));
    drawLines();
    if (focus != null) { const b = $('table').children[focus]; if (b) b.focus({ preventScroll: true }); }
  }

  /* 牵线：最新一句话里谁疑谁、信谁、问谁，或刚开的票谁投了谁，直接画在座位之间 */
  const SVG = 'http://www.w3.org/2000/svg';
  function links() {
    const e = state.log[shown];
    if (!e || !canSee(e)) return [];
    if (e.kind === 'say') return (e.data.claims || []).filter(c => ['suspect', 'trust', 'ask'].includes(c.k)).map(c => [e.seat, c.target, c.k]);
    return e.data.cue === 'votes' ? e.data.by.flatMap((t, i) => [].concat(t).filter(x => x >= 0).map(x => [i, x, 'suspect'])) : [];
  }
  function drawLines() {
    const box = $('table'), old = box.querySelector('.lines'); if (old) old.remove();
    const list = cfg.lines && state ? links() : [];
    if (!list.length) return;
    const o = box.getBoundingClientRect(), at = i => { const q = box.children[i].querySelector('.face').getBoundingClientRect(); return [q.left + q.width / 2 - o.left, q.top + q.height / 2 - o.top, q.width / 2 + 3]; };
    const svg = document.createElementNS(SVG, 'svg'); svg.setAttribute('class', 'lines'); svg.setAttribute('aria-hidden', 'true');
    const put = (tag, cls, attrs) => { const x = document.createElementNS(SVG, tag); x.setAttribute('class', cls); for (const k in attrs) x.setAttribute(k, attrs[k]); svg.append(x); };
    for (const [a, b, k] of list) {
      const [x1, y1, r] = at(a), [x2, y2] = at(b), d = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / d, uy = (y2 - y1) / d;
      const bend = Math.min(26, d * 0.16), cx = (x1 + x2) / 2 - uy * bend, cy = (y1 + y2) / 2 + ux * bend; // 略弯，对投的两条线才不会重叠
      const s = Math.hypot(cx - x1, cy - y1), t = Math.hypot(x2 - cx, y2 - cy), vx = (x2 - cx) / t, vy = (y2 - cy) / t, ex = x2 - vx * r, ey = y2 - vy * r;
      put('path', 'ln ' + k, { d: `M${x1 + (cx - x1) / s * r} ${y1 + (cy - y1) / s * r}Q${cx} ${cy} ${ex - vx * 7} ${ey - vy * 7}` });
      put('path', 'arrow ' + k, { d: `M${ex} ${ey}L${ex - vx * 10 - vy * 5} ${ey - vy * 10 + vx * 5}L${ex - vx * 10 + vy * 5} ${ey - vy * 10 - vx * 5}Z` });
    }
    box.append(svg);
  }

  /* 发言要点：把一段话里的声明压成小标签，扫一眼就明白 */
  function chip(c) {
    const T = c.target != null ? shortName(c.target) : '';
    const n = c.targets ? c.targets.map(shortName).join('、') : '';
    switch (c.k) {
      case 'role': return ['role', '自称' + D.roles[c.role].name];
      case 'info': return ['info', `${D.nightName[c.night]} ${n}` + (c.role === 'zao' ? (c.result ? ' 有年兽' : ' 都干净') : c.role === 'geng' ? (c.result ? ' 有人出门' : ' 没出门') : c.role === 'zhang' ? ' 恰一只' : ' 被守护')];
      case 'suspect': return ['suspect', '疑 ' + T];
      case 'trust': return ['trust', '信 ' + T];
      case 'ask': return ['ask', '问 ' + T];
      case 'drunk': return ['info', '认醉'];
      default: return null;
    }
  }
  const LAB = { 'true': '真话', wrong: '错话（醉）', lie: '谎话', view: '看法' };
  function node(e) {
    const d = e.data;
    if (e.kind === 'say') {
      return h('div', { class: 'say' + (d.aside ? ' aside' : '') + (e.seat === human ? ' mine' : ''), '--c': char(e.seat).color }, face(e.seat),
        h('div', {}, h('div', { class: 'who' }, state.seats[e.seat].name + (e.seat === human ? ' · kk' : '') + (d.aside ? '（插话）' : ''),
          god && d.truth ? h('span', { class: 'lab ' + d.truth }, LAB[d.truth]) : null),
        h('div', { class: 'txt' }, e.text), d.claims && d.claims.some(chip) ? h('div', { class: 'chips' }, d.claims.map(chip).filter(Boolean).map(([k, t]) => h('span', { class: 'chip ' + k }, t))) : null, god && d.god ? h('div', { class: 'why' }, '心里想：' + d.god) : null));
    }
    if (d.cue === 'votes') return h('div', { class: 'sys votes' }, d.by.map((t, i) => h('span', {}, `${shortName(i)} → ${(Array.isArray(t) ? t : [t]).map(x => x < 0 ? '弃票' : shortName(x)).join('、')}`)));
    if (e.visibleTo !== 'all') {
      return h('div', { class: 'secret' + (god ? ' god' : '') }, h('b', {}, god ? '暗处 · ' : '只有你知道 · '), (god && e.seat >= 0 && e.kind === 'result' ? state.seats[e.seat].name + '：' : '') + e.text,
        god && d.god ? h('div', { class: 'why' }, (e.kind === 'action' ? '心里想：' : '实情：') + d.god) : null);
    }
    const big = ['night', 'dawn', 'seal', 'vote', 'over', 'expose'].includes(d.cue);
    return h('div', { class: 'sys' + (big ? ' big' : '') + (d.robbed >= 0 ? ' bad' : '') }, e.text);
  }
  function append(e) { $('stream').append(node(e)); if (!stick) $('latest').hidden = false; }
  function rerenderStream() { $('stream').replaceChildren(...state.log.filter(e => e.id <= shown && canSee(e)).map(node)); }

  function infoShort(c) { return DL.brief(boardView, c); }
  let boardView = null;
  function renderBoard(v) {
    boardView = v;
    const rec = A.record(v), box = $('boardBody'), nights = [1, 2, 3], kids = [], wind = cfg.wind ? windOf(v, rec) : null;
    if (v.me) {
      kids.push(h('p', {}, `你是${D.roles[v.me.role].name}` + (v.me.mate != null ? `，同伴是${v.seats[v.me.mate].name}` : '') + '。' + (v.me.info.length ? '你得到的消息：' : '')));
      v.me.info.forEach(c => kids.push(h('p', { class: 'note' }, '· ' + G.infoText(v, c))));
    }
    if (v.year !== 'plain') {
      kids.push(h('p', { class: 'yearline' }, h('b', {}, D.years[v.year].name + '：'), D.years[v.year].desc));
      if (v.year === 'snow' && v.nights.length) kids.push(h('p', {}, '脚印：' + v.nights.map(n => `${D.nightName[n.round]} ${n.steps} 行`).join('，')));
      if (v.dream) kids.push(h('p', {}, `托梦：${v.dream.targets.map(shortName).join('、')}里至少有一只年兽`));
    }
    kids.push(h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, '座位'), nights.map(n => h('th', {}, D.nightName[n])), human >= 0 ? h('th', {}, '标记') : null)),
      h('tbody', {}, ids.map(i => h('tr', {},
        h('th', {}, shortName(i), h('div', { class: 'note' }, rec[i].role ? D.roles[rec[i].role].name + (rec[i].drunk ? '（认醉）' : '') : '未报'), wind ? h('div', { class: 'note' }, `风向 ${Math.round(wind[i] * 100)}%`) : null),
        nights.map(n => {
          const x = v.nights[n - 1], c = [];
          if (x && x.robbed === i) c.push(h('div', { class: 'bad' }, '丢福'));
          if (x && x.sealed === i) c.push(h('div', { class: 'bad' }, '贴符'));
          v.statements.filter(s => s.seat === i).flatMap(s => s.claims).filter(q => q.k === 'info' && q.night === n)
            .map(infoShort).filter((t, k, l) => l.indexOf(t) === k).forEach(t => c.push(h('div', {}, t)));
          return h('td', {}, c.length ? c : '—');
        }),
        human >= 0 ? h('td', {}, i === human ? '自己' : h('button', {
          type: 'button', class: 'markbtn', 'data-mark': i, 'aria-pressed': String(!!marks[i]), 'aria-label': `${shortName(i)}的标记：${marks[i] || '无'}，点按切换`,
          onclick: () => { const l = ['', '信', '疑', '醉']; marks[i] = l[(l.indexOf(marks[i] || '') + 1) % 4]; renderAll(); persist(); const b = box.querySelector(`[data-mark="${i}"]`); if (b) b.focus({ preventScroll: true }); }
        }, marks[i] || '＋')) : null))))));
    kids.push(h('p', { class: 'note' }, '表中是各人公开报出的消息，未必属实。' + (human >= 0 ? '点「＋」在信、疑、醉之间切换，只有你看得到。' : '')));
    const wb = h('input', { type: 'checkbox', id: 'windBox', onchange: e => { cfg.wind = e.target.checked; save(); renderAll(); $('windBox').focus({ preventScroll: true }); } }); wb.checked = cfg.wind;
    kids.push(h('label', { class: 'chk' }, wb, '显示众人风向'), h('p', { class: 'note' }, '风向是只凭公开发言和投票推算的可疑度，座位下的红条越长越可疑。它也会被谎话带偏。'));
    const lb = h('input', { type: 'checkbox', id: 'lineBox', onchange: e => { cfg.lines = e.target.checked; save(); renderAll(); $('lineBox').focus({ preventScroll: true }); } }); lb.checked = cfg.lines;
    kids.push(h('label', { class: 'chk' }, lb, '显示座位间的牵线'), h('p', { class: 'note' }, h('span', { class: 'key suspect' }, '红线'), '怀疑或投票，', h('span', { class: 'key trust' }, '绿线'), '信任，', h('span', { class: 'key ask' }, '金色虚线'), '质问。'));
    kids.push(h('h3', {}, '历史投票'));
    if (!v.votes.length) kids.push(h('p', { class: 'note' }, '还没有投过票。'));
    v.votes.forEach(x => {
      kids.push(h('p', { class: 'note' }, `${D.dayName[x.round]}：${x.by ? x.by.map((t, i) => `${shortName(i)}→${t < 0 ? '弃' : shortName(t)}`).join('，') : ids.filter(i => x.count[i]).map(i => `${shortName(i)} ${x.count[i]} 票`).join('，') || '全部弃票'}。${x.sealed >= 0 ? shortName(x.sealed) + '被贴符' : '无人被贴'}`));
    });
    const top = box.parentNode.scrollTop; box.replaceChildren(...kids); box.parentNode.scrollTop = top;
  }

  /* ---------- kk 的操作区 ---------- */
  function renderPanel() {
    const p = $('panel');
    if (!waiting()) {
      const kind = ended ? 'over' : human < 0 && !played ? 'bet' : '';
      const k = kind && [gen, kind, boardState.round, betOpen(), bets.map(b => b.seat)].join();
      if (kind && k === panelKey) return;
      panelKey = k; p.hidden = !kind; p.classList.remove('mini');
      if (kind) (kind === 'over' ? overPanel : betPanel)(p);
      return;
    }
    const key = [gen, human, state.log.length, state.phase].join();
    if (key === panelKey) return;
    panelKey = key; p.hidden = false; p.classList.remove('mini');
    const v = G.viewFor(state, human), spec = v.me.legal[0];
    if (spec.type === 'speak') speakPanel(p, v, spec); else pickPanel(p, v, spec);
    p.scrollTop = 0;
  }
  const autoBtn = () => h('button', { type: 'button', onclick: () => submit(A.act(state, table, human)) }, '替我决定');
  /* 锦囊：请宗师 AI 站在 kk 的位置出个主意，只填好选项，不代为提交 */
  function tipBtn(fill) {
    const note = h('p', { class: 'tip', role: 'status', hidden: true });
    const b = h('button', { type: 'button', disabled: tips <= 0, onclick: () => {
      if (tips <= 0) return;
      const a = A.advise(state, table, human); tips--; persist();
      b.textContent = `锦囊 ${tips}`; b.disabled = tips <= 0;
      note.textContent = '锦囊：' + a.reason + '。'; note.hidden = false; fill(a);
    } }, `锦囊 ${tips}`);
    return { b, note };
  }
  /* 标题可点，收起操作区以便回看对话 */
  const head = t => h('h2', {}, t, h('button', { type: 'button', class: 'fold', onclick: e => {
    const m = $('panel').classList.toggle('mini'); e.target.textContent = m ? '展开' : '收起';
  } }, '收起'));
  const errLine = () => h('div', { class: 'err', id: 'panelErr', role: 'alert' });

  function pickPanel(p, v, spec) {
    let sel = [], cover = '';
    const ab = spec.ability;
    const title = spec.type === 'vote' ? '贴符：选一人，或弃票' : spec.type === 'final' ? '终审：写下两个名字' :
      { zao: '灶婆：选两人看灶火', geng: '更夫：选两人听门轴', men: '门神：选一人守护', steal: '年兽：今夜偷谁的福字', rest: '今夜你没有事要做' }[ab];
    let hint = spec.type === 'vote' ? '得票最高、至少三票且不并列者，今夜贴红符。' : spec.type === 'final' ? '得票最高的两人会被当场揭穿。' :
      { zao: '你会得知两人中是否至少有一只年兽。', geng: '你会得知两人中当夜是否有人出门。', men: '被守的人今夜不会丢福，不能连守同一人。', rest: v.sealed === human ? '红符贴在你门上，能力失效。' : (v.me.role === 'zhang' && v.round === 1 ? '账本上的名字会在天亮前自动告诉你。' : '安心睡到天亮。') }[ab];
    if (ab === 'steal') {
      const q = v.me.proposal, mate = v.seats[v.me.mate].name;
      hint = v.sealed === v.me.mate ? `${mate}被红符镇住，今夜偷窃必定失败。` : q ? `${mate}建议：${q.target < 0 ? '今夜收手' : '偷' + v.seats[q.target].name}${q.cover ? '，自己打算自称' + D.roles[q.cover].name : ''}。最终由你决定。` : '由你决定。';
      sel = q && q.target >= 0 ? [q.target] : [-1];
    }
    const need = spec.pick || (spec.type === 'vote' ? 1 : 0), list = spec.targets.slice();
    if (spec.optional) list.push(-1);
    const go = h('button', { type: 'button', class: 'main', onclick: () => {
      if (spec.type === 'vote') submit({ type: 'vote', seat: human, target: sel[0] });
      else submit({ type: spec.type, seat: human, targets: sel.filter(x => x >= 0), cover: cover || undefined });
    } }, need ? '确认' : '睡到天亮');
    const btns = list.map(t => h('button', { type: 'button', onclick: () => {
      if (sel.includes(t)) sel = sel.filter(x => x !== t); else { sel.push(t); if (sel.length > need) sel.shift(); }
      paint();
    } }, t < 0 ? (spec.type === 'vote' ? '弃票' : '今夜收手') : v.seats[t].name + (t === human ? '（自己）' : '')));
    const paint = () => { btns.forEach((b, i) => b.setAttribute('aria-pressed', String(sel.includes(list[i])))); go.disabled = sel.length !== need; };
    paint();
    const tip = tipBtn(a => { sel = spec.type === 'vote' ? [a.target] : a.targets.length ? a.targets.slice() : [-1]; cover = a.cover || ''; paint(); });
    p.replaceChildren(...[head(title), h('p', { class: 'hint' }, hint), h('div', { class: 'picks' }, btns), tip.note, errLine(), h('div', { class: 'acts' }, go, need ? tip.b : null, need ? autoBtn() : null)]);
  }

  function speakPanel(p, v, spec) {
    const rec = A.record(v), ev = A.evidence(v, human, rec), claims = [], seatOpts = ids.filter(i => i !== human).map(i => [i, v.seats[i].name]);
    const f = { k: 'suspect', role: rec[human].role || (v.me.role === 'beast' ? 'geng' : v.me.role), t: [seatOpts[0][0], seatOpts[1][0], seatOpts[2][0]], night: v.round, result: 'true', reason: '', topic: '' };
    if (!rec[human].role) f.k = 'role';
    if (f.role === 'beast') f.role = 'geng';
    const TYPES = [['role', '报身份'], ['info', '报消息'], ['suspect', '怀疑'], ['trust', '信任'], ['ask', '质问'], ['drunk', '认醉'], ['silent', '沉默']];
    const form = h('div', {}), prev = h('div', { class: 'preview' }), listBox = h('div', {}), err = errLine();
    const seedOf = 'kk' + state.seed + state.log.length;
    const text = list => DL.compose(v, human, list, { rng: A.makeRng(seedOf), persona: null });
    const sel = (label, list, cur, fn) => h('select', { 'aria-label': label, onchange: e => { fn(e.target.value); draw(); } }, opts(list, cur));
    const build = () => {
      const t = +f.t[0];
      if (f.k === 'role') return { k: 'role', role: f.role };
      if (f.k === 'info') { const n = D.roles[f.role].pick, c = { k: 'info', role: f.role, night: +f.night, targets: f.t.slice(0, n).map(Number) }; if (n === 2) c.result = f.result === 'true'; return c; }
      if (f.k === 'suspect' || f.k === 'trust') { const e = ev.filter(x => x.k === f.k && x.target === t); const x = e.find(q => q.reason === f.reason) || e[0]; f.reason = x.reason; return { k: f.k, target: t, reason: x.reason, refs: x.refs, slots: x.slots }; }
      if (f.k === 'ask') { const q = A.askTopics(v, human, t, rec), x = q.find(o => o.topic === f.topic) || q[0]; f.topic = x.topic; return { k: 'ask', target: t, topic: x.topic, slots: x.slots }; }
      return { k: f.k };
    };
    const valid = c => c.k !== 'info' || new Set(c.targets).size === c.targets.length;
    const say = h('button', { type: 'button', class: 'main', onclick: () => {
      const list = claims.length ? claims : [build()];
      if (!list.every(valid)) { err.textContent = '不能重复选择同一人'; return; }
      const d = text(list);
      submit({ type: 'speak', seat: human, claims: list, say: d.say, tpl: d.tpl });
    } }, '');
    const add = h('button', { type: 'button', onclick: () => {
      const c = build(); err.textContent = '';
      if (!valid(c)) { err.textContent = '不能重复选择同一人'; return; }
      if (claims.some(x => JSON.stringify(x) === JSON.stringify(c))) { err.textContent = '这条已经加过了'; return; }
      if (claims.length && (c.k === 'silent' || claims[0].k === 'silent')) { err.textContent = '沉默不能与其他声明同用'; return; }
      claims.push(c); draw();
    } }, '＋ 加一条');
    function draw() {
      const c0 = [];
      if (f.k === 'role') c0.push(sel('身份', D.villagerRoles.concat('beast').map(r => [r, D.roles[r].name]), f.role, x => { f.role = x; }));
      if (f.k === 'info') {
        if (f.role === 'beast') f.role = 'geng';
        const ns = D.roles[f.role].nights.filter(n => n <= v.round); if (!ns.includes(+f.night)) f.night = ns[ns.length - 1];
        c0.push(sel('身份', D.villagerRoles.map(r => [r, D.roles[r].name]), f.role, x => { f.role = x; }), sel('哪一夜', ns.map(n => [n, D.nightName[n]]), f.night, x => { f.night = x; }));
        for (let i = 0; i < D.roles[f.role].pick; i++) c0.push(sel('对象' + (i + 1), seatOpts, f.t[i], x => { f.t[i] = +x; }));
        if (D.roles[f.role].pick === 2) c0.push(sel('结果', f.role === 'zao' ? [['true', '至少有一只年兽'], ['false', '两人都干净']] : [['true', '有人出过门'], ['false', '都没出门']], f.result, x => { f.result = x; }));
      }
      if (['suspect', 'trust', 'ask'].includes(f.k)) c0.push(sel('对象', seatOpts, f.t[0], x => { f.t[0] = +x; f.reason = ''; f.topic = ''; }));
      const cur = build(), t = +f.t[0];
      if (f.k === 'suspect' || f.k === 'trust') c0.push(sel('理由', ev.filter(x => x.k === f.k && x.target === t).map(x => x.reason).filter((x, i, l) => l.indexOf(x) === i).map(r => [r, D.reasonName[r]]), f.reason, x => { f.reason = x; }));
      if (f.k === 'ask') c0.push(sel('问题', A.askTopics(v, human, t, rec).map(x => [x.topic, D.topicName[x.topic]]), f.topic, x => { f.topic = x; }));
      const focus = document.activeElement && form.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
      form.replaceChildren(...[
        h('div', { class: 'types' }, TYPES.map(([k, n]) => h('button', { type: 'button', 'aria-label': n, 'aria-pressed': String(f.k === k), onclick: () => { f.k = k; f.reason = ''; err.textContent = ''; draw(); } }, n))),
        f.k === 'info' && v.me.info.length ? h('div', { class: 'row' }, v.me.info.map(c => h('button', { type: 'button', onclick: () => {
          f.role = c.role; f.night = c.night; c.targets.forEach((x, i) => { f.t[i] = x; }); if (c.result != null) f.result = String(c.result); draw();
        } }, '填入：' + DL.brief(v, c)))) : null,
        h('div', { class: 'row' }, c0)].filter(Boolean));
      if (focus) { const e = form.querySelector(`[aria-label="${focus}"]`); if (e) e.focus(); }
      listBox.replaceChildren(...claims.map((c, i) => h('div', { class: 'row' }, h('span', {}, `${i + 1}. ${TYPES.find(x => x[0] === c.k)[1]}${c.target != null ? '：' + v.seats[c.target].name : ''}`), h('button', { type: 'button', 'aria-label': `删去第 ${i + 1} 条`, onclick: () => { claims.splice(i, 1); draw(); } }, '删去'))));
      const list = claims.length ? claims : [cur];
      prev.textContent = (claims.length ? '将要说：' : '预览：') + (list.every(valid) ? text(list).say : '（请选择不同的人）');
      add.disabled = claims.length >= 3; say.textContent = claims.length ? `发言 ${claims.length} 条` : '就说这条';
    }
    draw();
    const tip = tipBtn(a => { claims.splice(0, claims.length, ...a.claims); err.textContent = ''; draw(); });
    p.replaceChildren(head(`轮到你发言（第${v.circle === 1 ? '一' : '二'}圈）`),
      h('p', { class: 'hint' }, spec.askers.length ? `${spec.askers.map(i => v.seats[i].name).join('、')}质问了你，必须正面回应：报身份、报消息、表态或认醉。` : '最多三条声明，不必说真话。'),
      form, listBox, tip.note, prev, err, h('div', { class: 'acts' }, say, add, tip.b, autoBtn()));
  }

  /* ---------- 座位、入座、离席 ---------- */
  function refreshView() { rerenderStream(); panelKey = ''; renderAll(); }
  function takeSeat(i) {
    human = i; god = false; played = true; marks = {}; bets = []; state = G.setHuman(state, i, true);
    boardState = shown === state.log.length - 1 ? state : G.setHuman(boardState, i, true);
    $('seatDlg').close(); stick = true; paused = false; refreshView(); pump(false);
  }
  function leaveSeat() {
    human = -1; cfg.seat = -1; save(); state = G.setHuman(state, -1, false); boardState = shown === state.log.length - 1 ? state : G.setHuman(boardState, -1, false);
    $('seatDlg').close(); refreshView(); persist(); if (!paused) pump(false);
  }
  function seatDialog(i) {
    const v = G.viewFor(boardState, vp()), d = $('seatDlg'), rec = A.record(v)[i], over = !!G.isOver(state), kids = [];
    kids.push(h('h2', {}, v.seats[i].name + (i === human ? '（kk）' : '')), h('p', { class: 'note' }, '性格：' + char(i).trait));
    if (v.seats[i].role) kids.push(h('p', {}, `真身：${D.roles[v.seats[i].role].name}${v.seats[i].drunk ? '（醉汉）' : ''}`));
    kids.push(h('p', {}, rec.role ? `自称${D.roles[rec.role].name}` : '还没报过身份'));
    rec.reports.forEach(r => kids.push(h('p', { class: 'note' }, '· ' + G.infoText(v, r.c))));
    // 恩怨：公开说过的怀疑与信任，同一对人以最后一次表态为准
    const said = {}; v.statements.forEach(s => s.claims.forEach(c => { if (c.k === 'suspect' || c.k === 'trust') said[s.seat + '-' + c.target] = c.k; }));
    const rel = (k, out) => ids.filter(j => said[out ? i + '-' + j : j + '-' + i] === k).map(shortName).join('、');
    [['怀疑', 'suspect', 1], ['信任', 'trust', 1], ['被这些人怀疑', 'suspect', 0], ['被这些人信任', 'trust', 0]].forEach(([t, k, o]) => { const l = rel(k, o); if (l) kids.push(h('p', { class: 'note' }, `${t}：${l}`)); });
    const row = h('div', { class: 'row' });
    if (!over && human < 0) {
      const go = h('button', { type: 'button', class: 'main', onclick: () => {
        if (sawGod && !go.dataset.ok) { go.dataset.ok = '1'; warn.hidden = false; go.textContent = '仍要接管'; return; }
        takeSeat(i);
      } }, '接管这个座位');
      const warn = h('p', { class: 'err', hidden: true }, '你已看过隐藏信息，这局的悬念会打折扣。');
      kids.push(warn); row.append(go);
    }
    if (!over && i === human) row.append(h('button', { type: 'button', onclick: leaveSeat }, '离席，交还给 AI'));
    if (human >= 0 && i !== human) ['信', '疑', '醉'].forEach(m => row.append(h('button', { type: 'button', 'aria-pressed': String(marks[i] === m), onclick: () => { marks[i] = marks[i] === m ? '' : m; d.close(); renderAll(); persist(); } }, '标为' + m)));
    row.append(h('button', { type: 'button', onclick: () => d.close() }, '关闭'));
    d.replaceChildren(...kids, row); d.showModal();
  }

  /* 随时入座：列出七个座位，点一个看详情并接管 */
  function sitDialog() {
    if (!state || G.isOver(state)) { openStart(); return; }
    if (human >= 0) { seatDialog(human); return; }
    const d = $('seatDlg'), rec = A.record(G.viewFor(boardState, vp()));
    d.replaceChildren(h('h2', {}, '坐哪一席？'), h('p', { class: 'note' }, '接管后你会看到这个座位的身份和消息，AI 之前说过的话都算你说的。'),
      h('div', { class: 'picks' }, ids.map(i => h('button', { type: 'button', onclick: () => { d.close(); seatDialog(i); } }, shortName(i), h('small', {}, rec[i].role ? '自称' + D.roles[rec[i].role].name : '未报身份')))),
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => { d.close(); seatDialog(Math.floor(Math.random() * N)); } }, '随便坐'), h('button', { type: 'button', onclick: () => d.close() }, '关闭')));
    d.showModal();
  }

  /* ---------- 结算 ---------- */
  function autoBox() {
    const c = h('input', { type: 'checkbox', onchange: e => { cfg.auto = e.target.checked; save(); if (ended) { if (cfg.auto) autoNext(); else { clearTimer(); const x = $('count'); if (x) x.textContent = ''; } } } });
    c.checked = cfg.auto;
    return h('label', { class: 'chk' }, c, '自动连播（全 AI 对局结束 8 秒后重开）');
  }
  function showResult() {
    const v = G.viewFor(state, 'god'), r = v.result, st = cfg.stats, d = $('result'), nm = i => v.seats[i].name;
    const kids = [h('div', { class: 'win ' + r.side }, r.side === 'village' ? '村民胜' : '年兽胜'), h('p', {}, r.reason)];
    if (human >= 0) kids.push(h('p', {}, h('strong', {}, `kk 是${D.roles[v.seats[human].role].name}${v.seats[human].drunk ? '，而且一直醉着' : ''}，${r.winners.includes(human) ? '赢了这一局！' : '这局输了。'}`)));
    if (bets.length) { const b = betResult(); kids.push(h('p', { class: 'betres' }, h('strong', {}, `你押了${bets.map(x => nm(x.seat)).join('、')}：`), b.hits === 2 ? `两只全中，得 ${b.points} 分！` : b.hits ? `中了一只，得 ${b.points} 分。` : '一只没中，下局再来。')); }
    if (fresh.length) kids.push(h('p', { class: 'betres' }, h('strong', {}, '新成就：'), fresh.map(k => X.medals.find(m => m.key === k)).map(m => `${m.name}（${m.desc}）`).join('、')));
    if (X.dailyDate(state.seed) && cfg.daily.last === X.dailyDate(state.seed)) kids.push(h('p', {}, `今日一局已完成，连打 ${cfg.daily.streak} 天。`));
    kids.push(h('h3', {}, '席间评语'), h('ul', { class: 'awards' }, X.awards(v).map(a => h('li', {}, h('b', {}, a.title), h('span', {}, `${nm(a.seat)}：${a.why}`)))));
    kids.push(h('h3', {}, '全部身份'), h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, ids.map(i => h('tr', {}, h('th', {}, nm(i)), h('td', {}, D.roles[v.seats[i].role].name + (v.seats[i].drunk ? '（醉汉）' : '')), h('td', {}, `终审 ${v.final.count[i]} 票${v.final.exposed.includes(i) ? '，被揭穿' : ''}`)))))));
    const tl = X.timeline(v), beasts = ids.filter(i => v.seats[i].role === 'beast');
    kids.push(h('h3', {}, '风向回放'), h('p', { class: 'note' }, '每天发言结束时，只凭公开信息推算的可疑度。红名是真年兽。'),
      h('div', { class: 'scroll' }, h('table', { class: 'heat' }, h('thead', {}, h('tr', {}, h('th', {}, '座位'), tl.map((_, k) => h('th', {}, D.dayName[k + 1])))),
        h('tbody', {}, ids.slice().sort((a, b) => beasts.includes(b) - beasts.includes(a) || a - b).map(i => h('tr', {}, h('th', { class: beasts.includes(i) ? 'beast' : null }, shortName(i)), tl.map(s => h('td', { '--w': Math.round(s[i] * 100) + '%' }, Math.round(s[i] * 100) + '%'))))))));
    kids.push(h('h3', {}, '每夜真相'));
    v.nights.forEach(n => {
      kids.push(h('p', {}, h('strong', {}, D.nightName[n.round] + '：'), n.note + '。' + (n.guard >= 0 ? `门神${nm(n.men)}守着${nm(n.guard)}。` : '')));
      n.infos.forEach(x => kids.push(h('p', { class: 'note' }, `· ${nm(x.seat)}（${D.roles[x.role].name}${(x.none ? v.seats[x.seat].drunk : x.drunk) ? '，醉' : ''}）` + (x.none ? '没得到消息' : `${G.infoText(v, x.info)}——${x.truth ? (x.drunk ? '醉了却蒙对' : '属实') : '醉话有误'}`))));
    });
    kids.push(h('p', { class: 'note' }, `本机战绩：共 ${st.games} 局，村民胜 ${st.village}，年兽胜 ${st.beast}；kk 参与 ${st.kk} 局，赢 ${st.kkWin} 局；押注 ${st.bets} 局，累计 ${st.betPts} 分，单局最高 ${st.betBest} 分。年景：${D.years[v.year].name}。种子：${state.seed}`));
    kids.push(autoBox(), h('p', { id: 'count', 'aria-live': 'off' }),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'main', onclick: rematch }, '再来一局'), h('button', { type: 'button', onclick: openStart }, '换座位'),
        h('button', { type: 'button', onclick: () => { clearTimer(); d.close(); if (!god) toggleGod(); } }, '上帝视角复盘'), h('button', { type: 'button', onclick: () => { clearTimer(); d.close(); } }, '回看记录'), h('button', { type: 'button', onclick: e => copy(X.report(context(), state.seed), e.target) }, '复制战报'), h('button', { type: 'button', onclick: () => { clearTimer(); openMedals(); } }, '成就簿')));
    d.oncancel = () => clearTimer(); // 按 Esc 是想回看，别到点就重开
    d.replaceChildren(...kids); if (!d.open) d.showModal(); d.scrollTop = 0;
  }
  function copy(text, b) {
    const say = t => { const was = '复制战报'; b.textContent = t; setTimeout(() => { b.textContent = was; }, 1600); };
    const old = () => { // 旧浏览器或无权限时的退路；弹窗开着，文本框要放在弹窗里才选得中
      const t = h('textarea', { class: 'offscreen', readonly: true }); t.value = text; b.parentNode.append(t); t.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* 忽略 */ } t.remove(); b.focus(); say(ok ? '已复制' : '复制失败');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => say('已复制'), old); else old();
  }
  function openMedals() {
    const d = $('help'), got = X.medals.filter(m => cfg.medals[m.key]).length;
    d.replaceChildren(h('h2', {}, `成就簿 ${got} / ${X.medals.length}`), h('ul', { class: 'medals' }, X.medals.map(m => h('li', { class: cfg.medals[m.key] ? 'got' : null }, h('b', {}, m.name), h('span', {}, m.desc), h('small', {}, cfg.medals[m.key] ? '已得' : '未得')))),
      h('p', { class: 'note' }, '只记在这台设备的浏览器里。'), h('div', { class: 'row' }, h('button', { type: 'button', class: 'main', onclick: () => d.close() }, '关闭')));
    d.showModal(); d.scrollTop = 0;
  }
  function toggleGod() {
    if (human >= 0 && !G.isOver(boardState)) return;
    god = !god; if (god) sawGod = true;
    refreshView();
  }

  /* ---------- 开局页与说明 ---------- */
  function openStart() {
    const d = $('start'), had = !!state, wasOn = had && !paused && !ended;
    clearTimer(); if (wasOn) paused = true;
    document.querySelectorAll('dialog[open]').forEach(x => x.close());
    const role = h('select', {}, opts([['', '随机身份'], ['beast', '年兽']].concat(D.villagerRoles.map(r => [r, D.roles[r].name])), cfg.role));
    const roleRow = h('label', { class: 'f' }, h('span', {}, '身份（村民仍可能是醉汉，不会提示）'), role);
    const seat = h('select', { onchange: () => { roleRow.hidden = +seat.value < 0; } }, opts([[-1, '我只观战']].concat(D.chars.map((c, i) => [i, `坐下，扮演${c.name}`])), cfg.seat));
    roleRow.hidden = +seat.value < 0;
    const diff = h('select', {}, opts(Object.keys(D.difficulties).map(k => [k, D.difficulties[k].name]), cfg.difficulty));
    const diffTip = h('span', {}), paintDiff = () => { diffTip.textContent = D.difficulties[diff.value].desc; }; diff.addEventListener('change', paintDiff); paintDiff();
    const yearTip = h('span', {}), year = h('select', { onchange: () => paintYear() }, opts([['random', '随缘（每局随机）']].concat(Object.keys(D.years).map(k => [k, D.years[k].name])), cfg.year));
    if (!year.value) year.value = 'random';
    const paintYear = () => { yearTip.textContent = year.value === 'random' ? '五种年景，每局抽一种。' : D.years[year.value].desc; };
    paintYear();
    const old = had ? null : saved();
    const seed = h('input', { type: 'text', maxlength: 40, placeholder: '留空则随机', autocomplete: 'off' });
    const go = () => { cfg.seat = +seat.value; cfg.role = role.value; cfg.year = year.value; cfg.difficulty = diff.value; save(); newGame(seed.value.trim()); };
    const today = () => { cfg.seat = +seat.value; cfg.difficulty = diff.value; save(); newGame(X.dailySeed(new Date()), true); };
    const dayDone = cfg.daily.last === X.dailyDate(X.dailySeed(new Date()));
    const tip = h('p', { class: 'note', id: 'startTip' }, ''); // 高度固定：倒计时消失时按钮不能从手指下滑走
    d.replaceChildren(h('h2', { id: 'startTitle' }, '年兽在席'), h('p', {}, '除夕守岁，七人围炉，其中两个是披着人皮的年兽。更麻烦的是，还有几位村民喝醉了，信誓旦旦地说着错话。'),
      old ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'main', id: 'resume', onclick: () => resume(old) }, `接着上一局（${D.dayName[old.state.round]}，${old.human >= 0 ? 'kk 坐' + old.state.seats[old.human].name : '观战'}）`)) : '',
      h('label', { class: 'f' }, h('span', {}, 'kk 的座位'), seat), roleRow, h('label', { class: 'f' }, h('span', {}, '年景'), year, yearTip), h('label', { class: 'f' }, h('span', {}, 'AI 难度'), diff, diffTip), h('label', { class: 'f' }, h('span', {}, '随机种子'), seed), autoBox(), tip,
      h('div', { class: 'row' }, h('button', { type: 'button', class: old ? null : 'main', onclick: go }, old ? '另开新局' : '开始'), h('button', { type: 'button', id: 'daily', onclick: today }, dayDone ? '今日一局（已完成）' : '今日一局'), h('button', { type: 'button', onclick: openHelp }, '怎么玩'), h('button', { type: 'button', onclick: openMedals }, '成就簿'),
        had ? h('button', { type: 'button', onclick: () => d.close() }, '返回本局') : null));
    d.onclose = () => { if (!state && !document.querySelector('dialog[open]')) { if (old) resume(old); else { cfg.seat = -1; newGame(); } return; } if (wasOn && paused && state && !ended) { paused = false; renderAll(); if (!timer) pump(false); } };
    d.showModal();
    if (!had && (old ? old.human < 0 : cfg.seat < 0)) { // 首次打开且无人操作时，自动开始观战
      let left = 10;
      const stop = () => { if (!state) clearTimer(); tip.textContent = ''; };
      ['pointerdown', 'keydown', 'change'].forEach(e => d.addEventListener(e, stop, { once: true }));
      const tick = () => { tip.textContent = `${left} 秒后自动${old ? '接着上一局' : '开始观战'}`; if (left-- <= 0) { if (old) resume(old); else go(); } else schedule(tick, 1000); };
      tick();
    }
  }
  function openHelp() {
    const d = $('help'), li = t => h('p', {}, t);
    d.replaceChildren(h('h2', {}, '怎么玩'),
      li('七人之中有两只年兽、五位村民，其中两位村民是醉汉（酒香年是三位）。三夜三天后终审，把两只年兽都揪出来，村民就赢。'),
      h('h3', {}, '身份'), D.villagerRoles.concat('beast').map(r => h('p', {}, h('strong', {}, D.roles[r].name + '：'), D.roles[r].desc)),
      li('醉汉看到的身份和常人一样，但得到的消息是随机的，系统不会提示。'),
      h('h3', {}, '夜晚'), li('所有人同时行动。年兽偷走一枚福字，被偷的人当夜得不到消息。算作「出门」的，只有动手的那只年兽和守人的门神。'),
      h('h3', {}, '白天'), li('发言两圈，第二圈倒序。每次说一到三条：报身份、报消息、怀疑、信任、质问、认醉，或沉默。可以说谎；被质问的人下次必须正面回应。'),
      li('前两天投票贴红符：至少三票且不并列。被贴的人当夜能力失效；若贴中年兽，当夜偷窃必定失败。没有人会出局。'),
      h('h3', {}, '终审'), li('第三天每人写两个名字，得票最高的两人被揭穿。揭穿两只，村民胜；只揭穿一只，三夜一枚福字都没丢才算村民胜，否则年兽胜；一只都没有，年兽胜。'),
      li('平票时先比前两天累计得票，再比离当日首位发言者的座位距离。'),
      h('h3', {}, '年景'), li('每局一种，对所有人公开。'), Object.keys(D.years).map(k => h('p', {}, h('strong', {}, D.years[k].name + '：'), D.years[k].desc)),
      h('h3', {}, '锦囊'), li('坐在席上时，每局有三个锦囊。打开后，宗师 AI 会站在你的位置替你想好一手并说明理由，改不改由你。它只看得到你能看到的，也会猜错。'),
      h('h3', {}, '入座'), li('开局时选座位，或在观战中点「入座」或任一座位接管。点「离席」可以把座位交还给 AI。'),
      h('h3', {}, '押注'), li('观战时可以押两只年兽。第一天押中每只 3 分，第二天 2 分，第三天 1 分，两只全中翻倍。改押按当天算分；看过上帝视角就封盘。'),
      h('h3', {}, '今日一局'), li('同一天、同一难度，人人拿到同一副牌，身份和年景都由日期决定。入座打完或押过注，就算完成当天这局。打完可以「复制战报」发给朋友，战报不会透露谁是年兽。'),
      h('h3', {}, '快捷键'), li('空格暂停或继续，右方向键单步。'),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'main', onclick: () => d.close() }, '知道了')));
    d.showModal();
  }

  /* ---------- 事件 ---------- */
  $('bPause').onclick = () => { if (!state || ended) return; paused = !paused; if (paused) { clearTimer(); renderAll(); } else pump(false); };
  $('bStep').onclick = () => { if (!state || ended) return; paused = true; pump(true); renderAll(); };
  $('bSpeed').value = cfg.speed;
  if (!$('bSpeed').value) { cfg.speed = '1'; $('bSpeed').value = '1'; }
  $('bSpeed').onchange = e => { cfg.speed = e.target.value; save(); if (state && !paused && !ended && timer) schedule(() => pump(false), dwell('')); };
  $('bNew').onclick = openStart;
  $('bSit').onclick = sitDialog;
  $('bView').onclick = () => { if (state) toggleGod(); };
  $('bBoard').onclick = () => { $('board').classList.toggle('open'); };
  $('boardClose').onclick = () => { $('board').classList.remove('open'); $('bBoard').focus(); };
  $('stream').addEventListener('scroll', () => {
    const s = $('stream'); stick = s.scrollHeight - s.scrollTop - s.clientHeight < 48; if (stick) $('latest').hidden = true;
  }, { passive: true });
  $('latest').onclick = () => { stick = true; const s = $('stream'); s.scrollTop = s.scrollHeight; $('latest').hidden = true; };
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') $('board').classList.remove('open');
    if (document.querySelector('dialog[open]') || e.repeat || e.ctrlKey || e.metaKey || e.altKey || /^(SELECT|INPUT)$/.test(e.target.tagName)) return;
    if (e.key === ' ' && e.target.tagName === 'BUTTON') return; // 空格留给按钮自己
    if (e.key === ' ') { e.preventDefault(); $('bPause').click(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); $('bStep').click(); }
  });
  window.addEventListener('resize', () => { if (stick) { const s = $('stream'); s.scrollTop = s.scrollHeight; } if (state) drawLines(); });

  NS.ui = { state: () => state, openStart };
  openStart();
})(window);

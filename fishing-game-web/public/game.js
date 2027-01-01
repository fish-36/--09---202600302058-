(() => {
  'use strict';

  const MAX_VALUE = 1000000;
  const $ = (id) => document.getElementById(id);
  const canvas = $('gameCanvas');
  const ctx = canvas.getContext('2d');
  const wrap = $('canvasWrap');

  const SPECIES = [
    { key: 'clown',  name: '小丑鱼',   hp: 1, w: 34,  h: 18, speed: 54, score: 40,   coin: 25,  color: '#ff8a4c', accent: '#fff2e0', weight: 30 },
    { key: 'tang',   name: '蓝吊鱼',   hp: 1, w: 42,  h: 22, speed: 66, score: 70,   coin: 45,  color: '#3aa8f0', accent: '#ffd45c', weight: 25 },
    { key: 'puffer', name: '河豚',     hp: 2, w: 46,  h: 36, speed: 40, score: 130,  coin: 90,  color: '#f4c95d', accent: '#b8893c', weight: 14 },
    { key: 'bream',  name: '金鲷',     hp: 2, w: 54,  h: 28, speed: 58, score: 180,  coin: 130, color: '#f7b955', accent: '#ffe6a8', weight: 13 },
    { key: 'ray',    name: '魔鬼鱼',   hp: 3, w: 72,  h: 38, speed: 44, score: 320,  coin: 240, color: '#7d8ff5', accent: '#c4d0ff', weight: 8 },
    { key: 'dragon', name: '黄金龙鱼', hp: 4, w: 86,  h: 34, speed: 72, score: 1200, coin: 900, color: '#ffd76a', accent: '#fff6d1', weight: 5, rare: true },
    { key: 'shark',  name: '鲨鱼',     hp: 5, w: 110, h: 42, speed: 38, score: 600,  coin: 450, color: '#7896ad', accent: '#dbe9f3', weight: 5 },
  ];
  const TOTAL_WEIGHT = SPECIES.reduce((sum, s) => sum + s.weight, 0);

  const SAMPLE_RANKS = [
    { name: '深海霸主', score: 18600 },
    { name: '珊瑚猎手', score: 12450 },
    { name: '黄金渔夫', score: 9320 },
    { name: '蓝鲸传说', score: 6480 },
    { name: '示例渔夫', score: 2680 },
  ];

  const ROUND_DURATION = 90; // 每局 1 分半
  const NET_CONFIG = {
    small:  { label: '小网', radius: 68,  maxCatch: 1, damage: 1, uses: Infinity, color: '#6ee7f9' },
    medium: { label: '中网', radius: 108, maxCatch: 2, damage: 2, uses: 2,       color: '#2dd4bf' },
    large:  { label: '大网', radius: 156, maxCatch: 4, damage: 4, uses: 1,       color: '#f7c95c' },
  };
  const BOMB_CATCH_PENALTY = 3;
  const BOMB_GOLD_PENALTY = 300;
  const EMPTY_NET_RATE = 0.35; // 目标空网概率约 35%
  const NET_SPEED = 740;

  const state = {
    score: 0,
    goldCoin: 0,
    catchCount: 0,
    net: 'small',
    netUses: { small: Infinity, medium: 2, large: 1 },
    schoolTriggered: false,
    schoolBannerTimer: 0,
    roundLeft: ROUND_DURATION,
    roundEnded: false,
    paused: false,
    lastTimerUi: 0,
    sound: true,
    width: 0,
    height: 0,
    dpr: 1,
    pointer: { x: 0, y: 0 },
    recoil: 0,
    fishes: [],
    hazards: [],
    hazardTimer: 0,
    flash: 0,
    nets: [],
    particles: [],
    floats: [],
    ripples: [],
    bubbles: [],
    seaweeds: [],
    apiMode: 'checking',
    lastRecord: null,
  };

  // ---------- 音效 ----------
  let audioCtx = null;
  function beep(freq, duration = 0.08, type = 'sine', volume = 0.04) {
    if (!state.sound) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(Math.max(80, freq * 0.55), audioCtx.currentTime + duration);
      gain.gain.setValueAtTime(volume, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + duration);
    } catch { /* 静音降级 */ }
  }

  // ---------- 接口层：优先后端，离线降级为同契约浏览器存档 ----------
  const LOCAL_KEY = 'fishing_game_save_json';
  const LOCAL_SEED = {
    records: [{
      recordId: 'demo-seed-001',
      playerName: '示例渔夫',
      score: 2680,
      goldCoin: 1850,
      lastPlayAt: '2026-12-26T00:00:00.000Z',
    }],
  };

  const ERRORS = {
    DUPLICATE_RECORD_ID: 40001,
    MISSING_PLAYER_NAME: 40002,
    INVALID_NUMBER: 40003,
    RECORD_NOT_FOUND: 40004,
    EXTRA_FIELD: 40005,
    INVALID_RECORD_ID: 40006,
    INVALID_PLAYER_NAME: 40007,
    INVALID_REQUEST: 40008,
  };

  function err(code, message) {
    return { ok: false, code, message, data: null };
  }

  function localStore() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LOCAL_KEY));
      if (parsed && Array.isArray(parsed.records)) return parsed;
    } catch { /* 使用种子数据 */ }
    return JSON.parse(JSON.stringify(LOCAL_SEED));
  }

  function localContract(method, pathname, body) {
    const store = localStore();
    const persist = () => localStorage.setItem(LOCAL_KEY, JSON.stringify(store));
    if (method === 'GET' && pathname.startsWith('/api/save')) {
      const id = new URLSearchParams(pathname.split('?')[1] || '').get('recordId');
      if (id !== null) {
        const found = store.records.find((r) => r.recordId === id);
        return found ? { ok: true, code: 0, message: 'ok', data: found } : err(ERRORS.RECORD_NOT_FOUND, '存档记录不存在，拒绝更新');
      }
      return { ok: true, code: 0, message: 'ok', data: store.records };
    }
    if (method === 'POST' && pathname === '/api/save') {
      const allowed = ['recordId', 'playerName', 'score', 'goldCoin'];
      const extra = Object.keys(body || {}).filter((k) => !allowed.includes(k));
      if (extra.length) return err(ERRORS.EXTRA_FIELD, `不允许的额外字段: ${extra.join(', ')}`);
      if (typeof body.recordId !== 'string' || !/^[A-Za-z0-9_-]{1,48}$/.test(body.recordId)) return err(ERRORS.INVALID_RECORD_ID, 'recordId 缺失或格式非法');
      if (typeof body.playerName !== 'string' || body.playerName.trim() === '') return err(ERRORS.MISSING_PLAYER_NAME, '缺少 playerName');
      if (body.playerName.trim().length > 24) return err(ERRORS.INVALID_PLAYER_NAME, 'playerName 长度不合法');
      for (const f of ['score', 'goldCoin']) {
        if (typeof body[f] !== 'number' || !Number.isInteger(body[f]) || body[f] < 0 || body[f] > MAX_VALUE) {
          return err(ERRORS.INVALID_NUMBER, `${f} 必须为 0 到 ${MAX_VALUE} 之间的整数`);
        }
      }
      if (store.records.some((r) => r.recordId === body.recordId)) return err(ERRORS.DUPLICATE_RECORD_ID, '存档 recordId 已存在');
      const record = {
        recordId: body.recordId,
        playerName: body.playerName.trim(),
        score: body.score,
        goldCoin: body.goldCoin,
        lastPlayAt: new Date().toISOString(),
      };
      store.records.push(record);
      persist();
      return { ok: true, code: 0, message: '存档创建成功', data: record };
    }
    if (method === 'PUT' && pathname === '/api/save') {
      const allowed = ['recordId', 'score', 'goldCoin', 'playerName'];
      const extra = Object.keys(body || {}).filter((k) => !allowed.includes(k));
      if (extra.length) return err(ERRORS.EXTRA_FIELD, `不允许的额外字段: ${extra.join(', ')}`);
      const idx = store.records.findIndex((r) => r.recordId === body?.recordId);
      if (idx === -1) return err(ERRORS.RECORD_NOT_FOUND, '存档记录不存在，拒绝更新');
      for (const f of ['score', 'goldCoin']) {
        if (body[f] !== undefined && (typeof body[f] !== 'number' || !Number.isInteger(body[f]) || body[f] < 0 || body[f] > MAX_VALUE)) {
          return err(ERRORS.INVALID_NUMBER, `${f} 必须为 0 到 ${MAX_VALUE} 之间的整数`);
        }
      }
      if (body.playerName !== undefined && (typeof body.playerName !== 'string' || body.playerName.trim() === '')) {
        return err(ERRORS.MISSING_PLAYER_NAME, '缺少 playerName');
      }
      const current = store.records[idx];
      const updated = {
        recordId: current.recordId,
        playerName: body.playerName !== undefined ? body.playerName.trim() : current.playerName,
        score: body.score !== undefined ? body.score : current.score,
        goldCoin: body.goldCoin !== undefined ? body.goldCoin : current.goldCoin,
        lastPlayAt: new Date().toISOString(),
      };
      store.records[idx] = updated;
      persist();
      return { ok: true, code: 0, message: '存档更新成功', data: updated };
    }
    return err(ERRORS.INVALID_REQUEST, '接口不存在或请求方法不支持');
  }

  async function api(method, pathname, body) {
    try {
      const res = await fetch(pathname, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = await res.json();
      setApiMode('online');
      return json;
    } catch {
      setApiMode('local');
      return localContract(method, pathname, body);
    }
  }

  function setApiMode(mode) {
    if (state.apiMode === mode) return;
    state.apiMode = mode;
    const pill = $('serverStatus');
    pill.classList.remove('connecting', 'online', 'offline');
    pill.classList.add(mode === 'online' ? 'online' : 'offline');
    $('serverStatusText').textContent = mode === 'online'
      ? '后端已连接 · 存档写入 data/save.json'
      : '浏览器存档模式 · 未检测到 Node 后端';
  }

  // ---------- 提示与结果展示 ----------
  function toast(text, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = text;
    $('toastStack').appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity .3s ease';
      setTimeout(() => el.remove(), 320);
    }, 2400);
  }

  function showResult(label, json) {
    const box = $('apiResult');
    box.hidden = false;
    box.className = 'api-result ' + (json.ok ? 'ok' : 'err');
    if (json.ok) {
      const d = json.data;
      box.innerHTML = `<b>✓ ${label} · ${json.message}</b>` +
        (d && d.recordId
          ? `<code>${d.recordId}</code> · 分数 ${d.score} · 金币 ${d.goldCoin} · ${new Date(d.lastPlayAt).toLocaleString('zh-CN')}`
          : `共 ${Array.isArray(d) ? d.length : 0} 条存档记录`);
    } else {
      box.innerHTML = `<b>✕ ${label} · 错误码 ${json.code}</b>${json.message}`;
    }
  }

  function formatTime(seconds) {
    const s = Math.ceil(Math.max(0, seconds));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  function updateTimersUi() {
    const timeEl = $('hudRoundTime');
    timeEl.textContent = formatTime(state.roundLeft);
    const low = state.roundLeft <= 15;
    timeEl.classList.toggle('low', low);
    $('roundProgressBar').style.width = (state.roundLeft / ROUND_DURATION * 100) + '%';
    document.querySelector('.round-progress').classList.toggle('low', low);
  }

  function updateHud() {
    $('hudScore').textContent = state.score.toLocaleString('zh-CN');
    $('hudGold').textContent = state.goldCoin.toLocaleString('zh-CN');
    $('hudCatch').textContent = state.catchCount;
    const left = state.netUses[state.net];
    $('hudNet').textContent = NET_CONFIG[state.net].label + (left === Infinity ? ' ∞' : ` ${left}`);
    $('snapScore').textContent = state.score.toLocaleString('zh-CN');
    $('snapGold').textContent = state.goldCoin.toLocaleString('zh-CN');
  }

  function endRound() {
    state.roundEnded = true;
    state.paused = false;
    state.schoolBannerTimer = 0;
    $('schoolBanner').hidden = true;
    syncNetButtons();
    updateHud();
    updateTimersUi();
    $('pauseOverlay').hidden = true;
    $('pauseBtn').textContent = '暂停';
    $('endScore').textContent = state.score.toLocaleString('zh-CN');
    $('endGold').textContent = state.goldCoin.toLocaleString('zh-CN');
    $('endCatch').textContent = state.catchCount;
    $('roundEndOverlay').hidden = false;
    beep(320, 0.3, 'triangle', 0.045);
    toast('本局 90 秒结束，可保存成绩后开启下一局', 'info');
  }

  function startNewRound() {
    state.score = 0;
    state.goldCoin = 0;
    state.catchCount = 0;
    state.net = 'small';
    state.netUses = { small: Infinity, medium: 2, large: 1 };
    state.schoolTriggered = false;
    state.schoolBannerTimer = 0;
    state.roundLeft = ROUND_DURATION;
    state.roundEnded = false;
    state.paused = false;
    state.hazardTimer = 0;
    state.flash = 0;
    state.fishes = [];
    state.hazards = [];
    state.nets = [];
    state.particles = [];
    state.floats = [];
    state.ripples = [];
    $('schoolBanner').hidden = true;
    syncNetButtons();
    updateHud();
    updateTimersUi();
    $('roundEndOverlay').hidden = true;
    $('pauseOverlay').hidden = true;
    $('pauseBtn').textContent = '暂停';
  }

  function renderRank() {
    const list = SAMPLE_RANKS.slice();
    if (state.lastRecord) {
      list.push({ name: state.lastRecord.playerName, score: state.lastRecord.score, me: true });
    }
    list.sort((a, b) => b.score - a.score);
    $('rankList').innerHTML = list.slice(0, 5).map((item, i) =>
      `<li class="rank-item${item.me ? ' me' : ''}"><span class="rank-no">${i + 1}</span>` +
      `<span class="rank-name">${escapeHtml(item.name)}${item.me ? '（当前存档）' : ''}</span>` +
      `<span class="rank-score">${item.score.toLocaleString('zh-CN')}</span></li>`
    ).join('');
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function makeRecordId() {
    return 'fish-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  }

  function currentInputs() {
    return {
      recordId: $('recordId').value.trim(),
      playerName: $('playerName').value.trim(),
    };
  }

  // ---------- 存档操作 ----------
  async function createSave(override) {
    const base = currentInputs();
    const payload = override || {
      recordId: base.recordId || makeRecordId(),
      playerName: base.playerName,
      score: state.score,
      goldCoin: state.goldCoin,
    };
    if (!override && !base.recordId) $('recordId').value = payload.recordId;
    const res = await api('POST', '/api/save', payload);
    showResult('新建存档 POST /api/save', res);
    if (res.ok) {
      state.lastRecord = res.data;
      $('recordId').value = res.data.recordId;
      $('playerName').value = res.data.playerName;
      beep(660, 0.14);
      toast('存档创建成功，已写入 data/save.json', 'success');
      renderRank();
    } else {
      beep(180, 0.16, 'triangle');
      toast(`${res.code} · ${res.message}`, 'error');
    }
    return res;
  }

  async function loadSave() {
    const id = currentInputs().recordId;
    if (!id) {
      showResult('读取存档 GET /api/save', err(ERRORS.INVALID_RECORD_ID, '请先填写存档 recordId'));
      toast('请先填写存档 ID', 'error');
      return;
    }
    const res = await api('GET', `/api/save?recordId=${encodeURIComponent(id)}`);
    showResult('读取存档 GET /api/save', res);
    if (res.ok) {
      state.score = res.data.score;
      state.goldCoin = res.data.goldCoin;
      state.lastRecord = res.data;
      $('playerName').value = res.data.playerName;
      updateHud();
      renderRank();
      beep(780, 0.12);
      toast(`已读取「${res.data.playerName}」的存档，进度恢复`, 'success');
    } else {
      beep(180, 0.16, 'triangle');
      toast(`${res.code} · ${res.message}`, 'error');
    }
  }

  async function updateSave() {
    const id = currentInputs().recordId;
    const res = await api('PUT', '/api/save', {
      recordId: id,
      score: state.score,
      goldCoin: state.goldCoin,
    });
    showResult('更新存档 PUT /api/save', res);
    if (res.ok) {
      state.lastRecord = res.data;
      beep(720, 0.12);
      toast('存档更新成功，分数与金币已保存', 'success');
      renderRank();
    } else {
      beep(180, 0.16, 'triangle');
      toast(`${res.code} · ${res.message}`, 'error');
    }
    return res;
  }

  async function runDemo(kind) {
    const base = currentInputs();
    const id = base.recordId || makeRecordId();
    const name = base.playerName || '演示玩家';
    let res;
    if (kind === 'missingName') {
      const saved = $('playerName').value;
      $('playerName').value = '';
      res = await createSave({ recordId: 'demo-missing-' + Date.now().toString(36), playerName: '', score: 10, goldCoin: 10 });
      $('playerName').value = saved;
    } else if (kind === 'duplicate') {
      res = await createSave({ recordId: 'demo-seed-001', playerName: name, score: 100, goldCoin: 100 });
    } else if (kind === 'badNumber') {
      res = await createSave({ recordId: 'demo-negative-' + Date.now().toString(36), playerName: name, score: 100, goldCoin: -5 });
    } else if (kind === 'notFound') {
      res = await api('PUT', '/api/save', { recordId: 'not-exist-99999', score: 100, goldCoin: 100 });
      showResult('失败路径演示 · 不存在记录', res);
      toast(`${res.code} · ${res.message}`, 'error');
    } else if (kind === 'extraField') {
      res = await api('POST', '/api/save', { recordId: 'demo-extra-' + Date.now().toString(36), playerName: name, score: 10, goldCoin: 10, debugLog: 'forbidden-field' });
      showResult('失败路径演示 · 额外字段', res);
      toast(`${res.code} · ${res.message}`, 'error');
    }
  }

  // ---------- Canvas 场景 ----------
  function resize() {
    const rect = wrap.getBoundingClientRect();
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.width = rect.width;
    state.height = rect.height;
    canvas.width = Math.round(rect.width * state.dpr);
    canvas.height = Math.round(rect.height * state.dpr);
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    state.pointer.x = state.width / 2;
    state.pointer.y = state.height * 0.35;
    initAmbient();
  }

  function initAmbient() {
    state.bubbles = Array.from({ length: 26 }, () => ({
      x: Math.random() * state.width,
      y: Math.random() * state.height,
      r: 1.5 + Math.random() * 4.5,
      v: 12 + Math.random() * 26,
      phase: Math.random() * Math.PI * 2,
    }));
    state.seaweeds = Array.from({ length: 14 }, (_, i) => ({
      x: (i + 0.35) * (state.width / 14) + Math.random() * 18,
      h: 38 + Math.random() * 76,
      w: 4 + Math.random() * 5,
      phase: Math.random() * Math.PI * 2,
      hue: 120 + Math.random() * 40,
    }));
  }

  function pickSpecies() {
    let r = Math.random() * TOTAL_WEIGHT;
    for (const s of SPECIES) {
      r -= s.weight;
      if (r <= 0) return s;
    }
    return SPECIES[0];
  }

  function spawnFish(opts = {}) {
    let spec = opts.pool ? SPECIES.filter((s) => opts.pool.includes(s.key)) : null;
    if (spec && spec.length) {
      spec = spec[Math.floor(Math.random() * spec.length)];
    } else {
      spec = pickSpecies();
    }
    const dir = opts.dir || (Math.random() < 0.5 ? 1 : -1);
    const margin = spec.w;
    const y = opts.y !== undefined ? opts.y : 80 + Math.random() * Math.max(60, state.height - 210);
    const x = opts.x !== undefined ? opts.x : (dir === 1 ? -margin : state.width + margin);
    state.fishes.push({
      spec,
      dir,
      x,
      y,
      baseY: y,
      speed: spec.speed * (0.82 + Math.random() * 0.36),
      hp: spec.hp,
      maxHp: spec.hp,
      phase: Math.random() * Math.PI * 2,
      flash: 0,
      scale: 0.88 + Math.random() * 0.24,
    });
  }

  function spawnHazard() {
    const type = Math.random() < 0.55 ? 'bomb' : 'mine';
    const dir = Math.random() < 0.5 ? 1 : -1;
    const r = type === 'bomb' ? 22 : 20;
    const y = 120 + Math.random() * Math.max(60, state.height - 270);
    state.hazards.push({
      type,
      dir,
      x: dir === 1 ? -r - 14 : state.width + r + 14,
      y,
      baseY: y,
      r,
      speed: 26 + Math.random() * 22,
      phase: Math.random() * Math.PI * 2,
      spin: 0,
    });
  }

  function hitHazard(hazard) {
    state.catchCount = Math.max(0, state.catchCount - BOMB_CATCH_PENALTY);
    state.goldCoin = Math.max(0, state.goldCoin - BOMB_GOLD_PENALTY);
    state.flash = 1;
    spawnBurst(hazard.x, hazard.y, '#ff6b52', 26);
    spawnBurst(hazard.x, hazard.y, '#ffd76a', 14);
    state.ripples.push({ x: hazard.x, y: hazard.y, r: 10, max: 125, life: 0.6 });
    addFloat(hazard.x, hazard.y - 22, `炸弹！捕获 -${BOMB_CATCH_PENALTY} · 金币 -${BOMB_GOLD_PENALTY}`, '#ff9b8e');
    beep(110, 0.34, 'sawtooth', 0.06);
    updateHud();
    toast(`撒网罩到${hazard.type === 'bomb' ? '炸弹' : '水雷'}：捕获量 -${BOMB_CATCH_PENALTY}，金币 -${BOMB_GOLD_PENALTY}`, 'error');
  }

  function triggerSchool() {
    state.schoolTriggered = true;
    state.schoolBannerTimer = 4.5;
    $('schoolBanner').hidden = false;
    const fromLeft = Math.random() < 0.5;
    const cx = fromLeft ? state.width * 0.2 : state.width * 0.8;
    const cy = state.height * 0.42;
    for (let i = 0; i < 12; i++) {
      spawnFish({
        dir: fromLeft ? 1 : -1,
        x: cx + (Math.random() - 0.5) * 110,
        y: Math.max(90, Math.min(state.height - 130, cy + (Math.random() - 0.5) * 170)),
        pool: i < 2 ? ['shark', 'dragon'] : (i < 6 ? ['ray', 'puffer', 'bream'] : ['clown', 'tang']),
      });
    }
    beep(880, 0.28, 'triangle', 0.05);
    toast('🐟 鱼群来袭！大批鱼群涌入渔场，抓紧撒网！', 'info');
  }

  function selectNet(key) {
    if (state.roundEnded) return;
    const cfg = NET_CONFIG[key];
    if (!cfg) return;
    if (state.netUses[key] <= 0) {
      toast(`${cfg.label}本局已用完`, 'error');
      return;
    }
    state.net = key;
    syncNetButtons();
    updateHud();
  }

  function syncNetButtons() {
    document.querySelectorAll('.net-btn').forEach((b) => {
      const key = b.dataset.net;
      const cfg = NET_CONFIG[key];
      const left = state.netUses[key];
      const used = left <= 0;
      b.classList.toggle('active', key === state.net);
      b.classList.toggle('used', used);
      b.disabled = used;
      const em = b.querySelector('em');
      if (em) {
        em.textContent = used ? '已用'
          : (left === Infinity ? `伤${cfg.damage} · 无限` : `伤${cfg.damage} · ${left} 次`);
      }
    });
    if (state.netUses[state.net] <= 0) {
      state.net = 'small';
      document.querySelectorAll('.net-btn').forEach((b) => b.classList.toggle('active', b.dataset.net === 'small'));
    }
  }

  function cannonBase() {
    return { x: state.width / 2, y: state.height - 30 };
  }

  function cannonAngle() {
    const base = cannonBase();
    const a = Math.atan2(state.pointer.y - base.y, state.pointer.x - base.x);
    return Math.max(-Math.PI + 0.16, Math.min(-0.16, a));
  }

  function netTarget() {
    const base = cannonBase();
    const angle = cannonAngle();
    const raw = Math.hypot(state.pointer.x - base.x, state.pointer.y - base.y);
    const dist = Math.max(90, Math.min(raw, Math.max(state.width, state.height) * 0.92));
    return { x: base.x + Math.cos(angle) * dist, y: base.y + Math.sin(angle) * dist, angle };
  }

  function castNet() {
    if (state.paused || state.roundEnded) return;
    const key = state.net;
    const cfg = NET_CONFIG[key];
    if (state.netUses[key] <= 0) return;
    if (state.netUses[key] !== Infinity) {
      state.netUses[key] -= 1;
      syncNetButtons();
    }
    const base = cannonBase();
    const target = netTarget();
    const startX = base.x + Math.cos(target.angle) * 56;
    const startY = base.y + Math.sin(target.angle) * 56;
    const distance = Math.hypot(target.x - startX, target.y - startY);
    const flightTime = Math.max(0.16, Math.min(0.55, distance / NET_SPEED));
    state.nets.push({
      x: startX,
      y: startY,
      startX,
      startY,
      targetX: target.x,
      targetY: target.y,
      angle: target.angle,
      flightTime,
      age: 0,
      landed: false,
      landedAt: 0,
      key,
      cfg,
      captured: false,
    });
    state.recoil = 1;
    beep(360, 0.12, 'sine', 0.035);
    updateHud();
  }

  function resolveNet(net) {
    net.captured = true;
    const cfg = net.cfg;
    let targets = state.fishes
      .map((f) => ({ f, d: Math.hypot(f.x - net.x, f.y - net.y) }))
      .filter((o) => o.d <= cfg.radius)
      .sort((a, b) => a.d - b.d)
      .slice(0, cfg.maxCatch);
    // 空网概率控制在约 35%：其余情况从附近吸引一条鱼入网并扣血
    if (targets.length === 0 && Math.random() >= EMPTY_NET_RATE) {
      const nearby = state.fishes
        .map((f) => ({ f, d: Math.hypot(f.x - net.x, f.y - net.y) }))
        .filter((o) => o.d <= cfg.radius * 2.8)
        .sort((a, b) => a.d - b.d);
      if (nearby.length) targets = [nearby[0]];
    }
    let gainScore = 0;
    let gainGold = 0;
    let caughtCount = 0;
    for (const { f } of targets) {
      f.hp -= cfg.damage;
      f.flash = 0.16;
      spawnBurst(f.x, f.y, '#9fe9f8', 6);
      if (f.hp <= 0) {
        gainScore += f.spec.score;
        gainGold += f.spec.coin;
        caughtCount += 1;
        spawnBurst(f.x, f.y, f.spec.rare ? '#ffe9a3' : f.spec.color, 14);
        state.ripples.push({ x: f.x, y: f.y, r: 8, max: f.spec.w * 0.9, life: 0.5 });
      } else {
        addFloat(f.x, f.y - f.spec.h * 0.7, `-${cfg.damage} 血`, '#ffe09a');
      }
    }
    state.fishes = state.fishes.filter((f) => f.hp > 0);
    state.score = Math.min(MAX_VALUE, state.score + gainScore);
    state.goldCoin = Math.min(MAX_VALUE, state.goldCoin + gainGold);
    state.catchCount += caughtCount;
    if (targets.length) {
      if (caughtCount) {
        addFloat(net.x, net.y - 14, `捕 ${caughtCount} 条 · +${gainScore} 分 +${gainGold} 金币`, '#a9f5e4');
      } else {
        addFloat(net.x, net.y - 14, `网中鱼群 -${cfg.damage} 血`, '#ffe3a8');
      }
      beep(640, 0.14, 'triangle', 0.045);
    } else {
      addFloat(net.x, net.y - 12, '空网', '#9fc4da');
    }
    for (let i = state.hazards.length - 1; i >= 0; i--) {
      const h = state.hazards[i];
      if (Math.hypot(h.x - net.x, h.y - net.y) <= cfg.radius + h.r * 0.4) {
        hitHazard(h);
        state.hazards.splice(i, 1);
      }
    }
    state.ripples.push({ x: net.x, y: net.y, r: 12, max: cfg.radius, life: 0.5 });
    updateHud();
  }

  function spawnBurst(x, y, color, count = 12) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 35 + Math.random() * 130;
      state.particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        r: 1.5 + Math.random() * 3.5,
        life: 0.45 + Math.random() * 0.4,
        max: 0.85,
        color,
      });
    }
  }

  function addFloat(x, y, text, color) {
    state.floats.push({ x, y, text, color, life: 1.15, max: 1.15 });
  }

  function update(dt, now) {
    for (const b of state.bubbles) {
      b.y -= b.v * dt;
      b.x += Math.sin(now * 0.001 + b.phase) * 8 * dt;
      if (b.y < -10) { b.y = state.height + 10; b.x = Math.random() * state.width; }
    }

    if (state.paused || state.roundEnded) return;

    state.roundLeft = Math.max(0, state.roundLeft - dt);
    if (state.roundLeft <= 0) {
      endRound();
      return;
    }

    if (state.schoolBannerTimer > 0) {
      state.schoolBannerTimer = Math.max(0, state.schoolBannerTimer - dt);
      if (state.schoolBannerTimer === 0) $('schoolBanner').hidden = true;
    }
    if (!state.schoolTriggered && state.roundLeft <= 55) triggerSchool();

    if (now - state.lastTimerUi > 80) {
      state.lastTimerUi = now;
      updateTimersUi();
    }

    state.flash = Math.max(0, state.flash - dt * 2.2);

    if (Math.random() < dt * (state.fishes.length < 11 ? 1.55 : 0.5)) spawnFish();

    state.hazardTimer += dt;
    if (state.hazardTimer > 5.5 && state.hazards.length < 2) {
      state.hazardTimer = 0;
      spawnHazard();
    }
    for (const h of state.hazards) {
      h.x += h.dir * h.speed * dt;
      h.y = h.baseY + Math.sin(now * 0.0018 + h.phase) * 12;
      h.spin += dt * (h.type === 'mine' ? 0.6 : 0.25);
    }
    state.hazards = state.hazards.filter((h) => h.x > -h.r - 40 && h.x < state.width + h.r + 40);

    for (const fish of state.fishes) {
      fish.x += fish.dir * fish.speed * dt;
      fish.y = fish.baseY + Math.sin(now * 0.002 + fish.phase) * 9;
      fish.flash = Math.max(0, fish.flash - dt);
    }
    state.fishes = state.fishes.filter((f) => f.x > -f.spec.w * 1.4 && f.x < state.width + f.spec.w * 1.4);

    state.recoil = Math.max(0, state.recoil - dt * 5);
    for (const net of state.nets) {
      net.age += dt;
      if (!net.landed) {
        const p = Math.min(1, net.age / net.flightTime);
        net.x = net.startX + (net.targetX - net.startX) * p;
        net.y = net.startY + (net.targetY - net.startY) * p - Math.sin(p * Math.PI) * 20;
        if (p >= 1) {
          net.landed = true;
          net.landedAt = net.age;
          net.x = net.targetX;
          net.y = net.targetY;
          state.ripples.push({ x: net.x, y: net.y, r: 6, max: net.cfg.radius * 0.7, life: 0.35 });
        }
      } else if (!net.captured && net.age - net.landedAt >= 0.26) {
        resolveNet(net);
      }
    }
    state.nets = state.nets.filter((n) => n.landed ? (n.age - n.landedAt < 0.85) : true);

    for (const p of state.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 90 * dt;
      p.life -= dt;
    }
    state.particles = state.particles.filter((p) => p.life > 0);

    for (const f of state.floats) { f.y -= 34 * dt; f.life -= dt; }
    state.floats = state.floats.filter((f) => f.life > 0);

    for (const r of state.ripples) { r.r += (r.max - r.r) * dt * 5; r.life -= dt; }
    state.ripples = state.ripples.filter((r) => r.life > 0);
  }

  // ---------- 绘制 ----------
  function drawBackground(now) {
    const W = state.width, H = state.height;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#0b587d');
    sky.addColorStop(0.38, '#063a5b');
    sky.addColorStop(0.78, '#03263f');
    sky.addColorStop(1, '#02192b');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    // 水面光斑
    for (let i = 0; i < 5; i++) {
      const x = ((now * 0.012 + i * 240) % (W + 320)) - 160;
      const g = ctx.createRadialGradient(x, 0, 10, x, 0, 190);
      g.addColorStop(0, 'rgba(160, 240, 255, 0.14)');
      g.addColorStop(1, 'rgba(160, 240, 255, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - 190, 0, 380, 260);
    }

    // 斜射光柱
    ctx.save();
    for (let i = 0; i < 4; i++) {
      const x = W * (0.12 + i * 0.26) + Math.sin(now * 0.0004 + i) * 24;
      const grad = ctx.createLinearGradient(x, 0, x + 120, H * 0.85);
      grad.addColorStop(0, 'rgba(154, 235, 255, 0.10)');
      grad.addColorStop(1, 'rgba(154, 235, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(x - 30, 0);
      ctx.lineTo(x + 45, 0);
      ctx.lineTo(x + 190, H * 0.9);
      ctx.lineTo(x + 70, H * 0.9);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 远景礁石
    ctx.fillStyle = 'rgba(2, 22, 38, 0.55)';
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 40) {
      const y = H - 58 - Math.sin(x * 0.009) * 22 - Math.cos(x * 0.021) * 12;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    // 海草
    for (const sw of state.seaweeds) {
      ctx.beginPath();
      ctx.moveTo(sw.x, H - 18);
      const sway = Math.sin(now * 0.0016 + sw.phase) * 14;
      ctx.quadraticCurveTo(sw.x + sway, H - sw.h * 0.55, sw.x + sway * 1.5, H - sw.h);
      ctx.strokeStyle = `hsla(${sw.hue}, 55%, 34%, 0.55)`;
      ctx.lineWidth = sw.w;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // 气泡
    for (const b of state.bubbles) {
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(180, 238, 255, 0.10)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(195, 242, 255, 0.28)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 近景珊瑚
    ctx.save();
    ctx.fillStyle = 'rgba(8, 44, 66, 0.9)';
    ctx.beginPath();
    ctx.moveTo(0, H);
    ctx.quadraticCurveTo(W * 0.18, H - 44, W * 0.36, H - 12);
    ctx.quadraticCurveTo(W * 0.62, H - 26, W * 0.82, H - 50);
    ctx.quadraticCurveTo(W * 0.94, H - 60, W, H - 16);
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawFish(fish, now) {
    const s = fish.spec;
    const w = s.w * fish.scale;
    const h = s.h * fish.scale;
    const tailSwing = Math.sin(now * 0.008 + fish.phase) * 0.28;

    ctx.save();
    ctx.translate(fish.x, fish.y);
    ctx.scale(fish.dir * fish.scale, fish.scale);

    if (s.rare) {
      const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, s.w * 0.9);
      glow.addColorStop(0, 'rgba(255, 225, 130, 0.34)');
      glow.addColorStop(1, 'rgba(255, 225, 130, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, s.w * 0.9, 0, Math.PI * 2);
      ctx.fill();
    }

    // 尾鳍
    ctx.save();
    ctx.translate(-s.w * 0.46, 0);
    ctx.rotate(tailSwing);
    ctx.fillStyle = s.accent;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-s.w * 0.34, -s.h * 0.52);
    ctx.quadraticCurveTo(-s.w * 0.2, 0, -s.w * 0.34, s.h * 0.52);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 背鳍
    ctx.fillStyle = s.accent;
    ctx.beginPath();
    ctx.moveTo(-s.w * 0.15, -s.h * 0.42);
    ctx.quadraticCurveTo(0, -s.h * 0.95, s.w * 0.22, -s.h * 0.36);
    ctx.closePath();
    ctx.fill();

    // 身体
    const bodyGrad = ctx.createLinearGradient(0, -s.h * 0.5, 0, s.h * 0.5);
    bodyGrad.addColorStop(0, fish.flash > 0 ? '#ffffff' : s.accent);
    bodyGrad.addColorStop(0.45, fish.flash > 0 ? '#ffffff' : s.color);
    bodyGrad.addColorStop(1, fish.flash > 0 ? '#e8faff' : s.color);
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.ellipse(0, 0, s.w * 0.5, s.h * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // 条纹 / 特征
    if (s.key === 'clown') {
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      for (const sx of [-0.18, 0.12]) {
        ctx.fillRect(s.w * sx, -s.h * 0.48, s.w * 0.08, s.h * 0.96);
      }
    } else if (s.key === 'puffer') {
      ctx.fillStyle = 'rgba(120,80,30,.35)';
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.arc(s.w * 0.06 * i, s.h * 0.18, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (s.key === 'shark') {
      ctx.fillStyle = '#e6f2f9';
      ctx.beginPath();
      ctx.moveTo(-s.w * 0.42, s.h * 0.06);
      ctx.lineTo(s.w * 0.4, s.h * 0.06);
      ctx.lineTo(s.w * 0.3, s.h * 0.34);
      ctx.lineTo(-s.w * 0.3, s.h * 0.3);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#7896ad';
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.moveTo(-s.w * 0.28 + i * s.w * 0.13, s.h * 0.06);
        ctx.lineTo(-s.w * 0.23 + i * s.w * 0.13, s.h * 0.19);
        ctx.lineTo(-s.w * 0.18 + i * s.w * 0.13, s.h * 0.06);
        ctx.fill();
      }
    } else if (s.key === 'ray') {
      ctx.fillStyle = 'rgba(255,255,255,.18)';
      ctx.beginPath();
      ctx.ellipse(0, -s.h * 0.1, s.w * 0.36, s.h * 0.18, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (s.key === 'dragon') {
      ctx.strokeStyle = 'rgba(255,255,255,.6)';
      ctx.lineWidth = 1.5;
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.arc(s.w * 0.05 * i, 0, s.h * 0.32, -0.8, 0.8);
        ctx.stroke();
      }
    }

    // 胸鳍
    ctx.fillStyle = 'rgba(255,255,255,.35)';
    ctx.beginPath();
    ctx.ellipse(-s.w * 0.04, s.h * 0.18, s.w * 0.14, s.h * 0.13, -0.35, 0, Math.PI * 2);
    ctx.fill();

    // 眼睛
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(s.w * 0.3, -s.h * 0.12, Math.max(2.6, s.h * 0.13), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#08273a';
    ctx.beginPath();
    ctx.arc(s.w * 0.32, -s.h * 0.12, Math.max(1.4, s.h * 0.07), 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // 受损鱼显示血条
    if (fish.hp < fish.maxHp) {
      const barW = Math.max(28, s.w * 0.5);
      const barY = fish.y - s.h * 0.85 - 6;
      ctx.fillStyle = 'rgba(2, 18, 32, 0.78)';
      ctx.fillRect(fish.x - barW / 2 - 1, barY - 1, barW + 2, 5);
      ctx.fillStyle = '#ff8575';
      ctx.fillRect(fish.x - barW / 2, barY, barW * Math.max(0, fish.hp / fish.maxHp), 3);
    }
  }

  function drawHazard(h, now) {
    const r = h.r;
    const blink = 0.55 + 0.45 * Math.sin(now * 0.012 + h.phase);
    ctx.save();
    ctx.translate(h.x, h.y);

    // 危险警示光环
    const halo = ctx.createRadialGradient(0, 0, r * 0.5, 0, 0, r * 2);
    halo.addColorStop(0, `rgba(255, 92, 74, ${0.24 * blink})`);
    halo.addColorStop(1, 'rgba(255, 92, 74, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, r * 2, 0, Math.PI * 2);
    ctx.fill();

    if (h.type === 'bomb') {
      // 引线与火花
      ctx.strokeStyle = '#d9b98a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(r * 0.35, -r * 0.78);
      ctx.quadraticCurveTo(r * 0.85, -r * 1.25, r * 0.62, -r * 1.55);
      ctx.stroke();
      ctx.fillStyle = `rgba(255, 214, 102, ${blink})`;
      ctx.beginPath();
      ctx.arc(r * 0.62, -r * 1.55, 4 + blink * 2, 0, Math.PI * 2);
      ctx.fill();

      const body = ctx.createRadialGradient(-r * 0.3, -r * 0.35, 2, 0, 0, r);
      body.addColorStop(0, '#4d5c6b');
      body.addColorStop(0.6, '#1a2531');
      body.addColorStop(1, '#09111a');
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(255, 107, 82, ${0.65 + blink * 0.35})`;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#ff6b52';
      ctx.font = 'bold 19px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', 0, 1);
    } else {
      // 水雷尖刺
      ctx.rotate(h.spin);
      ctx.strokeStyle = '#6b7b88';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.75, Math.sin(a) * r * 0.75);
        ctx.lineTo(Math.cos(a) * r * 1.32, Math.sin(a) * r * 1.32);
        ctx.stroke();
      }
      const body = ctx.createRadialGradient(-r * 0.28, -r * 0.3, 2, 0, 0, r);
      body.addColorStop(0, '#4b5c69');
      body.addColorStop(1, '#0e1a24');
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.85, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255, 92, 74, ${0.5 + blink * 0.5})`;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.32, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawNet(net, now) {
    const cfg = net.cfg;
    if (!net.landed) {
      // 从炮台飞出的收拢渔网
      ctx.save();
      ctx.translate(net.x, net.y);
      ctx.rotate(net.angle + Math.PI / 2);
      ctx.strokeStyle = cfg.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 12);
      ctx.lineTo(0, 26);
      ctx.stroke();
      const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 20);
      glow.addColorStop(0, 'rgba(255,255,255,.35)');
      glow.addColorStop(1, 'rgba(110,231,249,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(10, 52, 74, .75)';
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = cfg.color;
      ctx.lineWidth = 1.4;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(-7, i * 3);
        ctx.lineTo(7, i * 3);
        ctx.stroke();
      }
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 3, -7);
        ctx.lineTo(i * 3, 7);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }
    const since = net.age - net.landedAt;
    const open = Math.min(1, since / 0.28);
    const fade = since > 0.55 ? Math.max(0, 1 - (since - 0.55) / 0.3) : 1;
    const r = cfg.radius * (0.18 + 0.82 * (1 - (1 - open) ** 3));

    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(net.x, net.y);

    // 撒网光晕
    const glow = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 1.1);
    glow.addColorStop(0, 'rgba(255,255,255,0.02)');
    glow.addColorStop(0.75, net.captured ? 'rgba(45, 212, 191, 0.12)' : 'rgba(110, 231, 249, 0.10)');
    glow.addColorStop(1, 'rgba(110, 231, 249, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.1, 0, Math.PI * 2);
    ctx.fill();

    // 网绳经纬
    ctx.strokeStyle = cfg.color;
    ctx.lineWidth = net.key === 'large' ? 1.8 : 1.3;
    const rings = net.key === 'large' ? 5 : net.key === 'medium' ? 4 : 3;
    for (let i = 1; i <= rings; i++) {
      ctx.globalAlpha = fade * (0.28 + 0.42 * (i / rings));
      ctx.beginPath();
      ctx.arc(0, 0, r * (i / rings), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = fade * 0.48;
    const spokes = 12;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2 + now * 0.0004;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      ctx.stroke();
    }

    // 外缘绳与铅坠
    ctx.globalAlpha = fade;
    ctx.strokeStyle = cfg.color;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#e8f6ff';
    const sinkers = 10;
    for (let i = 0; i < sinkers; i++) {
      const a = (i / sinkers) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawCannon(now) {
    const base = cannonBase();
    const angle = cannonAngle();
    const recoil = state.recoil * 8;

    ctx.save();
    ctx.translate(base.x, base.y);
    ctx.rotate(angle + Math.PI / 2);
    const barrelGrad = ctx.createLinearGradient(-12, 0, 12, 0);
    barrelGrad.addColorStop(0, '#0c5f79');
    barrelGrad.addColorStop(0.45, '#6ee7f9');
    barrelGrad.addColorStop(1, '#09435c');
    ctx.fillStyle = barrelGrad;
    ctx.beginPath();
    ctx.roundRect(-11, -56 + recoil, 22, 62, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.45)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#08344a';
    ctx.beginPath();
    ctx.roundRect(-14, -60 + recoil, 28, 10, 4);
    ctx.fill();
    ctx.restore();

    const dome = ctx.createRadialGradient(base.x - 9, base.y - 9, 4, base.x, base.y, 38);
    dome.addColorStop(0, '#8ff0ff');
    dome.addColorStop(0.5, '#1587a5');
    dome.addColorStop(1, '#08405a');
    ctx.fillStyle = dome;
    ctx.beginPath();
    ctx.arc(base.x, base.y + 6, 36, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(183, 243, 255, 0.6)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = 'rgba(247, 201, 92, .9)';
    ctx.beginPath();
    ctx.arc(base.x, base.y - 2, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawAimPreview(now) {
    if (state.paused || state.roundEnded) return;
    const cfg = NET_CONFIG[state.net];
    const base = cannonBase();
    const target = netTarget();
    ctx.save();
    ctx.setLineDash([5, 9]);
    ctx.strokeStyle = cfg.color;
    ctx.globalAlpha = 0.24 + 0.06 * Math.sin(now * 0.005);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(base.x + Math.cos(target.angle) * 56, base.y + Math.sin(target.angle) * 56);
    ctx.lineTo(target.x, target.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(target.x, target.y, cfg.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.moveTo(target.x - 7, target.y);
    ctx.lineTo(target.x + 7, target.y);
    ctx.moveTo(target.x, target.y - 7);
    ctx.lineTo(target.x, target.y + 7);
    ctx.stroke();
    ctx.restore();
  }

  function drawEffects() {
    for (const r of state.ripples) {
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(180, 245, 255, ${Math.max(0, r.life) * 0.9})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    for (const p of state.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    for (const f of state.floats) {
      ctx.globalAlpha = Math.min(1, f.life / 0.4);
      ctx.font = 'bold 14px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(2, 20, 34, 0.7)';
      ctx.fillText(f.text, f.x + 1, f.y + 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;
  }

  let lastFrame = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    update(dt, now);
    drawBackground(now);
    for (const fish of state.fishes) drawFish(fish, now);
    for (const h of state.hazards) drawHazard(h, now);
    for (const net of state.nets) drawNet(net, now);
    drawCannon(now);
    drawEffects();
    drawAimPreview(now);
    if (state.flash > 0) {
      ctx.fillStyle = `rgba(255, 68, 52, ${state.flash * 0.26})`;
      ctx.fillRect(0, 0, state.width, state.height);
    }
    requestAnimationFrame(loop);
  }

  // ---------- 事件绑定 ----------
  function pointerPos(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  canvas.addEventListener('pointermove', (e) => {
    const p = pointerPos(e);
    state.pointer.x = p.x;
    state.pointer.y = p.y;
  });
  canvas.addEventListener('pointerdown', (e) => {
    const p = pointerPos(e);
    state.pointer.x = p.x;
    state.pointer.y = p.y;
    castNet();
  });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && document.activeElement.tagName !== 'INPUT') {
      e.preventDefault();
      castNet();
    }
  });

  document.querySelectorAll('.net-btn').forEach((btn) => {
    btn.addEventListener('click', () => selectNet(btn.dataset.net));
  });

  function setPaused(paused) {
    if (state.roundEnded) return;
    state.paused = paused;
    $('pauseOverlay').hidden = !paused;
    $('pauseBtn').textContent = paused ? '继续' : '暂停';
  }
  $('pauseBtn').addEventListener('click', () => setPaused(!state.paused));
  $('resumeBtn').addEventListener('click', () => setPaused(false));
  $('resetBtn').addEventListener('click', () => {
    startNewRound();
    toast('已重新开局，本局计时 90 秒', 'info');
  });
  $('nextRoundBtn').addEventListener('click', () => {
    startNewRound();
    toast('新一局开始，祝满载而归', 'success');
  });
  $('endSaveBtn').addEventListener('click', () => createSave());

  $('soundToggle').addEventListener('click', () => {
    state.sound = !state.sound;
    $('soundIcon').textContent = state.sound ? '🔊' : '🔇';
  });

  $('helpToggle').addEventListener('click', () => { $('helpModal').hidden = false; });
  $('closeHelp').addEventListener('click', () => { $('helpModal').hidden = true; });
  $('helpModal').addEventListener('click', (e) => { if (e.target === $('helpModal')) $('helpModal').hidden = true; });

  $('genIdBtn').addEventListener('click', () => { $('recordId').value = makeRecordId(); });
  $('createBtn').addEventListener('click', () => createSave());
  $('loadBtn').addEventListener('click', loadSave);
  $('updateBtn').addEventListener('click', updateSave);
  document.querySelectorAll('.demo-btn').forEach((btn) => {
    btn.addEventListener('click', () => runDemo(btn.dataset.demo));
  });

  window.addEventListener('resize', resize);

  // ---------- 初始化 ----------
  $('recordId').value = makeRecordId();
  resize();
  syncNetButtons();
  updateHud();
  updateTimersUi();
  renderRank();
  api('GET', '/api/health').then((res) => setApiMode(res.ok ? 'online' : 'local'));
  requestAnimationFrame(loop);
})();

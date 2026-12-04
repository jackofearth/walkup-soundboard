'use strict';
(() => {
  const KEY = 'walkup.v1';
  const CLIPS_CACHE = 'clips-v1';
  const shellCacheName = async () => (await caches.keys()).find((k) => k.startsWith('shell-'));
  const CODE_FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'clips.json'];
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let players = [];
  const byId = new Map();
  let st = { lineups: {}, current: 'Game 1', next: 0, names: {} };
  const buffers = new Map();
  let ctx = null, cur = null, playingId = null, wake = null;
  let offlineOK = false, loadDone = false, slow = false, started = false, silentEl = null, clipsGenerated = '';

  // ---------- state ----------
  function loadState() {
    try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.lineups) st = Object.assign(st, s); } catch (e) { /* ignore */ }
  }
  function saveState() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* ignore */ } }
  const defaultOrder = () => players.map((p) => p.id);
  // Spares (files named "EXTRA …") start on the bench, not in the default batting order.
  const defaultLineup = () => players.filter((p) => !p.extra).map((p) => p.id);
  // Cards can be renamed on this device (display name only; the song stays the same).
  function applyNames() {
    if (!st.names || typeof st.names !== 'object') st.names = {};
    for (const p of players) { p.orig = p.orig || p.name; p.name = st.names[p.id] || p.orig; }
  }
  const lineup = () => st.lineups[st.current] || [];
  function sanitize() {
    for (const k of Object.keys(st.lineups)) {
      st.lineups[k] = [...new Set(st.lineups[k])].filter((id) => byId.has(id));
    }
    if (!Object.keys(st.lineups).length) st.lineups['Game 1'] = defaultLineup();
    if (!st.lineups[st.current]) st.current = Object.keys(st.lineups)[0];
    if (!(st.next >= 0)) st.next = 0;
    saveState();
  }

  // ---------- toast ----------
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  // ---------- audio ----------
  function initAudio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    ctx.onstatechange = checkAudio;
  }
  const decode = (ab) => new Promise((res, rej) => {
    const p = ctx.decodeAudioData(ab, res, rej);
    if (p && p.catch) p.catch(rej);
  });

  async function loadOne(id) {
    const p = byId.get(id);
    const r = await fetch(p.file);
    if (!r.ok) throw new Error('fetch ' + r.status);
    buffers.set(id, await decode(await r.arrayBuffer()));
  }

  async function loadAll() {
    const lu = lineup();
    const ids = [...lu, ...defaultOrder().filter((id) => !lu.includes(id))];
    const failed = [];
    for (const id of ids) {
      try { await loadOne(id); } catch (e) { failed.push(id); }
      renderStatus();
      renderGame();
    }
    for (const id of failed) { // one retry
      try { await loadOne(id); } catch (e) { /* stays "loading" */ }
      renderStatus();
      renderGame();
    }
  }

  function stopCurrent(ramp) {
    if (!cur) return;
    const c = cur;
    cur = null;
    const t = ctx.currentTime;
    try {
      c.gain.gain.cancelScheduledValues(t);
      c.gain.gain.setValueAtTime(c.gain.gain.value, t);
      c.gain.gain.linearRampToValueAtTime(0, t + ramp);
      c.src.stop(t + ramp + 0.02);
    } catch (e) { /* already stopped */ }
  }

  const audioOK = () => !!ctx && ctx.state === 'running';
  function checkAudio() { $('#audioWarn').hidden = !started || audioOK(); }
  // Wake audio back up after a call, lock screen or app switch. Needs to run from a tap.
  async function armAudio() {
    try { if (ctx.state !== 'running') await ctx.resume(); } catch (e) { /* still asleep */ }
    if (silentEl && silentEl.paused) silentEl.play().catch(() => {});
    checkAudio();
  }

  async function play(id) {
    if (!ctx) return;
    const buf = buffers.get(id);
    if (!buf) { toast(byId.get(id).name + ' is still loading…'); return; }
    if (!audioOK()) await armAudio();
    else if (silentEl && silentEl.paused) silentEl.play().catch(() => {});
    if (!audioOK()) { toast('Audio is asleep. Tap the red bar to turn sound back on.'); return; }
    stopCurrent(0.03);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    src.connect(gain);
    gain.connect(ctx.destination);
    const me = { src, gain, id };
    src.onended = () => { if (cur === me) { cur = null; setPlaying(null); } };
    src.start();
    cur = me;
    const i = lineup().indexOf(id);
    if (i >= 0) { st.next = (i + 1) % lineup().length; saveState(); }
    setPlaying(id);
  }

  function hardStop() { stopCurrent(0.04); setPlaying(null); }
  function fadeOut() {
    if (!cur) return;
    const c = cur, t = ctx.currentTime;
    c.gain.gain.cancelScheduledValues(t);
    c.gain.gain.setValueAtTime(c.gain.gain.value, t);
    c.gain.gain.linearRampToValueAtTime(0, t + 1.5);
    c.src.stop(t + 1.55); // onended clears the highlight
  }
  function setPlaying(id) { playingId = id; renderGame(); }

  // iOS: a silent <audio> element keeps Web Audio playing even with the silent switch on.
  function silentLoop() {
    try {
      const n = 800, b = new Uint8Array(44 + n), v = new DataView(b.buffer);
      const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true);
      v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true);
      v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
      b.fill(128, 44);
      const a = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' })));
      a.loop = true; a.volume = 0.01;
      silentEl = a;
      a.play().catch(() => {});
    } catch (e) { /* ignore */ }
  }
  async function keepAwake() {
    try { if (navigator.wakeLock) wake = await navigator.wakeLock.request('screen'); } catch (e) { /* ignore */ }
  }

  // ---------- render ----------
  function renderStatus() {
    const total = players.length, ready = buffers.size, all = total > 0 && ready === total;
    const chip = $('#status'), btn = $('#startBtn');
    chip.textContent = !total ? 'No players' : !all ? ready + '/' + total + ' loading' : offlineOK ? 'All ' + total + ' ready' : 'Not saved offline yet';
    chip.classList.toggle('ok', all && offlineOK);
    // Start is locked until every clip is loaded, unless loading failed or is taking too long.
    if (all) {
      btn.disabled = false; btn.textContent = 'Tap to start';
      $('#startMsg').textContent = 'All ' + total + ' walk-ups ready' + (offlineOK ? ' · works offline' : '');
    } else if (total && (loadDone || slow)) {
      btn.disabled = false; btn.textContent = 'Start anyway';
      $('#startMsg').textContent = loadDone ? (total - ready) + ' of ' + total + ' did not load. Those pads will not play.' : 'Still loading ' + ready + '/' + total + '…';
    } else {
      btn.disabled = true; btn.textContent = total ? 'Loading ' + ready + '/' + total + '…' : 'Loading…';
      $('#startMsg').textContent = 'Getting the walk-ups ready…';
    }
  }

  function renderGame() {
    const ids = lineup();
    const nextId = ids[st.next];
    const g = $('#grid'), top = g.scrollTop;
    g.innerHTML = ids.map((id, i) => {
      const p = byId.get(id), on = id === playingId, nx = id === nextId && !on, ready = buffers.has(id);
      return '<button class="pad' + (on ? ' on' : '') + (nx ? ' next' : '') + (ready ? '' : ' loading') + '" data-id="' + esc(id) +
        '" aria-label="Play ' + esc(p.name) + ', batter ' + (i + 1) + '">' +
        '<div class="top"><span class="num">' + (i + 1) + '</span>' + (on ? '<span class="tag">PLAYING</span>' : nx ? '<span class="tag nx">NEXT</span>' : '') + '</div>' +
        '<div class="meta"><span class="nm">' + esc(p.name) + '</span><span class="sub">' + (ready ? esc(p.title || '') : 'loading…') + '</span></div></button>';
    }).join('') || '<p class="empty">No players in this lineup. Open Order to add some.</p>';
    g.scrollTop = top;
  }

  const ICON_GRIP = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.8"/><circle cx="15" cy="6" r="1.8"/><circle cx="9" cy="12" r="1.8"/><circle cx="15" cy="12" r="1.8"/><circle cx="9" cy="18" r="1.8"/><circle cx="15" cy="18" r="1.8"/></svg>';
  const ICON_EDIT = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>';
  const ICON_X = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  function renderOrder() {
    const ids = lineup();
    const bench = defaultOrder().filter((id) => !ids.includes(id));
    const chips = Object.keys(st.lineups).map((n) =>
      '<button class="lchip" data-lineup="' + esc(n) + '" aria-pressed="' + (n === st.current) + '">' + esc(n) + '</button>').join('');
    const rows = ids.map((id, i) => {
      const n = esc(byId.get(id).name);
      return '<div class="row" data-id="' + esc(id) + '">' +
        '<button class="grip" data-grip aria-label="Reorder ' + n + '. Drag, or use the up and down arrow keys.">' + ICON_GRIP + '</button>' +
        '<span class="pos">' + (i + 1) + '</span><span class="who">' + n + '</span>' +
        '<button class="ib ed" data-act="rename-card" data-id="' + esc(id) + '" aria-label="Rename ' + n + '">' + ICON_EDIT + '</button>' +
        '<button class="ib rm" data-act="remove" data-i="' + i + '" aria-label="Move ' + n + ' to bench">' + ICON_X + '</button></div>';
    }).join('');
    const benchRows = bench.map((id) => {
      const n = esc(byId.get(id).name);
      return '<div class="row bench"><span class="who">' + n + '</span><button class="ib ed" data-act="rename-card" data-id="' + esc(id) + '" aria-label="Rename ' + n + '">' + ICON_EDIT + '</button><button class="addb" data-act="add" data-id="' + esc(id) + '" aria-label="Add ' + n + ' to batting order">Add</button></div>';
    }).join('');
    $('#order').innerHTML =
      '<div class="chips">' + chips + '</div>' +
      '<div class="small"><button data-act="rename">Rename</button><button data-act="delete">Delete</button><button data-act="share">Copy share code</button><button data-act="import">Import code</button></div>' +
      '<div class="label">BATTING ORDER · ' + ids.length + '</div>' + (rows || '<p class="note">Empty. Add players from the bench.</p>') +
      '<div class="label">BENCH · ' + bench.length + '</div>' + (benchRows || '<p class="note">Everyone is in the lineup.</p>');
  }

  // ---------- drag to reorder ----------
  // Grab the handle on a row and drag it; the other rows shuffle out of the way.
  // The handle has touch-action:none so the rest of the list still scrolls normally.
  function setupDrag() {
    const box = $('#order');
    let drag = null;

    const renumber = () => box.querySelectorAll('.row[data-id]:not(.bench)').forEach((r, i) => { r.querySelector('.pos').textContent = i + 1; });

    function place() {
      if (!drag) return;
      const { row, grab } = drag;
      row.style.transform = 'none';
      for (let guard = 0; guard < 40; guard++) {
        const r = row.getBoundingClientRect();
        const centre = drag.y - grab + r.height / 2;
        const prev = row.previousElementSibling, next = row.nextElementSibling;
        if (prev && prev.matches('.row[data-id]:not(.bench)') && centre < prev.getBoundingClientRect().top + prev.offsetHeight / 2) prev.before(row);
        else if (next && next.matches('.row[data-id]:not(.bench)') && centre > next.getBoundingClientRect().top + next.offsetHeight / 2) next.after(row);
        else break;
      }
      const r = row.getBoundingClientRect();
      row.style.transform = 'translateY(' + (drag.y - grab - r.top) + 'px)';
      renumber();
    }

    function tick() {
      if (!drag) return;
      const cr = box.getBoundingClientRect(), edge = 70;
      let v = 0;
      if (drag.y < cr.top + edge) v = -Math.ceil((cr.top + edge - drag.y) / 5);
      else if (drag.y > cr.bottom - edge) v = Math.ceil((drag.y - (cr.bottom - edge)) / 5);
      if (v) { box.scrollTop += Math.max(-18, Math.min(18, v)); place(); }
      drag.raf = requestAnimationFrame(tick);
    }

    function finish(commit) {
      if (!drag) return;
      const d = drag; drag = null;
      cancelAnimationFrame(d.raf);
      d.row.classList.remove('dragging');
      d.row.style.transform = '';
      box.classList.remove('dragging-list');
      try { box.releasePointerCapture(d.pid); } catch {}
      const ids = [...box.querySelectorAll('.row[data-id]:not(.bench)')].map((r) => r.dataset.id);
      const before = lineup();
      if (commit && ids.length === before.length && ids.some((id, i) => id !== before[i])) mutate((l) => { l.splice(0, l.length, ...ids); });
      else renderOrder();
    }

    box.addEventListener('pointerdown', (e) => {
      const grip = e.target.closest('[data-grip]');
      if (!grip || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      const row = grip.closest('.row');
      const top = row.getBoundingClientRect().top;
      drag = { row, grip, pid: e.pointerId, y: e.clientY, grab: e.clientY - top, raf: 0 };
      box.setPointerCapture(e.pointerId); // capture on the list, not the row: the row moves in the DOM while dragging
      row.classList.add('dragging');
      box.classList.add('dragging-list');
      drag.raf = requestAnimationFrame(tick);
      place();
    });
    box.addEventListener('pointermove', (e) => { if (drag && e.pointerId === drag.pid) { drag.y = e.clientY; place(); } });
    box.addEventListener('pointerup', (e) => { if (drag && e.pointerId === drag.pid) finish(true); });
    box.addEventListener('pointercancel', (e) => { if (drag && e.pointerId === drag.pid) finish(false); });
    box.addEventListener('lostpointercapture', (e) => { if (drag && e.pointerId === drag.pid) finish(true); });

    // Keyboard: focus the handle, press Up or Down to move that player.
    box.addEventListener('keydown', (e) => {
      const grip = e.target.closest('[data-grip]');
      if (!grip || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const id = grip.closest('.row').dataset.id, l = lineup(), i = l.indexOf(id), j = i + (e.key === 'ArrowUp' ? -1 : 1);
      if (i < 0 || j < 0 || j >= l.length) return;
      mutate((a) => { [a[i], a[j]] = [a[j], a[i]]; });
      const g = box.querySelector('.row[data-id="' + CSS.escape(id) + '"] [data-grip]');
      if (g) g.focus();
    });
  }

  function mutate(fn) {
    const l = lineup().slice();
    fn(l);
    st.lineups[st.current] = l;
    if (st.next >= l.length) st.next = 0;
    saveState(); renderOrder(); renderGame();
  }

  // ---------- events ----------
  function setTab(name) {
    document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
    for (const t of ['game', 'order', 'music']) {
      const el = $('#tab-' + t);
      if (t === 'music') { el.classList.toggle('off', name !== 'music'); el.setAttribute('aria-hidden', String(name !== 'music')); }
      else el.hidden = name !== t;
    }
    if (name === 'order') renderOrder();
  }

  function uniqueName(base) {
    let n = base, i = 2;
    while (st.lineups[n]) n = base + ' (' + i++ + ')';
    return n;
  }

  function wire() {
    $('#startBtn').addEventListener('click', () => {
      if (ctx) ctx.resume();
      silentLoop();
      keepAwake();
      started = true;
      $('#start').classList.add('gone');
      checkAudio();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !started) return;
      armAudio();
      keepAwake();
      checkForUpdate();
    });
    $('#audioWarnBtn').addEventListener('click', armAudio);
    document.querySelectorAll('[data-refresh]').forEach((b) => b.addEventListener('click', refreshApp));
    $('#updateBtn').addEventListener('click', refreshApp);
    setInterval(checkAudio, 2000);
    document.querySelector('.tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setTab(b.dataset.tab); });
    $('#grid').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) play(b.dataset.id); });
    $('#stopBtn').addEventListener('click', hardStop);
    $('#fadeBtn').addEventListener('click', fadeOut);

    setupDrag();
    $('#order').addEventListener('click', (e) => {
      const lc = e.target.closest('[data-lineup]');
      if (lc) { st.current = lc.dataset.lineup; st.next = 0; saveState(); renderOrder(); renderGame(); return; }
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const i = Number(b.dataset.i);
      switch (b.dataset.act) {
        case 'remove': mutate((l) => { l.splice(i, 1); }); break;
        case 'add': mutate((l) => { l.push(b.dataset.id); }); break;
        case 'rename': {
          const n = (prompt('Rename lineup', st.current) || '').trim();
          if (n && n !== st.current && !st.lineups[n]) { st.lineups[n] = st.lineups[st.current]; delete st.lineups[st.current]; st.current = n; saveState(); renderOrder(); }
          break;
        }
        case 'delete':
          if (Object.keys(st.lineups).length < 2) { toast('Keep at least one lineup.'); break; }
          if (confirm('Delete lineup "' + st.current + '"?')) { delete st.lineups[st.current]; st.current = Object.keys(st.lineups)[0]; st.next = 0; saveState(); renderOrder(); renderGame(); }
          break;
        case 'rename-card': {
          const p = byId.get(b.dataset.id);
          if (!p) break;
          const v = prompt('Name for this card (leave blank to restore "' + p.orig + '")', p.name);
          if (v === null) break;
          const nm = v.trim().slice(0, 40);
          if (!nm || nm === p.orig) delete st.names[p.id]; else st.names[p.id] = nm;
          applyNames(); saveState(); renderOrder(); renderGame();
          break;
        }
        case 'share': {
          const nm = {}; for (const id of lineup()) if (st.names[id]) nm[id] = st.names[id];
          const code = 'walkup1|' + st.current + '|' + lineup().join(',') + (Object.keys(nm).length ? '|' + encodeURIComponent(JSON.stringify(nm)) : '');
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(() => toast('Share code copied'), () => prompt('Copy this code', code));
          else prompt('Copy this code', code);
          break;
        }
        case 'import': {
          const code = (prompt('Paste a share code') || '').trim();
          const parts = code.split('|');
          if (parts[0] !== 'walkup1' || parts.length < 3) { if (code) toast('That is not a valid share code.'); break; }
          const ids = parts[2].split(',').filter((id) => byId.has(id));
          const n = uniqueName(parts[1] || 'Imported');
          if (parts[3]) { try { const nm = JSON.parse(decodeURIComponent(parts[3])); for (const id of ids) if (typeof nm[id] === 'string' && nm[id].trim()) st.names[id] = nm[id].trim().slice(0, 40); } catch { /* ignore bad names */ } }
          applyNames();
          st.lineups[n] = ids; st.current = n; st.next = 0; saveState(); renderOrder(); renderGame();
          toast('Imported "' + n + '"');
          break;
        }
      }
    });
    $('#resetBtn').addEventListener('click', () => {
      if (!confirm('Reset "' + st.current + '" to the default order (everyone except spares, standard order)?')) return;
      st.lineups[st.current] = defaultLineup(); st.next = 0; saveState(); renderOrder(); renderGame();
    });
    $('#saveAsBtn').addEventListener('click', () => {
      const n = (prompt('Name for the new lineup', uniqueName('Game')) || '').trim();
      if (!n) return;
      const name = uniqueName(n);
      st.lineups[name] = lineup().slice(); st.current = name; st.next = 0; saveState(); renderOrder(); renderGame();
    });
  }

  // ---------- boot ----------
  async function boot() {
    loadState();
    wire();
    initAudio();
    setTimeout(() => { slow = true; renderStatus(); }, 12000);
    if ('serviceWorker' in navigator) {
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register('sw.js').catch(() => {});
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController) return; // first install, nothing to update
        $('#updateBtn').textContent = 'App updated. Tap to reload.';
        $('#updateBar').hidden = false;
      });
    }
    try {
      const r = await fetch('clips.json');
      const data = await r.json();
      players = data.players || [];
      clipsGenerated = data.generated || '';
    } catch (e) {
      $('#startMsg').textContent = 'Could not load the player list. Open once with a connection.';
      return;
    }
    players.forEach((p) => byId.set(p.id, p));
    sanitize();
    applyNames();
    renderStatus(); renderGame(); renderOrder();
    await loadAll();
    loadDone = true;
    renderStatus();
    cacheForOffline();
    checkForUpdate();
  }

  // Copy any clip that is not saved yet into the offline cache (and drop clips no longer in use).
  async function cacheClipList(list, prune) {
    const c = await caches.open(CLIPS_CACHE);
    for (const p of list) { if (!(await c.match(p.file))) await c.add(p.file); }
    if (!prune) return; // only prune from a list known to be the newest
    const keep = new Set(list.map((p) => new URL(p.file, location.href).href));
    for (const k of await c.keys()) if (!keep.has(k.url)) await c.delete(k);
  }
  async function cacheForOffline() {
    if (!('serviceWorker' in navigator) || !window.caches) return;
    try {
      await navigator.serviceWorker.ready;
      await cacheClipList(players);
      offlineOK = true;
      renderStatus();
    } catch (e) { /* stays online-only until next visit */ }
  }

  // Ask the server (bypassing every cache) whether the songs changed since this copy loaded.
  async function checkForUpdate() {
    if (!navigator.onLine || !clipsGenerated) return;
    try {
      const r = await fetch('clips.json?fresh=' + Date.now(), { cache: 'no-store' });
      const j = await r.json();
      if (j.generated && j.generated !== clipsGenerated) $('#updateBar').hidden = false;
    } catch (e) { /* offline or blocked: ignore */ }
  }

  // Pull the newest app files and songs straight from the server, then reload.
  async function refreshApp() {
    if (cur) { toast('A song is playing. Stop it first, then refresh.'); return; }
    if (!navigator.onLine) { toast('Offline. Running the saved version.'); return; }
    toast('Updating…');
    try {
      const shell = await caches.open(await shellCacheName());
      const stamp = Date.now();
      let fresh = null;
      await Promise.all(CODE_FILES.map(async (u) => {
        const r = await fetch(u + (u.includes('?') ? '&' : '?') + 'fresh=' + stamp, { cache: 'no-store' });
        if (!r.ok) throw new Error(u);
        if (u === 'clips.json') fresh = await r.clone().json();
        await shell.put(u, r);
      }));
      if (fresh && fresh.players) await cacheClipList(fresh.players, true); // songs saved before the reload
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    } catch (e) { toast('Could not reach the server. Keeping the saved version.'); return; }
    location.reload();
  }

  boot();
})();

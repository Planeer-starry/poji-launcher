/* Poji World TV — curated public live channels played through a local HLS proxy.
 * Channels are sourced from public stream indexes / official HLS endpoints and
 * were tested for reachability; they can change or be geo-restricted at any time.
 */
(function () {
  'use strict';

  const S = {
    channels: [], current: null, playing: false, loading: false, error: '',
    query: '', country: '', hls: null, attempt: 0, attemptList: [], custom: false,
    pendingPlay: false,
  };
  let uiBound = false;
  const $id = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function toastSafe(msg, type) { try { if (typeof window.toast === 'function') window.toast(msg, type); } catch (_) {} }
  function proxyUrl(url) { return '/api/tv/proxy?url=' + encodeURIComponent(url); }
  function isHlsUrl(url) { return /\.m3u8(?:$|[?#])/i.test(url || ''); }
  function isDirectMedia(url) { return /\.(mp4|webm|ogv|mov|mp3|aac)(?:$|[?#])/i.test(url || ''); }

  async function loadCatalog() {
    try {
      const res = await fetch('/assets/tv/channels.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      S.channels = Array.isArray(data.channels) ? data.channels.filter((c) => c && c.id && Array.isArray(c.urls) && c.urls.length) : [];
      S.error = '';
    } catch (err) {
      S.channels = [];
      S.error = '频道目录加载失败：' + (err && err.message ? err.message : err);
    }
    renderCountryOptions();
    renderList();
    updateNow();
  }

  function countryList() {
    const map = new Map();
    S.channels.forEach((c) => {
      const key = c.country || c.country_name || '??';
      if (!map.has(key)) map.set(key, { code: key, name: c.country_name || key, flag: c.flag || '🌐', count: 0 });
      map.get(key).count += 1;
    });
    return [...map.values()].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'zh-Hans-CN'));
  }
  function renderCountryOptions() {
    const sel = $id('tvCountry');
    if (!sel) return;
    const prev = S.country;
    sel.innerHTML = '<option value="">全部国家 / 地区</option>' + countryList().map((c) => `<option value="${esc(c.code)}">${esc(c.flag)} ${esc(c.name)}（${c.count}）</option>`).join('');
    sel.value = prev && countryList().some((c) => c.code === prev) ? prev : '';
    S.country = sel.value;
  }
  function filteredChannels() {
    const q = S.query.trim().toLowerCase();
    return S.channels.filter((c) => {
      if (S.country && (c.country || c.country_name) !== S.country) return false;
      if (!q) return true;
      const hay = [c.name, c.country_name, c.country, c.category, c.language, ...(c.aliases || [])].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }
  function renderList() {
    const wrap = $id('tvList');
    if (!wrap) return;
    const list = filteredChannels();
    const count = $id('tvCount');
    if (count) count.textContent = `${list.length} / ${S.channels.length} 个频道${S.country ? ' · ' + (countryList().find((c) => c.code === S.country)?.name || '') : ''}`;
    if (!S.channels.length) {
      wrap.innerHTML = `<div class="tv-empty">${esc(S.error || '频道目录为空')}。可以检查网络，或在下方粘贴自己的 HLS / MP4 地址。</div>`;
      return;
    }
    if (!list.length) {
      wrap.innerHTML = '<div class="tv-empty">没有匹配的频道，换个关键词或国家试试。</div>';
      return;
    }
    wrap.innerHTML = list.map((c) => `<button type="button" class="tv-card${S.current && S.current.id === c.id ? ' is-active' : ''}" data-tv-id="${esc(c.id)}" title="${esc(c.name)}">
      <span class="tv-card-flag">${esc(c.flag || '🌐')}</span>
      <span class="tv-card-text"><strong>${esc(c.name)}</strong><small>${esc(c.country_name || c.country || '')} · ${esc(c.category || '综合')}</small></span>
      <span class="tv-card-live" aria-hidden="true"></span>
    </button>`).join('');
    wrap.querySelectorAll('[data-tv-id]').forEach((btn) => btn.addEventListener('click', () => {
      const ch = S.channels.find((c) => c.id === btn.dataset.tvId);
      if (ch) playChannel(ch);
    }));
  }
  function updateNow() {
    const cur = S.current;
    const name = $id('tvNowName'), meta = $id('tvNowMeta'), overlay = $id('tvOverlay');
    if (name) name.textContent = cur ? cur.name : '未选择频道';
    if (meta) meta.textContent = cur ? `${cur.flag || '🌐'} ${cur.country_name || cur.country || ''} · ${cur.category || '综合'}${cur.custom ? ' · 自定义流' : ''}${S.playing ? ' · 直播中' : S.loading ? ' · 连接中…' : S.error ? ' · 连接失败' : ''}` : '从下方选择国家/频道，或粘贴一个 HLS / MP4 地址';
    const prev = $id('tvPrev'), next = $id('tvNext'), reload = $id('tvReload');
    [prev, next, reload].forEach((b) => { if (b) b.disabled = !cur; });
    if (overlay) {
      if (!cur) { overlay.hidden = false; overlay.innerHTML = '<span>选择一个频道，或粘贴自定义直播地址</span>'; }
      else if (S.error) { overlay.hidden = false; overlay.innerHTML = `<span>${esc(S.error)}</span><button type="button" class="soft-button" data-tv-retry>重试 / 换下一个源</button>`; }
      else if (S.loading) { overlay.hidden = false; overlay.innerHTML = '<span class="tv-spinner"></span><span>正在连接直播源…</span>'; }
      else if (!S.playing && S.pendingPlay) { overlay.hidden = false; overlay.innerHTML = '<span>浏览器暂时阻止了自动播放</span><button type="button" class="soft-button" data-tv-retry>点击播放</button>'; }
      else overlay.hidden = true;
      overlay.querySelector('[data-tv-retry]')?.addEventListener('click', () => { if (S.error) retry(); else { S.pendingPlay = false; attemptPlay(); } });
    }
  }
  function destroyPlayer() {
    if (S.hls) { try { S.hls.destroy(); } catch (_) {} S.hls = null; }
    const video = $id('tvVideo');
    if (video) {
      try { video.pause(); } catch (_) {}
      video.removeAttribute('src');
      try { video.load(); } catch (_) {}
    }
    S.playing = false; S.loading = false; S.pendingPlay = false;
  }
  function stop() {
    destroyPlayer();
    S.error = '';
    S.current = null; S.custom = false; S.attempt = 0; S.attemptList = []; S.pendingPlay = false;
    renderList();
    updateNow(); updatePlayState();
  }
  function attemptPlay() {
    const video = $id('tvVideo');
    if (!video) return;
    video.muted = false;
    const p = video.play();
    if (p && p.catch) p.catch(() => {
      S.playing = false; S.pendingPlay = true;
      updateNow(); updatePlayState();
    });
  }
  function updatePlayState() {
    const cur = S.current;
    const prev = $id('tvPrev'), next = $id('tvNext'), reload = $id('tvReload');
    [prev, next, reload].forEach((b) => { if (b) b.disabled = !cur; });
    const empty = $id('tvEmptyState'); if (empty) empty.hidden = !!cur;
    const video = $id('tvVideo'); if (video) video.hidden = !cur;
  }
  function fail(message) {
    S.loading = false; S.playing = false; S.error = message || '直播源连接失败'; S.pendingPlay = false;
    updateNow(); updatePlayState();
  }
  function retry() {
    if (!S.current) return;
    S.attempt = 0; S.attemptList = S.current.urls ? S.current.urls.slice() : [];
    S.error = ''; loadNextAttempt();
  }
  function loadNextAttempt() {
    const video = $id('tvVideo');
    if (!video) return;
    destroyPlayer();
    S.loading = true; S.error = ''; S.pendingPlay = false;
    updateNow();
    if (S.hls) { try { S.hls.destroy(); } catch (_) {} S.hls = null; }
    if (!S.attemptList.length) { fail('这个频道暂时连不上，换一个频道或稍后再试'); return; }
    const url = S.attemptList[S.attempt];
    S.attempt += 1;
    const custom = !!S.custom;
    if (isDirectMedia(url)) {
      video.hidden = false;
      video.src = custom ? url : url;
      video.onerror = () => { if (S.attempt < S.attemptList.length) loadNextAttempt(); else fail('直播源加载失败，可能暂时失效或受地区限制'); };
      video.oncanplay = () => { S.loading = false; S.error = ''; updateNow(); };
      video.onplaying = () => { S.playing = true; S.loading = false; S.pendingPlay = false; updateNow(); updatePlayState(); };
      video.onpause = () => { S.playing = false; updateNow(); updatePlayState(); };
      attemptPlay();
      return;
    }
    const Hls = window.Hls;
    if (Hls && Hls.isSupported()) {
      try {
        const hls = new Hls({
          enableWorker: true, lowLatencyMode: false, backBufferLength: 30, maxBufferLength: 26,
          manifestLoadingTimeOut: 20000, levelLoadingTimeOut: 20000, fragLoadingTimeOut: 30000,
          manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 2, fragLoadingMaxRetry: 2,
        });
        S.hls = hls;
        let mediaRecovered = false;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (S.hls !== hls) return;
          S.loading = false; S.error = ''; updateNow();
          attemptPlay();
        });
        hls.on(Hls.Events.ERROR, (evt, data) => {
          if (S.hls !== hls) return;
          if (!data || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecovered) {
            mediaRecovered = true;
            try { hls.recoverMediaError(); return; } catch (_) {}
          }
          try { hls.destroy(); } catch (_) {}
          S.hls = null;
          if (S.attempt < S.attemptList.length) loadNextAttempt();
          else fail('直播源连接失败（可能暂时失效、被地区限制，或需要登录）');
        });
        hls.on(Hls.Events.FRAG_BUFFERED, () => { if (S.hls === hls && S.loading) { S.loading = false; updateNow(); } });
        hls.loadSource(proxyUrl(url));
        hls.attachMedia(video);
        video.hidden = false;
        video.onplaying = () => { S.playing = true; S.loading = false; S.pendingPlay = false; updateNow(); updatePlayState(); };
        video.onpause = () => { S.playing = false; updateNow(); updatePlayState(); };
      } catch (err) {
        if (S.attempt < S.attemptList.length) loadNextAttempt(); else fail('播放器初始化失败：' + (err && err.message ? err.message : err));
      }
      return;
    }
    // Safari / native HLS fallback
    if (video.canPlayType && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.hidden = false;
      video.src = proxyUrl(url);
      video.onerror = () => { if (S.attempt < S.attemptList.length) loadNextAttempt(); else fail('直播源加载失败'); };
      video.onplaying = () => { S.playing = true; S.loading = false; S.pendingPlay = false; updateNow(); updatePlayState(); };
      video.onpause = () => { S.playing = false; updateNow(); updatePlayState(); };
      attemptPlay();
      return;
    }
    fail('当前浏览器不支持 HLS 播放，请使用新版 Edge / Chrome');
  }
  function playChannel(channel, opts) {
    if (!channel) return;
    S.current = channel; S.custom = !!channel.custom; S.error = ''; S.attempt = 0; S.attemptList = (channel.urls || []).slice();
    S.pendingPlay = true;
    renderList(); updatePlayState(); updateNow();
    loadNextAttempt();
    const video = $id('tvVideo');
    if (opts && opts.autoplay === false && video) { /* still load; user can press play */ }
  }
  function findChannel(action) {
    const q = [action && action.name, action && action.id, action && action.country].filter(Boolean).join(' ').trim();
    if (!q) return null;
    const low = q.toLowerCase();
    const id = String(action.id || '').toLowerCase();
    if (id) { const byId = S.channels.find((c) => c.id.toLowerCase() === id); if (byId) return byId; }
    const name = String(action.name || '').toLowerCase();
    if (name) {
      const exact = S.channels.find((c) => c.name.toLowerCase() === name || (c.aliases || []).some((a) => String(a).toLowerCase() === name));
      if (exact) return exact;
      const partial = S.channels.find((c) => c.name.toLowerCase().includes(name) || (c.aliases || []).some((a) => String(a).toLowerCase().includes(name)));
      if (partial) return partial;
    }
    const country = String(action.country || '').toLowerCase();
    if (country) {
      const byCountry = S.channels.find((c) => String(c.country || '').toLowerCase() === country || String(c.country_name || '').toLowerCase().includes(country));
      if (byCountry) return byCountry;
    }
    const any = S.channels.find((c) => c.name.toLowerCase().includes(low) || (c.aliases || []).some((a) => low.includes(String(a).toLowerCase()) || String(a).toLowerCase().includes(low)));
    return any || null;
  }
  function currentList() { return filteredChannels().length ? filteredChannels() : S.channels; }
  function step(delta) {
    const list = currentList().length ? currentList() : S.channels;
    if (!list.length) return;
    let idx = S.current ? list.findIndex((c) => c.id === S.current.id) : -1;
    if (idx < 0) idx = delta > 0 ? -1 : 0;
    const next = list[(idx + delta + list.length) % list.length];
    if (next) playChannel(next);
  }
  async function ensureChannels() {
    if (S.channels.length) return;
    await loadCatalog();
  }
  async function applyAction(action) {
    const kind = String(action && action.action || '');
    await ensureChannels();
    if (kind === 'tune') {
      const ch = findChannel(action);
      if (ch) { playChannel(ch); return true; }
      toastSafe('没有找到对应频道，试试频道列表里的名称', 'error');
      return false;
    }
    if (kind === 'next') { step(1); return true; }
    if (kind === 'prev') { step(-1); return true; }
    if (kind === 'play') {
      if (!S.current) { if (S.channels.length) playChannel(S.channels[0]); return true; }
      attemptPlay(); return true;
    }
    if (kind === 'pause') {
      const video = $id('tvVideo'); if (video) video.pause();
      S.playing = false; S.pendingPlay = false; updateNow(); updatePlayState(); return true;
    }
    return false;
  }
  function getState() {
    const cur = S.current;
    return {
      loaded: S.channels.length > 0,
      count: S.channels.length,
      current: cur ? { id: cur.id, name: cur.name, country: cur.country, country_name: cur.country_name, flag: cur.flag, category: cur.category } : null,
      playing: !!S.playing,
      loading: !!S.loading,
      error: S.error || '',
      custom: !!S.custom,
    };
  }
  function playCustom() {
    const input = $id('tvCustomUrl');
    const url = (input && input.value.trim()) || '';
    if (!/^https?:\/\//i.test(url)) { toastSafe('请输入以 http(s):// 开头的 HLS（.m3u8）或 MP4 地址', 'error'); return; }
    playChannel({ id: 'custom', name: '自定义直播流', country: '', country_name: '自定义', flag: '🛰️', category: '自定义', urls: [url], aliases: [], custom: true });
  }
  function bindUI() {
    if (uiBound) return; uiBound = true;
    $id('tvSearch')?.addEventListener('input', (e) => { S.query = e.target.value || ''; renderList(); });
    $id('tvCountry')?.addEventListener('change', (e) => { S.country = e.target.value || ''; renderList(); });
    $id('tvPrev')?.addEventListener('click', () => step(-1));
    $id('tvNext')?.addEventListener('click', () => step(1));
    $id('tvReload')?.addEventListener('click', () => retry());
    $id('tvCustomPlay')?.addEventListener('click', playCustom);
    $id('tvCustomUrl')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); playCustom(); } });
    const video = $id('tvVideo');
    if (video) {
      video.addEventListener('playing', () => { S.playing = true; S.loading = false; S.pendingPlay = false; S.error = ''; updateNow(); updatePlayState(); });
      video.addEventListener('pause', () => { S.playing = false; updateNow(); updatePlayState(); });
      video.addEventListener('error', () => { if (S.current && S.attempt >= S.attemptList.length) fail('视频源加载失败'); });
    }
    S.attemptList = [];
    loadCatalog();
  }
  function init() { bindUI(); }
  function refresh() { updateNow(); updatePlayState(); if (S.current && !S.playing && !S.loading) updateNow(); }

  window.PojiTv = { init, refresh, getState, applyAction, stop, retry, playCustom, tune: (q) => applyAction({ action: 'tune', name: q }), _state: S };
})();

/* World Radio — search + play public internet radio stations.
 * Curated local directory (static/assets/radio/stations.json) + live search
 * through the local /api/radio/search endpoint (Radio Browser index).
 * Audio streams are played directly by <audio>; no audio proxy is needed.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const API = '/api/radio/search';
  const CATALOG_URL = '/assets/radio/stations.json';
  const QUICK_TAGS = ['news', 'jazz', 'classical', 'rock', 'electronic', 'ambient', 'indie', 'world', 'folk'];
  const S = {
    catalog: null,
    countries: [],
    tags: [],
    stations: [],
    current: null,
    playing: false,
    loading: false,
    error: '',
    notice: '',
    query: '',
    country: '',
    tag: '',
    source: '',
    interpreted: {},
    pendingPlay: false,
    initialized: false,
    loadingCatalog: null,
    requestId: 0,
    playToken: 0,
    mediaSource: null,
    sourceBuffer: null,
    objectUrl: null,
    abortController: null,
    mseReady: null,
    mse: false,
    retried: false,
  };
  let audio = null;
  let loadTimer = null;
  let bound = false;

  function toastSafe(msg, type) { try { if (typeof window.toast === 'function') window.toast(msg, type); } catch (_) {} }
  function flagFor(code) {
    const c = String(code || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(c)) return '📻';
    return String.fromCodePoint(0x1F1E6 + c.charCodeAt(0) - 65, 0x1F1E6 + c.charCodeAt(1) - 65);
  }
  function tagLabel(id) {
    const found = S.tags.find((t) => t.id === id);
    return found ? (found.label || found.id) : String(id || '');
  }
  function stationTags(st) {
    return (st.tags || []).map((t) => tagLabel(t)).filter(Boolean).slice(0, 4);
  }
  function statusText() {
    if (S.error) return S.error;
    if (S.loading) return '正在连接电台…';
    if (S.playing) return '正在播放（直播流）';
    if (S.current) return '已暂停 · 点播放继续';
    return '搜索并选择一个电台，或点“精选”看本地推荐';
  }

  async function loadCatalog() {
    if (S.catalog) return S.catalog;
    if (S.loadingCatalog) return S.loadingCatalog;
    S.loadingCatalog = (async () => {
      try {
        const res = await fetch(CATALOG_URL, { cache: 'no-store' });
        const data = await res.json();
        S.catalog = data || {};
        S.countries = Array.isArray(data.countries) ? data.countries : [];
        S.tags = Array.isArray(data.tags) ? data.tags : [];
      } catch (error) {
        S.catalog = { stations: [], countries: [], tags: [] };
        S.countries = []; S.tags = [];
        S.notice = '本地电台目录加载失败，可尝试重新打开小组件。';
      }
      renderFilters();
      return S.catalog;
    })();
    try { return await S.loadingCatalog; } finally { S.loadingCatalog = null; }
  }

  function renderFilters() {
    const cs = $('radioCountry');
    if (cs) {
      const current = cs.value || S.country;
      cs.innerHTML = '<option value="">全部国家 / 地区</option>' + S.countries.map((c) =>
        `<option value="${esc(c.code)}">${esc(c.flag || flagFor(c.code))} ${esc(c.name_zh || c.name || c.code)}</option>`).join('');
      cs.value = S.countries.some((c) => c.code === current) ? current : '';
    }
    const ts = $('radioTag');
    if (ts) {
      const current = ts.value || S.tag;
      ts.innerHTML = '<option value="">全部类型</option>' + S.tags.map((t) =>
        `<option value="${esc(t.id)}">${esc(t.label || t.id)}</option>`).join('');
      ts.value = S.tags.some((t) => t.id === current) ? current : '';
    }
    const chips = $('radioTagChips');
    if (chips) {
      chips.innerHTML = QUICK_TAGS.filter((id) => S.tags.some((t) => t.id === id)).map((id) =>
        `<button type="button" class="radio-chip${S.tag === id ? ' is-active' : ''}" data-radio-tag="${esc(id)}">${esc(tagLabel(id))}</button>`).join('');
    }
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function localFallback() {
    const local = (S.catalog && S.catalog.stations) || [];
    const q = S.query.trim().toLowerCase();
    const country = S.country.trim().toUpperCase();
    const tag = S.tag.trim().toLowerCase();
    const rows = local.filter((st) => {
      const hay = [st.name, ...(st.aliases || []), ...(st.tags || []), st.country, st.country_name].join(' ').toLowerCase();
      if (q && !hay.includes(q)) return false;
      if (country && String(st.country || '').toUpperCase() !== country) return false;
      if (tag && !(st.tags || []).includes(tag)) return false;
      return true;
    }).map((st) => {
      const countryMeta = S.countries.find((c) => c.code === String(st.country || '').toUpperCase()) || {};
      return {
        ...st,
        country_name: countryMeta.name_zh || countryMeta.name || st.country,
        flag: countryMeta.flag || flagFor(st.country),
        source: 'local',
      };
    });
    S.stations = rows;
    S.source = rows.length ? 'local-fallback' : 'empty';
    S.notice = rows.length ? '在线搜索暂不可用，显示本地电台匹配。' : '没有找到匹配的本地电台，换个关键词试试。';
    S.interpreted = {};
  }

  async function searchStations(opts) {
    const o = opts || {};
    await loadCatalog();
    if (o.query !== undefined) S.query = String(o.query || '').trim();
    if (o.country !== undefined) S.country = String(o.country || '').trim();
    if (o.tag !== undefined) S.tag = String(o.tag || '').trim();
    const autoplay = !!o.autoplay;
    const requestId = ++S.requestId;
    clearLoadTimer();
    // A new search cancels a station that is still connecting; an already
    // playing stream keeps playing until a new result is explicitly started.
    if (S.current && !S.playing) {
      resetAudioSrc();
      S.current = null;
    }
    S.loading = true;
    S.error = '';
    S.notice = '';
    S.initialized = true;
    S.pendingPlay = false;
    syncInputs();
    renderFilters();
    renderList();
    updateUI();
    const params = new URLSearchParams();
    if (S.query) params.set('q', S.query);
    if (S.country) params.set('country', S.country);
    if (S.tag) params.set('tag', S.tag);
    params.set('limit', '24');
    try {
      const res = await fetch(`${API}?${params.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (requestId !== S.requestId) return;
      if (!data || !data.ok) throw new Error((data && data.error) || '搜索失败');
      S.stations = Array.isArray(data.stations) ? data.stations : [];
      S.source = data.source || '';
      S.notice = data.notice || '';
      S.interpreted = data.interpreted || {};
      if (!S.stations.length && S.catalog) localFallback();
      if (autoplay) {
        if (S.stations.length) { await playStation(S.stations[0]); }
        else { S.error = '没有找到可播放的电台，换个关键词试试'; }
      }
    } catch (error) {
      if (requestId !== S.requestId) return;
      localFallback();
      if (autoplay && S.stations.length) await playStation(S.stations[0]);
      if (!S.stations.length) S.error = '电台搜索失败：' + String((error && error.message) || error).slice(0, 80);
    } finally {
      if (requestId === S.requestId) {
        S.loading = false;
        renderFilters();
        renderList();
        updateUI();
      }
    }
  }

  function syncInputs() {
    const q = $('radioSearchInput'); if (q && q.value !== S.query) q.value = S.query;
    const c = $('radioCountry'); if (c && c.value !== S.country) c.value = S.country;
    const t = $('radioTag'); if (t && t.value !== S.tag) t.value = S.tag;
  }

  function clearLoadTimer() {
    if (loadTimer) { clearTimeout(loadTimer); loadTimer = null; }
  }

  function mseMime(station) {
    if (!window.MediaSource || typeof MediaSource.isTypeSupported !== 'function') return '';
    const codec = String((station && station.codec) || '').toUpperCase();
    let mime = '';
    if (codec === 'MP3') mime = 'audio/mpeg';
    else if (codec === 'AAC' || codec === 'AAC+') mime = 'audio/aac';
    if (mime && MediaSource.isTypeSupported(mime)) return mime;
    return '';
  }

  function cleanupMse() {
    try { if (S.abortController) S.abortController.abort(); } catch (_) {}
    S.abortController = null;
    S.mediaSource = null;
    S.sourceBuffer = null;
    S.mseReady = null;
    S.mse = false;
    if (S.objectUrl) {
      try { URL.revokeObjectURL(S.objectUrl); } catch (_) {}
      S.objectUrl = null;
    }
  }

  function resetAudioSrc() {
    clearLoadTimer();
    cleanupMse();
    if (!audio) return;
    try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (_) {}
  }

  function waitBufferEvent(sb, name) {
    return new Promise((resolve, reject) => {
      const done = () => { cleanup(); resolve(); };
      const fail = () => { cleanup(); reject(new Error('source buffer error')); };
      const cleanup = () => {
        sb.removeEventListener('updateend', done);
        sb.removeEventListener('error', fail);
      };
      sb.addEventListener('updateend', done, { once: true });
      sb.addEventListener('error', fail, { once: true });
    });
  }

  async function appendMseChunk(chunk, token) {
    const sb = S.sourceBuffer;
    const ms = S.mediaSource;
    if (!sb || !ms || ms.readyState !== 'open' || token !== S.playToken) return;
    if (sb.updating) await waitBufferEvent(sb, 'updateend').catch(() => {});
    if (token !== S.playToken || !S.sourceBuffer || S.mediaSource !== ms || ms.readyState !== 'open') return;
    try {
      sb.appendBuffer(chunk);
      await waitBufferEvent(sb, 'updateend');
    } catch (error) {
      if (error && error.name === 'QuotaExceededError') {
        try {
          const start = Math.max(0, (audio ? audio.currentTime : 0) - 5);
          if (sb.buffered.length) {
            sb.remove(0, Math.min(start, sb.buffered.end(0)));
            await waitBufferEvent(sb, 'updateend');
          }
          sb.appendBuffer(chunk);
          await waitBufferEvent(sb, 'updateend');
        } catch (_) { /* keep playing buffered audio */ }
      } else {
        throw error;
      }
    }
  }

  function startNative(station, token) {
    clearLoadTimer();
    try {
      audio.pause();
      audio.volume = Number($('radioVolume')?.value || 85) / 100;
      // Same-origin streaming proxy: works even when the browser itself cannot
      // reach foreign stations directly (proxy/VPN/cert/mixed-content setups).
      audio.src = '/api/radio/stream?url=' + encodeURIComponent(station.url);
      audio.load();
    } catch (_) {}
    loadTimer = setTimeout(() => {
      if (token === S.playToken && S.current === station && !S.playing && S.loading) {
        markPlayError('连接超时：这个电台在当前网络下可能无法播放，换一个或重连');
      }
    }, 15000);
    const p = audio.play();
    if (p && p.catch) p.catch((error) => { if (token === S.playToken) handlePlayRejection(error); });
  }

  function startMse(station, mime, token) {
    clearLoadTimer();
    let ms;
    try { ms = new MediaSource(); } catch (_) { startNative(station, token); return; }
    S.mediaSource = ms;
    S.mse = true;
    S.objectUrl = URL.createObjectURL(ms);
    S.mseReady = new Promise((resolve, reject) => {
      ms.addEventListener('sourceopen', () => {
        if (token !== S.playToken) { reject(new Error('cancelled')); return; }
        try {
          const sb = ms.addSourceBuffer(mime);
          S.sourceBuffer = sb;
          resolve(sb);
        } catch (error) { reject(error); }
      }, { once: true });
      ms.addEventListener('error', () => reject(new Error('MediaSource error')), { once: true });
    });
    try {
      audio.pause();
      audio.volume = Number($('radioVolume')?.value || 85) / 100;
      audio.src = S.objectUrl;
      audio.load();
    } catch (_) {}
    loadTimer = setTimeout(() => {
      if (token === S.playToken && S.current === station && !S.playing && S.loading) {
        cleanupMse();
        markPlayError('连接超时：这个电台在当前网络下可能无法播放，换一个或重连');
      }
    }, 15000);
    const p = audio.play();
    if (p && p.catch) p.catch((error) => {
      if (token !== S.playToken) return;
      if (error && error.name === 'NotAllowedError') handlePlayRejection(error);
    });
    (async () => {
      try {
        await S.mseReady;
      } catch (_) {
        if (token !== S.playToken) return;
        cleanupMse();
        // Fall back to the native <audio> path if MSE is unavailable for this stream.
        if (S.current === station) startNative(station, token);
        return;
      }
      if (token !== S.playToken) return;
      const ctrl = new AbortController();
      S.abortController = ctrl;
      try {
        const res = await fetch('/api/radio/stream?url=' + encodeURIComponent(station.url), { signal: ctrl.signal, cache: 'no-store' });
        if (!res.ok || !res.body) throw new Error('stream ' + res.status);
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (token !== S.playToken) break;
          if (!value || !value.length) continue;
          await appendMseChunk(value, token);
        }
      } catch (error) {
        if (token !== S.playToken || !error || error.name === 'AbortError') return;
        // One automatic retry handles transient upstream 502s / dropped
        // connections on the first connection of a live stream.
        if (!S.retried) {
          S.retried = true;
          cleanupMse();
          setTimeout(() => {
            if (token === S.playToken && S.current === station) startMse(station, mime, token);
          }, 700);
          return;
        }
        markPlayError('这个电台暂时连不上，换一个或点“重连”');
      }
    })();
  }

  function markPlayError(message) {
    clearLoadTimer();
    S.loading = false;
    S.playing = false;
    S.error = message || '这个电台暂时连不上，换一个或点“重连”';
    updateUI();
  }

  function handlePlayRejection(error) {
    const name = error && error.name;
    if (name === 'NotAllowedError') {
      S.loading = false;
      S.pendingPlay = true;
      S.error = '浏览器暂时不允许自动播放：点一下电台卡片或播放按钮即可出声';
    } else {
      S.loading = false;
      S.pendingPlay = false;
      S.error = '这个电台暂时连不上，换一个或点“重连”';
    }
    updateUI();
  }

  async function attemptPlay() {
    if (!audio || !S.current) return;
    // Paused MSE streams are torn down (live radio has no meaningful seek
    // buffer), so a fresh stream must be opened on resume.
    if (!audio.getAttribute('src') || (S.mse && (!S.mediaSource || S.mediaSource.readyState !== 'open'))) {
      playStation(S.current);
      return;
    }
    S.error = '';
    S.loading = true;
    updateUI();
    try {
      await audio.play();
    } catch (error) {
      handlePlayRejection(error);
    }
  }

  function playStation(station) {
    if (!station || !station.url || !audio) return;
    const token = ++S.playToken;
    clearLoadTimer();
    cleanupMse();
    try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (_) {}
    S.current = station;
    S.playing = false;
    S.loading = true;
    S.error = '';
    S.pendingPlay = false;
    S.notice = '';
    S.retried = false;
    renderList();
    updateUI();
    const mime = mseMime(station);
    if (mime) startMse(station, mime, token);
    else startNative(station, token);
  }

  function togglePlay() {
    if (!audio) return;
    if (!S.current) {
      if (S.stations.length) playStation(S.stations[0]);
      else searchStations({ autoplay: true });
      return;
    }
    if (!audio.paused && !audio.ended && !S.loading) {
      pauseRadio();
      return;
    }
    S.pendingPlay = false;
    if (S.error || !audio.getAttribute('src') || (S.mse && (!S.mediaSource || S.mediaSource.readyState !== 'open'))) {
      playStation(S.current);
      return;
    }
    attemptPlay();
  }

  function pauseRadio() {
    clearLoadTimer();
    if (S.mse || S.mediaSource) {
      S.playToken++;
      cleanupMse();
      try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (_) {}
    } else if (audio) {
      audio.pause();
    }
    S.playing = false;
    S.loading = false;
    S.pendingPlay = false;
    updateUI();
  }

  function stepStation(delta) {
    if (!S.stations.length) return;
    let index = S.current ? S.stations.findIndex((st) => st.url === S.current.url) : -1;
    if (index < 0) index = delta > 0 ? -1 : 0;
    const next = S.stations[(index + delta + S.stations.length) % S.stations.length];
    playStation(next);
  }

  function retryStation() {
    if (S.current) playStation(S.current);
    else searchStations({ autoplay: true });
  }

  function stopRadio() {
    S.playToken++;
    resetAudioSrc();
    clearLoadTimer();
    S.current = null;
    S.playing = false;
    S.loading = false;
    S.pendingPlay = false;
    S.error = '';
    renderList();
    updateUI();
  }

  function resumePendingFromGesture(event) {
    if (!S.pendingPlay || !S.current || !audio) return;
    // Buttons and station cards inside the widget handle playback themselves.
    if (event && event.target && event.target.closest && event.target.closest('#widgetRadio')) return;
    S.pendingPlay = false;
    S.error = '';
    attemptPlay();
  }

  function installUnlock() {
    if (window.__pojiRadioUnlockInstalled) return;
    window.__pojiRadioUnlockInstalled = true;
    document.addEventListener('pointerdown', resumePendingFromGesture, { capture: true, passive: true });
    document.addEventListener('keydown', resumePendingFromGesture, { capture: true });
  }

  function renderList() {
    const list = $('radioList');
    if (!list) return;
    if (S.loading && !S.stations.length) {
      list.innerHTML = '<div class="radio-empty"><span class="radio-spinner"></span>正在搜索世界电台…</div>';
      return;
    }
    if (!S.stations.length) {
      list.innerHTML = '<div class="radio-empty">没有找到电台。试试“BBC”“日本”“爵士”，或点“精选”回到本地推荐。</div>';
      return;
    }
    list.innerHTML = S.stations.map((st, index) => {
      const active = S.current && S.current.url === st.url;
      const tags = stationTags(st).map((t) => `<span class="radio-tag">${esc(t)}</span>`).join('');
      const meta = [st.country_name || st.country || '', st.language || '', st.codec || '', st.bitrate ? `${st.bitrate}k` : ''].filter(Boolean).join(' · ');
      return `<button type="button" class="radio-card${active ? ' is-active' : ''}" data-radio-index="${index}">
        <span class="radio-card-flag">${esc(st.flag || flagFor(st.country))}</span>
        <span class="radio-card-text"><strong>${esc(st.name || '未命名电台')}</strong><small>${esc(meta)}</small><span class="radio-card-tags">${tags}</span></span>
        <span class="radio-card-live"></span>
      </button>`;
    }).join('');
  }

  function sourceLabel() {
    if (S.source === 'curated') return '本地精选';
    if (S.source === 'radio-browser') return '在线目录 · Radio Browser';
    if (S.source === 'local-fallback' || S.source === 'local') return '本地匹配（离线回退）';
    return '';
  }

  function updateUI() {
    const cur = S.current;
    const flagEl = $('radioNowFlag');
    if (flagEl) flagEl.textContent = cur ? (cur.flag || flagFor(cur.country)) : '📻';
    const nameEl = $('radioNowName');
    if (nameEl) nameEl.textContent = cur ? (cur.name || '未命名电台') : '未选择电台';
    const metaEl = $('radioNowMeta');
    if (metaEl) {
      if (cur) {
        metaEl.textContent = [cur.country_name || cur.country || '', cur.language || '', cur.codec || '', cur.bitrate ? `${cur.bitrate} kbps` : '', stationTags(cur).join(' / ')].filter(Boolean).join(' · ') || '网络电台直播';
      } else {
        metaEl.textContent = '搜索全球电台，或从下方本地精选开始';
      }
    }
    const pill = $('radioLivePill');
    if (pill) {
      pill.textContent = S.playing ? 'LIVE' : (S.loading ? '连接中' : (cur ? '已暂停' : 'RADIO'));
      pill.classList.toggle('is-live', S.playing);
    }
    const playBtn = $('radioPlayButton');
    if (playBtn) {
      playBtn.innerHTML = `<svg class="icon"><use href="#i-${S.playing ? 'pause' : 'play'}"/></svg>`;
      playBtn.setAttribute('aria-label', S.playing ? '暂停' : '播放');
      playBtn.classList.toggle('is-playing', S.playing);
      playBtn.classList.toggle('is-gated', !S.playing && !!S.pendingPlay);
    }
    const prev = $('radioPrevButton'); const next = $('radioNextButton'); const retry = $('radioRetryButton');
    if (prev) prev.disabled = !S.stations.length;
    if (next) next.disabled = !S.stations.length;
    if (retry) retry.disabled = !cur && !S.stations.length;
    const overlay = $('radioOverlay');
    if (overlay) {
      let html = '';
      if (S.error) {
        html = `<div class="radio-overlay-card"><strong>暂时没有声音</strong><span>${esc(S.error)}</span>${cur ? '<em>可以点“重连”，或换一个电台</em>' : ''}</div>`;
      } else if (S.loading) {
        html = '<div class="radio-overlay-card"><span class="radio-spinner"></span><strong>正在连接电台…</strong><em>直播流可能需要几秒缓冲</em></div>';
      } else if (S.pendingPlay) {
        html = '<div class="radio-overlay-card"><strong>点击播放开启声音</strong><span>浏览器阻止了自动播放，点一下这里或播放按钮即可</span></div>';
      } else if (!cur) {
        html = '<div class="radio-overlay-card"><strong>世界电台</strong><span>搜索你喜欢的电台，或从下方精选开始</span></div>';
      }
      overlay.hidden = !html;
      overlay.innerHTML = html;
    }
    const count = $('radioCount');
    if (count) count.textContent = S.loading && !S.stations.length ? '搜索中…' : `${S.stations.length} 个电台`;
    const note = $('radioResultNote');
    if (note) {
      const parts = [];
      if (S.interpreted && S.interpreted.country) parts.push(`国家/地区：${S.interpreted.country_name || S.interpreted.country}`);
      if (S.interpreted && S.interpreted.tag) parts.push(`类型：${S.interpreted.tag_name || S.interpreted.tag}`);
      if (S.interpreted && S.interpreted.query) parts.push(`关键词：${S.interpreted.query}`);
      const src = sourceLabel();
      note.textContent = [src, ...parts, S.notice].filter(Boolean).join(' · ');
    }
    const status = $('radioStatus');
    if (status) {
      status.textContent = statusText();
      status.classList.toggle('is-error', !!S.error);
    }
    const hint = $('radioHint');
    if (hint) {
      hint.textContent = '音频通过本机 /api/radio/stream 流式代理播放（MP3/AAC 使用 MSE，必要时回退原生 audio）；本地精选 18 台，在线搜索来自 Radio Browser 公共目录。直播源可能因地区、网络或电台下线而失效；版权归各广播机构，请遵守当地法律与电台条款。';
    }
  }

  async function applyAction(action) {
    const kind = String(action && action.action || '');
    if (kind === 'search') {
      return searchStations({
        query: action.query !== undefined ? action.query : S.query,
        country: action.country !== undefined ? action.country : S.country,
        tag: action.tag !== undefined ? action.tag : S.tag,
        autoplay: !!action.autoplay,
      });
    }
    if (kind === 'play') {
      if (!S.current) {
        if (S.stations.length) return playStation(S.stations[0]);
        return searchStations({ autoplay: true });
      }
      S.pendingPlay = false;
      return attemptPlay();
    }
    if (kind === 'pause') { pauseRadio(); return; }
    if (kind === 'next') { stepStation(1); return; }
    if (kind === 'prev') { stepStation(-1); return; }
    if (kind === 'stop') { stopRadio(); return; }
    return undefined;
  }

  function getState() {
    return {
      loaded: !!S.catalog,
      playing: !!S.playing,
      loading: !!S.loading,
      pendingPlay: !!S.pendingPlay,
      current: S.current ? {
        id: S.current.id || '', name: S.current.name || '', country: S.current.country || '',
        country_name: S.current.country_name || '', flag: S.current.flag || flagFor(S.current.country),
        codec: S.current.codec || '', bitrate: S.current.bitrate || 0, tags: stationTags(S.current),
      } : null,
      count: S.stations.length,
      list: S.stations.slice(0, 10).map((st) => st.name || ''),
      query: S.query, country: S.country, tag: S.tag, source: S.source,
      error: S.error || '',
      station_countries: Array.from(new Set(S.stations.map((st) => st.country).filter(Boolean))).slice(0, 12),
    };
  }

  async function refresh() {
    await loadCatalog();
    renderFilters();
    if (!S.initialized && !S.loading) {
      S.initialized = true;
      await searchStations({ query: S.query, country: S.country, tag: S.tag, autoplay: false });
      return;
    }
    renderList();
    updateUI();
  }

  function bindUI() {
    if (bound) return;
    bound = true;
    audio = $('radioAudio');
    if (audio) {
      audio.addEventListener('playing', () => {
        if (!S.current) return;
        clearLoadTimer();
        S.playing = true;
        S.loading = false;
        S.error = '';
        S.pendingPlay = false;
        updateUI();
      });
      audio.addEventListener('waiting', () => {
        if (!S.current) return;
        S.loading = true;
        updateUI();
      });
      audio.addEventListener('pause', () => {
        if (S.playing) { S.playing = false; updateUI(); }
      });
      audio.addEventListener('error', () => {
        if (!S.current) return;
        if (audio.error) { cleanupMse(); markPlayError('这个电台暂时连不上，换一个或点“重连”'); }
      });
      audio.addEventListener('stalled', () => {
        if (S.current && !S.playing) { S.loading = true; updateUI(); }
      });
    }
    $('radioSearchButton')?.addEventListener('click', () => searchStations({ query: $('radioSearchInput')?.value || '', country: $('radioCountry')?.value || '', tag: $('radioTag')?.value || '', autoplay: false }));
    $('radioSearchInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); searchStations({ query: $('radioSearchInput').value, country: $('radioCountry')?.value || '', tag: $('radioTag')?.value || '', autoplay: false }); } });
    $('radioCountry')?.addEventListener('change', () => searchStations({ query: $('radioSearchInput')?.value || '', country: $('radioCountry')?.value || '', tag: $('radioTag')?.value || '', autoplay: false }));
    $('radioTag')?.addEventListener('change', () => searchStations({ query: $('radioSearchInput')?.value || '', country: $('radioCountry')?.value || '', tag: $('radioTag')?.value || '', autoplay: false }));
    $('radioFeaturedButton')?.addEventListener('click', () => {
      const input = $('radioSearchInput'); if (input) input.value = '';
      const cs = $('radioCountry'); if (cs) cs.value = '';
      const ts = $('radioTag'); if (ts) ts.value = '';
      searchStations({ query: '', country: '', tag: '', autoplay: false });
    });
    $('radioTagChips')?.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-radio-tag]');
      if (!chip) return;
      const id = chip.dataset.radioTag;
      const ts = $('radioTag'); if (ts) ts.value = id;
      searchStations({ query: $('radioSearchInput')?.value || '', country: $('radioCountry')?.value || '', tag: id, autoplay: false });
    });
    $('radioList')?.addEventListener('click', (event) => {
      const card = event.target.closest('[data-radio-index]');
      if (!card) return;
      const index = Number(card.dataset.radioIndex);
      if (Number.isInteger(index) && S.stations[index]) playStation(S.stations[index]);
    });
    $('radioPlayButton')?.addEventListener('click', togglePlay);
    $('radioPrevButton')?.addEventListener('click', () => stepStation(-1));
    $('radioNextButton')?.addEventListener('click', () => stepStation(1));
    $('radioRetryButton')?.addEventListener('click', retryStation);
    $('radioOverlay')?.addEventListener('click', () => {
      if (S.pendingPlay && S.current) { S.pendingPlay = false; S.error = ''; attemptPlay(); }
      else if (S.current && !S.playing && !S.loading) retryStation();
    });
    $('radioVolume')?.addEventListener('input', () => { if (audio) audio.volume = Number($('radioVolume').value) / 100; });
    installUnlock();
  }

  function init() { bindUI(); installUnlock(); }

  window.PojiRadio = { init, refresh, getState, applyAction, stop: stopRadio, play: () => (S.current ? attemptPlay() : togglePlay()), pause: pauseRadio, next: () => stepStation(1), prev: () => stepStation(-1), search: searchStations, _state: S };
})();

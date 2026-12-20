'use strict';
/* ==========================================================================
   Poji launcher · Filter mode
   - 8 built-in stage filters (CRT / old film / VCD / modern)
   - CSS + JS overlay layers inside #stage
   - user-uploaded .json / .js / .css filters (stored in localStorage)
   - developer guide: FILTERS.md
   ========================================================================== */
(function () {
  const q = (selector, root = document) => root.querySelector(selector);
  const qa = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const lerp = (a, b, t) => a + (b - a) * t;
  const STORAGE_STATE = 'poji.filter';
  const STORAGE_CUSTOM = 'poji.filter.custom';
  const MAX_FILE_SIZE = 256 * 1024;
  const MAX_CUSTOM = 40;

  const BUILTINS = [
    {
      id: 'crt', name: 'CRT 显像管', tag: '复古', desc: '扫描线 · 色散 · 闪烁',
      filter: (t) => `contrast(${lerp(1, 1.16, t).toFixed(3)}) saturate(${lerp(1, 1.34, t).toFixed(3)}) brightness(${lerp(1, 1.03, t).toFixed(3)})`,
    },
    {
      id: 'film', name: '老胶卷', tag: '复古', desc: '颗粒 · 划痕 · 漏光',
      filter: (t) => `sepia(${(0.36 * t).toFixed(3)}) saturate(${lerp(1, 0.82, t).toFixed(3)}) contrast(${lerp(1, 1.13, t).toFixed(3)}) brightness(${lerp(1, 1.02, t).toFixed(3)})`,
    },
    {
      id: 'vcd', name: 'VCD 录像', tag: '复古', desc: '隔行 · 时间戳 · 录像机字体',
      filter: (t) => `contrast(${lerp(1, 1.11, t).toFixed(3)}) saturate(${lerp(1, 0.82, t).toFixed(3)}) brightness(${lerp(1, 1.02, t).toFixed(3)}) sepia(${(0.07 * t).toFixed(3)}) hue-rotate(${(-5 * t).toFixed(2)}deg)`,
    },
    {
      id: 'fresh', name: '清新日系', tag: '现代', desc: '通透 · 提亮 · 柔和',
      filter: (t) => `brightness(${lerp(1, 1.08, t).toFixed(3)}) saturate(${lerp(1, 1.16, t).toFixed(3)}) contrast(${lerp(1, 1.03, t).toFixed(3)})`,
    },
    {
      id: 'cyber', name: '赛博霓虹', tag: '现代', desc: '紫青撞色 · 色散 · 高饱和',
      filter: (t) => `contrast(${lerp(1, 1.14, t).toFixed(3)}) saturate(${lerp(1, 1.4, t).toFixed(3)}) hue-rotate(${(9 * t).toFixed(2)}deg) brightness(${lerp(1, 1.02, t).toFixed(3)})`,
    },
    {
      id: 'mono', name: '黑白纪实', tag: '现代', desc: '高反差 · 银盐颗粒',
      filter: (t) => `grayscale(${clamp(t * 1.18, 0, 1).toFixed(3)}) contrast(${lerp(1, 1.22, t).toFixed(3)}) brightness(${lerp(1, 1.03, t).toFixed(3)})`,
    },
    {
      id: 'warm', name: '暖阳电影', tag: '现代', desc: '金色漏光 · 暖调',
      filter: (t) => `sepia(${(0.26 * t).toFixed(3)}) saturate(${lerp(1, 1.16, t).toFixed(3)}) contrast(${lerp(1, 1.08, t).toFixed(3)}) brightness(${lerp(1, 1.04, t).toFixed(3)})`,
    },
    {
      id: 'dream', name: '梦幻柔光', tag: '现代', desc: '粉蓝柔焦 · 空气感',
      filter: (t) => `brightness(${lerp(1, 1.06, t).toFixed(3)}) saturate(${lerp(1, 1.09, t).toFixed(3)}) contrast(${lerp(1, 0.95, t).toFixed(3)})`,
    },
  ];

  const builtinIds = new Set(BUILTINS.map((item) => item.id));
  let builtins = new Map(BUILTINS.map((item) => [item.id, { ...item, builtin: true }]));
  let definitions = new Map(builtins);
  let customRecords = [];
  let state = { enabled: false, preset: 'crt', intensity: 80 };
  let initialized = false;
  let active = null;
  let overlay = null;
  let customLayer = null;
  let vcdTimer = null;

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const data = JSON.parse(raw);
      return data == null ? fallback : data;
    } catch (_) { return fallback; }
  }
  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  }
  function saveState() { writeJson(STORAGE_STATE, state); }
  function saveCustom() {
    writeJson(STORAGE_CUSTOM, customRecords.map((record) => ({
      id: record.id, type: record.type, name: record.name, tag: record.tag || '自定义',
      description: record.description || '', source: record.source, def: record.def, sourceName: record.sourceName || '',
    })));
  }

  function sanitizeId(raw) {
    let id = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36);
    if (!id) id = 'custom';
    return id;
  }
  function uniqueId(raw) {
    const base = sanitizeId(raw);
    const used = new Set([...builtinIds, ...customRecords.map((item) => item.id)]);
    let id = base;
    let n = 2;
    while (used.has(id)) id = `${base}-${n++}`;
    return id;
  }
  function fileStem(name) {
    return String(name || 'custom-filter').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'custom-filter';
  }
  function typeLabel(type) {
    return ({ json: 'JSON', js: 'JS', css: 'CSS' })[type] || '自定义';
  }
  function escapeHtml(text) {
    return String(text == null ? '' : text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }
  function toastSafe(message, type) {
    try { if (typeof toast === 'function') toast(message, type || 'ok'); } catch (_) {}
  }

  /* ---- overlay construction / cleanup ------------------------------------ */
  function ensureOverlay() {
    const stage = q('#stage');
    if (!stage) return null;
    let fx = q('#filterFx', stage);
    if (!fx) {
      fx = document.createElement('div');
      fx.className = 'filter-fx';
      fx.id = 'filterFx';
      fx.setAttribute('aria-hidden', 'true');
      fx.innerHTML = `
        <div class="fx-layer fx-bloom"></div>
        <div class="fx-layer fx-leak"></div>
        <div class="fx-layer fx-chroma"></div>
        <div class="fx-layer fx-sweep"></div>
        <div class="fx-layer fx-scanlines"></div>
        <div class="fx-layer fx-interlace"></div>
        <div class="fx-layer fx-grain"></div>
        <div class="fx-layer fx-flicker"></div>
        <div class="fx-layer fx-scratches"></div>
        <div class="fx-layer fx-dust"></div>
        <div class="fx-layer fx-vcd-tracking"></div>
        <div class="fx-layer fx-vcd-noise"></div>
        <div class="fx-layer fx-frame"></div>
        <div class="fx-layer fx-vcd">
          <span class="vcd-play">PLAY ▶</span><span class="vcd-sp">SP</span>
          <span class="vcd-mode">VCD VIDEO</span>
          <span class="vcd-date" id="filterVcdDate"></span><span class="vcd-time" id="filterVcdTime"></span>
        </div>
        <div class="fx-custom" id="filterCustomLayer"></div>`;
      stage.appendChild(fx);
    }
    overlay = fx;
    customLayer = q('#filterCustomLayer', fx) || fx;
    return fx;
  }

  function stopVcdClock() {
    if (vcdTimer) { clearInterval(vcdTimer); vcdTimer = null; }
  }
  function startVcdClock() {
    stopVcdClock();
    const paint = () => {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const date = q('#filterVcdDate');
      const time = q('#filterVcdTime');
      if (date) date.textContent = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      if (time) time.textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    };
    paint();
    vcdTimer = setInterval(paint, 1000);
  }

  function cleanupActive() {
    if (!active) return;
    const stage = q('#stage');
    try { active.cleanups.reverse().forEach((fn) => { try { fn(); } catch (_) {} }); } catch (_) {}
    if (active.styleEl) active.styleEl.remove();
    if (customLayer) customLayer.innerHTML = '';
    if (stage) {
      stage.classList.remove('pf-on', 'pf-custom', `pf-${active.def.id}`);
      stage.style.removeProperty('filter');
      stage.style.removeProperty('--pf-i');
    }
    stopVcdClock();
    active = null;
  }

  function computeFilter(def, t) {
    if (!def) return '';
    try {
      if (typeof def.filter === 'function') return String(def.filter(t) || '');
      if (typeof def.filter === 'string') {
        return def.filter.replace(/\{\{?i\}\}?/g, t.toFixed(3)).replace(/\{intensity\}/g, t.toFixed(3));
      }
    } catch (error) {
      console.warn('filter function failed', error);
    }
    return '';
  }

  function compileJs(source) {
    // JS filter files are function bodies that must return a filter definition:
    //   return { id, name, css, filter, mount(ctx) { ... } }
    const factory = new Function(`"use strict";\n${source}`);
    const result = factory();
    if (!result || typeof result !== 'object') throw new Error('JS 滤镜必须 return 一个滤镜对象');
    return result;
  }
  function compileJsonMount(code) {
    return new Function('ctx', `"use strict";\n${code}`);
  }

  function registerDefinition(def, extra = {}) {
    if (!def || typeof def !== 'object') return null;
    const id = String(extra.id || def.id || '').trim();
    if (!id) return null;
    const merged = {
      ...def,
      ...extra,
      id,
      name: String(extra.name || def.name || id),
      tag: String(extra.tag || def.tag || '自定义'),
      description: String(extra.description || def.description || ''),
      custom: Boolean(extra.custom),
    };
    definitions.set(id, merged);
    return merged;
  }

  /* ---- custom storage / registration -------------------------------------- */
  function registerCustomRecord(record) {
    if (!record || !record.type || !record.id) return null;
    if (record.type === 'json') {
      const def = { ...(record.def || {}) };
      return registerDefinition(def, {
        id: record.id, name: record.name || def.name || record.id,
        tag: record.tag || def.tag || '自定义', description: record.description || def.description || '',
        custom: true,
      });
    }
    if (record.type === 'js') {
      try {
        const def = compileJs(record.source || '');
        return registerDefinition(def, {
          id: record.id, name: record.name || def.name || record.id,
          tag: record.tag || def.tag || '自定义', description: record.description || def.description || '',
          custom: true,
        });
      } catch (error) {
        console.warn('自定义 JS 滤镜加载失败：', record.name || record.id, error);
        return null;
      }
    }
    if (record.type === 'css') {
      return registerDefinition({ css: record.source || '', filter: '', custom: true }, {
        id: record.id, name: record.name || record.id, tag: record.tag || '自定义',
        description: record.description || 'CSS 自定义滤镜', custom: true,
      });
    }
    return null;
  }

  function loadCustom() {
    customRecords = [];
    const raw = readJson(STORAGE_CUSTOM, []);
    if (!Array.isArray(raw)) return;
    for (const item of raw.slice(0, MAX_CUSTOM)) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'json') {
        if (!item.def || typeof item.def !== 'object') continue;
        customRecords.push({ ...item, id: sanitizeId(item.id || item.def.id), name: item.name || item.def.name || '自定义滤镜' });
      } else if (item.type === 'js' || item.type === 'css') {
        if (typeof item.source !== 'string' || !item.source.trim()) continue;
        if (item.type === 'js') {
          try { compileJs(item.source); } catch (error) { console.warn('自定义 JS 滤镜格式无效：', item.name || item.id, error); continue; }
        }
        customRecords.push({ ...item, id: sanitizeId(item.id || fileStem(item.name)), name: item.name || item.id || '自定义滤镜' });
      }
    }
    for (const record of customRecords) registerCustomRecord(record);
  }

  /* ---- apply / live update ------------------------------------------------ */
  function updateIntensityLive() {
    if (!active) return;
    const t = clamp(state.intensity / 100, 0, 1);
    const stage = q('#stage');
    if (!stage) return;
    stage.style.setProperty('--pf-i', String(t));
    if (active.def.filter) {
      const css = computeFilter(active.def, t);
      if (css) stage.style.filter = css;
    }
    if (Array.isArray(active.intensityHooks)) {
      active.intensityHooks.forEach((fn) => { try { fn(t); } catch (error) { console.warn('filter intensity hook failed', error); } });
    }
  }

  function applyFilter(options = {}) {
    if (!initialized) return;
    const stage = q('#stage');
    if (!stage) return;
    cleanupActive();
    if (!state.enabled) {
      updateUi();
      return;
    }
    const def = definitions.get(state.preset);
    if (!def) {
      state.enabled = false;
      saveState();
      updateUi();
      return;
    }
    ensureOverlay();
    const t = clamp(state.intensity / 100, 0, 1);
    const cleanups = [];
    const intensityHooks = [];
    let styleEl = null;
    stage.classList.add('pf-on');
    if (def.custom) stage.classList.add('pf-custom');
    const safeClass = `pf-${sanitizeId(def.id)}`;
    stage.classList.add(safeClass);
    stage.style.setProperty('--pf-i', String(t));
    const filterCss = computeFilter(def, t);
    if (filterCss) stage.style.filter = filterCss;
    if (typeof def.css === 'string' && def.css.trim()) {
      styleEl = document.createElement('style');
      styleEl.id = 'pojiFilterStyle';
      styleEl.dataset.pojiFilter = def.id;
      styleEl.textContent = def.css;
      document.head.appendChild(styleEl);
    }
    active = { def, cleanups, intensityHooks, styleEl, ctx: null };
    if (customLayer) {
      customLayer.innerHTML = '';
      if (typeof def.overlayHtml === 'string') customLayer.innerHTML = def.overlayHtml;
    }
    if (def.id === 'vcd') startVcdClock();

    const ctx = {
      stage,
      overlay: overlay || ensureOverlay(),
      customLayer,
      filterId: def.id,
      name: def.name,
      intensity: t,
      setFilter: (value) => { stage.style.filter = String(value || ''); },
      setVar: (name, value) => { stage.style.setProperty(String(name), String(value)); },
      addStyle: (css) => {
        const el = document.createElement('style');
        el.dataset.pojiFilterInline = '1';
        el.textContent = String(css || '');
        document.head.appendChild(el);
        cleanups.push(() => el.remove());
        return el;
      },
      addClass: (className) => {
        const name = String(className || '').trim();
        if (!name) return;
        stage.classList.add(name);
        cleanups.push(() => stage.classList.remove(name));
      },
      removeClass: (className) => stage.classList.remove(String(className || '')),
      onCleanup: (fn) => { if (typeof fn === 'function') cleanups.push(fn); },
      onIntensity: (fn) => { if (typeof fn === 'function') intensityHooks.push(fn); },
      createElement: (tag, className, html) => {
        const el = document.createElement(tag || 'div');
        if (className) el.className = className;
        if (html != null) el.innerHTML = String(html);
        (customLayer || stage).appendChild(el);
        cleanups.push(() => el.remove());
        return el;
      },
      random: Math.random,
      now: () => Date.now(),
    };
    active.ctx = ctx;
    try {
      if (typeof def.mount === 'function') {
        const result = def.mount(ctx);
        if (typeof result === 'function') cleanups.push(result);
      } else if (typeof def.js === 'string' && def.js.trim()) {
        const fn = compileJsonMount(def.js);
        const result = fn(ctx);
        if (typeof result === 'function') cleanups.push(result);
      }
      if (typeof def.unmount === 'function') cleanups.push(() => { try { def.unmount(ctx); } catch (_) {} });
    } catch (error) {
      console.error('滤镜挂载失败：', error);
      cleanupActive();
      state.enabled = false;
      saveState();
      toastSafe(`滤镜运行失败：${error.message}`, 'error');
      updateUi();
      return;
    }
    updateUi();
  }

  /* ---- UI rendering ------------------------------------------------------- */
  function renderPresets() {
    const wrap = q('#filterPresets');
    if (!wrap) return;
    wrap.innerHTML = BUILTINS.map((item) => {
      const activeCls = state.preset === item.id ? ' is-active' : '';
      return `<button type="button" class="filter-preset${activeCls}" data-filter-id="${escapeHtml(item.id)}" title="${escapeHtml(item.desc)}">
        <span class="filter-preset__swatch filter-swatch--${escapeHtml(item.id)}"></span>
        <span class="filter-preset__info"><span class="filter-preset__name">${escapeHtml(item.name)}</span><span class="filter-preset__desc">${escapeHtml(item.tag)} · ${escapeHtml(item.desc)}</span></span>
      </button>`;
    }).join('');
    qa('[data-filter-id]', wrap).forEach((button) => button.addEventListener('click', () => {
      state.preset = button.dataset.filterId;
      state.enabled = true;
      saveState();
      applyFilter();
      renderPresets();
      renderCustomList();
    }));
  }

  function renderCustomList() {
    const wrap = q('#filterCustomList');
    if (!wrap) return;
    if (!customRecords.length) {
      wrap.innerHTML = '<div class="filter-custom-empty">还没有自定义滤镜。可以上传 .json、.js 或 .css；格式见 FILTERS.md。</div>';
      return;
    }
    wrap.innerHTML = customRecords.map((record) => {
      const activeCls = state.preset === record.id ? ' is-active' : '';
      const meta = `${typeLabel(record.type)}${record.sourceName ? ' · ' + record.sourceName : ''}`;
      return `<div class="filter-custom-item${activeCls}" data-custom-id="${escapeHtml(record.id)}">
        <button type="button" class="filter-custom-item__main" data-custom-apply="${escapeHtml(record.id)}">
          <span class="filter-custom-item__name">${escapeHtml(record.name || record.id)}</span>
          <span class="filter-custom-item__meta">${escapeHtml(meta)}</span>
        </button>
        <button type="button" class="filter-custom-item__del" data-custom-delete="${escapeHtml(record.id)}" title="删除这个自定义滤镜" aria-label="删除">×</button>
      </div>`;
    }).join('');
    qa('[data-custom-apply]', wrap).forEach((button) => button.addEventListener('click', () => {
      state.preset = button.dataset.customApply;
      state.enabled = true;
      saveState();
      applyFilter();
      renderPresets();
      renderCustomList();
    }));
    qa('[data-custom-delete]', wrap).forEach((button) => button.addEventListener('click', (event) => {
      event.stopPropagation();
      deleteCustomFilter(button.dataset.customDelete);
    }));
  }

  function updateUi() {
    const stage = q('#stage');
    const trigger = q('#filterButton');
    const dot = q('#filterActiveDot');
    const sw = q('#filterEnabledSwitch');
    const slider = q('#filterIntensity');
    const output = q('#filterIntensityValue');
    if (trigger) trigger.classList.toggle('is-on', Boolean(state.enabled));
    if (dot) dot.hidden = !state.enabled;
    if (sw) sw.checked = Boolean(state.enabled);
    if (slider) slider.value = String(clamp(state.intensity, 0, 100));
    if (output) output.textContent = `${clamp(state.intensity, 0, 100)}%`;
    if (stage) stage.classList.toggle('pf-on', Boolean(state.enabled));
    renderPresets();
    renderCustomList();
  }

  function openPanel() {
    const panel = q('#filterPanel');
    if (!panel) return;
    const activeRail = q('.rail-item.is-active');
    if (activeRail && activeRail.dataset.page !== 'chat' && typeof switchPage === 'function') {
      try { switchPage('chat'); } catch (_) {}
    }
    panel.hidden = false;
    ensureOverlay();
    updateUi();
  }
  function closePanel() {
    const panel = q('#filterPanel');
    if (panel) panel.hidden = true;
  }

  /* ---- upload / delete ---------------------------------------------------- */
  function deleteCustomFilter(id) {
    const idx = customRecords.findIndex((item) => item.id === id);
    if (idx < 0) return;
    const name = customRecords[idx].name || id;
    customRecords.splice(idx, 1);
    definitions.delete(id);
    if (state.preset === id) {
      state.enabled = false;
      state.preset = 'crt';
    }
    saveCustom();
    saveState();
    applyFilter();
    updateUi();
    toastSafe(`已删除自定义滤镜「${name}」`);
  }

  async function uploadFilterFile(file) {
    if (!file) return;
    if (file.size > MAX_FILE_SIZE) {
      toastSafe(`滤镜文件太大（上限 ${Math.round(MAX_FILE_SIZE / 1024)} KB）`, 'error');
      return;
    }
    if (customRecords.length >= MAX_CUSTOM) {
      toastSafe(`自定义滤镜最多 ${MAX_CUSTOM} 个，请先删除不用的`, 'error');
      return;
    }
    const name = file.name || 'custom-filter';
    const ext = (name.split('.').pop() || '').toLowerCase();
    try {
      const text = await file.text();
      if (!text.trim()) throw new Error('文件为空');
      let record = null;
      if (ext === 'json') {
        let def;
        try { def = JSON.parse(text); } catch (_) { throw new Error('JSON 解析失败，请检查引号/逗号'); }
        if (!def || typeof def !== 'object' || Array.isArray(def)) throw new Error('JSON 顶层必须是对象');
        if (def.css != null && typeof def.css !== 'string') throw new Error('css 字段必须是字符串');
        if (def.filter != null && typeof def.filter !== 'string') throw new Error('filter 字段必须是字符串');
        if (def.overlayHtml != null && typeof def.overlayHtml !== 'string') throw new Error('overlayHtml 字段必须是字符串');
        if (def.js != null && typeof def.js !== 'string') throw new Error('js 字段必须是字符串');
        if (typeof def.js === 'string' && def.js.trim()) {
          // syntax validation only; execution happens at mount
          try { new Function('ctx', `"use strict";\n${def.js}`); } catch (error) { throw new Error(`js 字段语法错误：${error.message}`); }
        }
        const id = uniqueId(def.id || fileStem(name));
        const cleanDef = { ...def, id };
        record = {
          id, type: 'json', name: String(def.name || fileStem(name)),
          tag: String(def.tag || '自定义'), description: String(def.description || ''),
          def: cleanDef, sourceName: name,
        };
      } else if (ext === 'js') {
        let def;
        try { def = compileJs(text); } catch (error) { throw new Error(`JS 滤镜格式错误：${error.message}`); }
        const id = uniqueId(def.id || fileStem(name));
        record = {
          id, type: 'js', name: String(def.name || fileStem(name)),
          tag: String(def.tag || '自定义'), description: String(def.description || ''),
          source: text, sourceName: name,
        };
      } else if (ext === 'css') {
        const id = uniqueId(`u-${fileStem(name)}`);
        record = {
          id, type: 'css', name: fileStem(name), tag: '自定义',
          description: 'CSS 自定义滤镜', source: text, sourceName: name,
        };
      } else {
        throw new Error('仅支持 .json / .js / .css 文件');
      }
      customRecords.push(record);
      const registered = registerCustomRecord(record);
      if (!registered) { customRecords.pop(); throw new Error('滤镜定义无效'); }
      saveCustom();
      state.preset = record.id;
      state.enabled = true;
      saveState();
      applyFilter();
      updateUi();
      toastSafe(`已载入自定义滤镜「${record.name}」`);
    } catch (error) {
      toastSafe(`上传失败：${error.message}`, 'error');
      console.warn('自定义滤镜上传失败', error);
    }
  }

  /* ---- event binding ------------------------------------------------------ */
  function bindEvents() {
    q('#filterButton')?.addEventListener('click', (event) => {
      event.stopPropagation();
      const panel = q('#filterPanel');
      if (panel && !panel.hidden) closePanel();
      else openPanel();
    });
    q('#filterCloseButton')?.addEventListener('click', closePanel);
    q('#filterEnabledSwitch')?.addEventListener('change', (event) => {
      state.enabled = Boolean(event.target.checked);
      if (state.enabled && !definitions.has(state.preset)) state.preset = 'crt';
      saveState();
      applyFilter();
    });
    q('#filterIntensity')?.addEventListener('input', (event) => {
      state.intensity = clamp(Number(event.target.value) || 0, 0, 100);
      const output = q('#filterIntensityValue');
      if (output) output.textContent = `${state.intensity}%`;
      saveState();
      if (state.enabled) updateIntensityLive();
    });
    const upload = q('#filterUpload');
    upload?.addEventListener('change', async () => {
      const file = upload.files && upload.files[0];
      if (!file) return;
      await uploadFilterFile(file);
      upload.value = '';
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closePanel();
    });
    document.addEventListener('click', (event) => {
      if (event.target.closest('.rail-item')) closePanel();
    });
    window.addEventListener('storage', (event) => {
      if (event.key === STORAGE_STATE || event.key === STORAGE_CUSTOM) {
        loadStateAndCustom();
        applyFilter();
        updateUi();
      }
    });
  }

  function loadStateAndCustom() {
    definitions = new Map(builtins);
    customRecords = [];
    loadCustom();
    const saved = readJson(STORAGE_STATE, null);
    if (saved && typeof saved === 'object') {
      state = {
        enabled: Boolean(saved.enabled),
        preset: String(saved.preset || 'crt'),
        intensity: clamp(Number(saved.intensity == null ? 80 : saved.intensity) || 0, 0, 100),
      };
    } else {
      state = { enabled: false, preset: 'crt', intensity: 80 };
    }
    if (!definitions.has(state.preset)) {
      state.preset = 'crt';
      state.enabled = false;
    }
  }

  function init() {
    if (initialized) { updateUi(); return; }
    if (!q('#stage') || !q('#filterPanel')) return;
    initialized = true;
    ensureOverlay();
    loadStateAndCustom();
    bindEvents();
    applyFilter();
    updateUi();
  }

  window.PojiFilters = {
    init,
    open: openPanel,
    close: closePanel,
    apply: () => applyFilter(),
    getState: () => ({ ...state }),
    getCustom: () => customRecords.map((item) => ({ id: item.id, name: item.name, type: item.type })),
    presets: BUILTINS.map((item) => ({ id: item.id, name: item.name, tag: item.tag, desc: item.desc })),
  };
})();

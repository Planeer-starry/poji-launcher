'use strict';
/* ==========================================================================
   Poji launcher · Advanced mode
   - dual character stage + required chat-target dropdown
   - Scratch-like block editor for events / actions / logic / state / sensing
   - runs through /api/advanced/run and /api/chat (advanced events)
   ========================================================================== */
(function () {
  const q = (selector, root = document) => root.querySelector(selector);
  const qa = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const uid = (prefix = 'blk') => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const clone = (value) => JSON.parse(JSON.stringify(value));

  const EVENTS = [
    { kind: 'event_chat', label: '当 收到对话', hint: '用户在对话里向本角色发消息时触发' },
    { kind: 'event_load', label: '当 角色被加载', hint: '切换或载入该角色时触发' },
    { kind: 'event_manual', label: '当 点击测试运行', hint: '在高级模式里点“测试运行”时触发' },
  ];
  const ACTIONS = [
    { kind: 'action_open_web', label: '打开网页', hint: '在内嵌浏览器打开网址，或搜索关键词' },
    { kind: 'action_screenshot', label: '截图理解', hint: '截取当前屏幕，OCR + 可选视觉模型理解' },
    { kind: 'action_nearby', label: '获取附近地点', hint: '按类别获取附近地标/餐饮/商店等' },
    { kind: 'action_weather', label: '获取天气', hint: '读取当前位置的真实天气' },
    { kind: 'action_say', label: '说一句话', hint: '支持 {{message}}、{{weather}}、{{result}} 等变量' },
    { kind: 'action_wait', label: '等待', hint: '等待若干秒后再执行下一块积木' },
  ];
  const LOGIC = [
    { kind: 'control_if', label: '如果……那么', hint: '条件成立时执行里面的积木' },
    { kind: 'control_if_else', label: '如果……否则', hint: '条件成立/不成立时分别执行' },
    { kind: 'control_repeat', label: '重复……次', hint: '重复执行里面的积木' },
    { kind: 'control_stop', label: '停止程序', hint: '立即结束本次程序' },
  ];
  const STATES = [
    { kind: 'state_set', label: '设置变量', hint: '把变量设为指定值（支持 {{...}}）' },
    { kind: 'state_change', label: '增加变量', hint: '数字累加，或拼接字符串' },
    { kind: 'state_expression', label: '切换表情', hint: '切换当前角色的表情/情绪' },
    { kind: 'state_scene', label: '切换场景', hint: '切换当前角色的背景场景' },
    { kind: 'state_emotion', label: '设置情绪', hint: '只改变情绪标签' },
  ];
  const SENSING = [
    { kind: 'sensing_message', label: '如果 收到消息包含', hint: '侦测用户消息关键词' },
    { kind: 'sensing_var', label: '如果 变量比较', hint: '侦测变量数值/文本关系' },
    { kind: 'sensing_nearby', label: '如果 附近地点数', hint: '侦测附近地点数量' },
    { kind: 'sensing_weather', label: '如果 天气包含', hint: '侦测当前天气文字' },
    { kind: 'sensing_location', label: '如果 位置包含', hint: '侦测当前位置/地址文字' },
    { kind: 'sensing_target', label: '如果 对话对象是', hint: '侦测当前选中的对话对象' },
  ];
  const PALETTE = { events: EVENTS, actions: ACTIONS, logic: LOGIC, state: STATES, sensing: SENSING };
  const SYSTEM_VARIABLES = [
    { key: 'message', placeholder: '{{message}}', label: '消息内容', hint: '用户刚发来的消息文本' },
    { key: 'target', placeholder: '{{target}}', label: '对话对象', hint: '当前选中的对话对象名字' },
    { key: 'target_id', placeholder: '{{target_id}}', label: '对话对象 ID', hint: '当前对话对象的角色 id' },
    { key: 'location', placeholder: '{{location}}', label: '当前位置', hint: '当前定位/手动位置名称' },
    { key: 'weather', placeholder: '{{weather}}', label: '当前天气', hint: '温度、天气、湿度、风力摘要' },
    { key: 'temp', placeholder: '{{temp}}', label: '当前温度', hint: '当前温度数值' },
    { key: 'nearby_count', placeholder: '{{nearby_count}}', label: '附近地点数', hint: '最近一次附近查询的数量' },
    { key: 'result', placeholder: '{{result}}', label: '最近结果', hint: '最近一次动作的结果文本' },
    { key: 'time', placeholder: '{{time}}', label: '当前时间', hint: '当前日期与时间' },
    { key: 'event', placeholder: '{{event}}', label: '当前事件', hint: '本次触发的事件名' },
  ];
  const SENSING_MAP = {
    sensing_message: 'message_contains', sensing_var: 'variable_compare', sensing_nearby: 'nearby_count',
    sensing_weather: 'weather_contains', sensing_location: 'location_contains', sensing_target: 'target_is',
  };
  const CONDITION_LABELS = {
    always: '始终成立', message_contains: '收到消息包含', variable_compare: '变量比较',
    nearby_count: '附近地点数', weather_contains: '天气包含', location_contains: '位置包含',
    target_is: '对话对象是', result_contains: '最近结果包含',
  };
  const OP_LABELS = { '==': '等于', '!=': '不等于', '>': '大于', '>=': '大于等于', '<': '小于', '<=': '小于等于', contains: '包含' };
  const CATEGORY_LABELS = { all: '全部', landmark: '地标/景点', food: '餐饮', transit: '交通', shopping: '购物', services: '生活服务' };
  const DEFAULT_CONDITION = {
    type: 'message_contains', value: '', name: '', op: '>=', compare: '1', not: false, logic: '', second: null,
  };

  function ensureDual() {
    if (!state.dual || typeof state.dual !== 'object') {
      state.dual = { enabled: false, ids: [], activeId: null, targetChosen: false, chars: {}, slots: {}, hidden: [] };
    }
    if (!state.dual.chars || typeof state.dual.chars !== 'object') state.dual.chars = {};
    if (!state.dual.slots || typeof state.dual.slots !== 'object') state.dual.slots = {};
    if (!Array.isArray(state.dual.ids)) state.dual.ids = [];
    if (!Array.isArray(state.dual.hidden)) state.dual.hidden = [];
    return state.dual;
  }

  function visibleRoleIds() {
    const dual = ensureDual();
    if (!dual.enabled || dual.ids.length < 2) return dual.ids.slice();
    const hidden = new Set(dual.hidden);
    const visible = dual.ids.filter((id) => !hidden.has(id));
    return visible.length ? visible : dual.ids.slice(0, 1);
  }

  // Effective on-stage scale for a character in dual mode. `layout.dual_scale`
  // (set by the size panel / wheel) is independent from the single-mode
  // `layout.scale`, so adjusting one mode does not silently resize the other.
  function dualEffectiveScale(layout) {
    const lay = layout || {};
    if (lay.dual_scale != null && Number.isFinite(Number(lay.dual_scale))) {
      return Math.max(0.3, Math.min(2, Number(lay.dual_scale)));
    }
    return Math.max(0.3, Math.min(2, Number(lay.scale || 1) * 0.8));
  }

  function ensureAdvancedState() {
    if (!state.advanced || typeof state.advanced !== 'object') {
      state.advanced = { aId: '', bId: '', slot: 'A', editChar: null, palette: 'events', logs: [], running: false, saveTimer: null, dirty: false, roleLoading: false, lastInput: null };
    }
    return state.advanced;
  }

  function ensureCharAdvanced(char) {
    if (!char) return { enabled: false, edit_mode: true, blocks: [], variables: {}, state: {} };
    if (!char.advanced || typeof char.advanced !== 'object') char.advanced = {};
    const adv = char.advanced;
    if (!Array.isArray(adv.blocks)) adv.blocks = [];
    if (!adv.variables || typeof adv.variables !== 'object') adv.variables = {};
    if (!adv.state || typeof adv.state !== 'object') adv.state = {};
    if (typeof adv.enabled !== 'boolean') adv.enabled = false;
    if (typeof adv.edit_mode !== 'boolean') adv.edit_mode = true;
    return adv;
  }

  function characterById(id) {
    return (state.characters || []).find((c) => c.id === id) || null;
  }

  function makeFreshSlot(char) {
    const expr = char?.expressions?.normal ? 'normal' : (Object.keys(char?.expressions || {})[0] || '');
    const scene = char?.default_background || char?.backgrounds?.[0]?.id || '';
    return {
      messages: [{
        role: 'assistant', content: char?.opening || '……', expression: expr,
        emotion: char?.emotion_default || '平静', scene, inner_os: '',
        timestamp: new Date().toISOString(), opening: true,
      }],
      sessionId: null,
      expression: expr,
      emotion: char?.emotion_default || '平静',
      scene,
      innerOs: '',
    };
  }

  function slotFromSession(char, session) {
    if (!session || !Array.isArray(session.messages) || !session.messages.length) return null;
    const last = [...session.messages].reverse().find((m) => m.role === 'assistant') || {};
    const expr = char?.expressions?.[last.expression] ? last.expression : (char?.expressions?.normal ? 'normal' : (Object.keys(char?.expressions || {})[0] || ''));
    const scene = char?.backgrounds?.some((b) => b.id === last.scene) ? last.scene : (char?.default_background || char?.backgrounds?.[0]?.id || '');
    return {
      messages: session.messages.slice(),
      sessionId: session.id || null,
      expression: expr,
      emotion: last.emotion || char?.emotion_default || '平静',
      scene,
      innerOs: last.inner_os || '',
    };
  }

  async function latestSlotFor(char) {
    if (state.settings?.behavior?.resume_last === false) return makeFreshSlot(char);
    try {
      const list = await api('/api/sessions');
      const item = (list.sessions || []).find((s) => s.character_id === char.id);
      if (!item) return makeFreshSlot(char);
      const data = await api(`/api/session/${encodeURIComponent(item.id)}`);
      return slotFromSession(char, data.session) || makeFreshSlot(char);
    } catch (_) {
      return makeFreshSlot(char);
    }
  }

  function snapshotCurrent() {
    if (!state.character) return null;
    return {
      messages: (state.messages || []).slice(),
      sessionId: state.sessionId || null,
      expression: state.expression || '',
      emotion: state.emotion || '平静',
      scene: state.scene || '',
      innerOs: state.innerOs || '',
    };
  }

  function syncDualSlot() {
    const dual = ensureDual();
    if (!dual.enabled || !state.character) return;
    const id = state.character.id;
    if (!dual.ids.includes(id)) return;
    dual.slots[id] = snapshotCurrent();
  }

  function activeTargetName() {
    return state.character?.name || '角色';
  }

  function isDualEnabled() {
    return Boolean(state.dual && state.dual.enabled);
  }

  function isWaitingForTarget() {
    return Boolean(state.dual && state.dual.enabled && !state.dual.targetChosen);
  }

  function otherCharacter() {
    const dual = ensureDual();
    if (!dual.enabled || !state.character) return null;
    const otherId = dual.ids.find((id) => id !== state.character.id);
    return otherId ? (dual.chars[otherId] || characterById(otherId)) : null;
  }

  function applyDualLayout() {
    const dual = ensureDual();
    const stage = q('#stage');
    const layerA = q('#characterLayer');
    const layerB = q('#characterLayerB');
    const touchBar = q('#touchBar');
    const tagA = q('#dualNameTagA');
    const tagB = q('#dualNameTagB');
    if (!stage || !layerA || !layerB) return;
    const visible = visibleRoleIds();
    const bothVisible = Boolean(dual.enabled && dual.ids.length === 2 && visible.length === 2);
    stage.classList.toggle('is-dual', bothVisible);
    layerB.hidden = !bothVisible;
    if (touchBar) touchBar.style.display = bothVisible ? 'none' : '';
    if (!bothVisible) {
      // Single-character view (normal mode, or dual with one hidden): restore
      // the primary layer to its own saved layout. Without this reset the
      // character can remain at the dual-stage offset/scale and look missing.
      layerA.classList.remove('is-target');
      layerB.classList.remove('is-target');
      layerB.removeAttribute('style');
      if (tagA) tagA.hidden = true;
      if (tagB) tagB.hidden = true;
      const layout = state.character?.layout || {};
      layerA.style.setProperty('--char-x', `${Number(layout.x || 0)}%`);
      layerA.style.setProperty('--char-y', `${Number(layout.y || 0)}%`);
      layerA.style.setProperty('--char-scale', String(Number(layout.scale || 1)));
      stage.classList.toggle('is-upper', Boolean(layout.upper));
      updateDualScalePanel();
      return;
    }
    const activeId = state.character?.id;
    const otherId = visible.find((id) => id !== activeId) || visible[1];
    const aLayout = state.character?.layout || {};
    const otherChar = dual.chars[otherId] || characterById(otherId);
    const bLayout = otherChar?.layout || {};
    const activeIsRight = activeId === dual.ids[1];
    const baseA = activeIsRight ? 100 : -100;
    const baseB = -baseA;
    // Dual mode keeps a shared vertical baseline, but still honours the saved
    // y offset so the position-edit drag works for both characters.
    layerA.style.setProperty('--char-x', `${Number(aLayout.x || 0) + baseA}%`);
    layerA.style.setProperty('--char-y', `${-8 + Number(aLayout.y || 0) * 0.5}%`);
    layerA.style.setProperty('--char-scale', String(dualEffectiveScale(aLayout)));
    layerB.style.setProperty('--char-x', `${Number(bLayout.x || 0) + baseB}%`);
    layerB.style.setProperty('--char-y', `${-8 + Number(bLayout.y || 0) * 0.5}%`);
    layerB.style.setProperty('--char-scale', String(dualEffectiveScale(bLayout)));
    layerA.classList.add('is-target');
    layerB.classList.remove('is-target');
    updateDualScalePanel();
  }

  function renderDualStage() {
    const dual = ensureDual();
    const stage = q('#stage');
    const layerB = q('#characterLayerB');
    const imgB = q('#characterImageB');
    const tagA = q('#dualNameTagA');
    const tagB = q('#dualNameTagB');
    if (!stage || !layerB || !imgB) return;
    const visible = visibleRoleIds();
    const bothVisible = Boolean(dual.enabled && dual.ids.length === 2 && visible.length === 2 && state.character);
    stage.classList.toggle('is-dual', bothVisible);
    layerB.hidden = !bothVisible;
    const touchBar = q('#touchBar');
    if (touchBar) touchBar.style.display = bothVisible ? 'none' : '';
    if (!bothVisible) {
      if (tagA) tagA.hidden = true;
      if (tagB) tagB.hidden = true;
      applyDualLayout();
      return;
    }
    const activeId = state.character.id;
    const otherId = visible.find((id) => id !== activeId) || visible[1];
    const otherChar = dual.chars[otherId] || characterById(otherId);
    if (!otherChar) { layerB.hidden = true; return; }
    const slot = dual.slots[otherId] || makeFreshSlot(otherChar);
    const expr = otherChar.expressions?.[slot.expression] ? slot.expression : (otherChar.expressions?.normal ? 'normal' : (Object.keys(otherChar.expressions || {})[0] || ''));
    const src = otherChar.expressions?.[expr] ? `/${otherChar.expressions[expr]}` : '';
    if (src) {
      if (imgB.getAttribute('src') !== src) imgB.src = src;
      imgB.style.opacity = '1';
    } else {
      imgB.removeAttribute('src');
    }
    imgB.alt = otherChar.name || '角色';
    if (tagA) { tagA.textContent = `${state.character.name || '角色'} · 对话中`; tagA.hidden = false; }
    if (tagB) { tagB.textContent = `${otherChar.name || '角色'} · 在场`; tagB.hidden = false; }
    applyDualLayout();
  }

  function updateComposerState() {
    const dual = ensureDual();
    const wrap = q('#composerTarget');
    const select = q('#chatTargetSelect');
    const hint = q('#composerTargetHint');
    const input = q('#composerInput');
    const send = q('#sendButton');
    const attach = q('#attachButton');
    const hintLine = q('#composerHint');
    const pending = Boolean(state.pending);
    const waiting = Boolean(dual.enabled && !dual.targetChosen);
    if (wrap && select) {
      if (dual.enabled && dual.ids.length === 2) {
        wrap.hidden = false;
        const visible = visibleRoleIds();
        const opts = ['<option value="" disabled>请先选择对话对象</option>'];
        visible.forEach((id) => {
          const index = dual.ids.indexOf(id);
          const ch = dual.chars[id] || characterById(id);
          opts.push(`<option value="${escapeHtml(id)}">${index === 0 ? 'A' : 'B'} · ${escapeHtml(ch?.name || id)}</option>`);
        });
        const current = dual.targetChosen && visible.includes(dual.activeId) ? (dual.activeId || '') : '';
        select.innerHTML = opts.join('');
        select.value = current;
        select.disabled = pending;
        wrap.classList.toggle('is-waiting', waiting);
        if (hint) hint.textContent = waiting ? '请先选定对话对象，才能发送消息' : `当前对话对象：${activeTargetName()}`;
        const visWrap = q('#composerVisibility');
        if (visWrap) visWrap.hidden = false;
        const setVisButton = (button, index) => {
          if (!button) return;
          const id = dual.ids[index];
          const ch = dual.chars[id] || characterById(id);
          const isHidden = (dual.hidden || []).includes(id);
          button.textContent = `${isHidden ? '显示' : '隐藏'} ${index === 0 ? 'A' : 'B'}`;
          button.title = `${isHidden ? '显示' : '隐藏'}${ch?.name || id}`;
          button.classList.toggle('is-off', isHidden);
          button.disabled = pending || (!isHidden && visible.length <= 1);
        };
        setVisButton(q('#chatVisA'), 0);
        setVisButton(q('#chatVisB'), 1);
      } else {
        wrap.hidden = true;
        wrap.classList.remove('is-waiting');
      }
    }
    if (input) {
      input.disabled = pending || waiting;
      input.placeholder = waiting ? '请先选择对话对象……' : `和${activeTargetName()}说点什么……  Enter 发送，Shift + Enter 换行`;
    }
    if (send) send.disabled = pending || waiting;
    if (attach) attach.disabled = pending || waiting;
    qa('.touch-pill').forEach((b) => { b.disabled = pending || waiting; });
    if (hintLine) {
      hintLine.textContent = dual.enabled
        ? (waiting ? '多角色环境：先选定对话对象，再开始对话' : `双角色同屏中 · 当前与 ${activeTargetName()} 对话`)
        : '对话会保存在本机 JSON 中 · 搜索可用 ###关键词### 限定';
    }
  }

  function chatContext() {
    const dual = ensureDual();
    if (!dual.enabled || !state.character) return {};
    const other = otherCharacter();
    return { dual_mode: true, target_id: state.character.id, other_name: other?.name || '' };
  }

  function applySlotToChat(id) {
    const dual = ensureDual();
    const char = dual.chars[id];
    const slot = dual.slots[id] || (char ? makeFreshSlot(char) : null);
    if (!char || !slot) return;
    state.character = char;
    state.messages = slot.messages.slice();
    state.sessionId = slot.sessionId || null;
    state.expression = char.expressions?.[slot.expression] ? slot.expression : (char.expressions?.normal ? 'normal' : (Object.keys(char.expressions || {})[0] || ''));
    state.emotion = slot.emotion || char.emotion_default || '平静';
    state.scene = char.backgrounds?.some((b) => b.id === slot.scene) ? slot.scene : (char.default_background || char.backgrounds?.[0]?.id || '');
    state.innerOs = slot.innerOs || '';
    state.autoScene = null;
    state.image = null;
    try { clearImage(); } catch (_) {}
    localStorage.setItem('poji.character', id);
    renderAll();
    renderDialogue();
    applyBackground(state.scene, false);
    applyLayout(char.layout || {});
    renderCharacterEditor();
    renderCharacterList();
    renderCharacterSelect();
    refreshStory();
    updateModelBadge();
  }

  function readDualPreference() {
    try {
      const raw = JSON.parse(localStorage.getItem('poji.dual') || 'null');
      if (raw && raw.enabled && Array.isArray(raw.ids) && raw.ids.length === 2) {
        if (!Array.isArray(raw.hidden)) raw.hidden = [];
        return raw;
      }
    } catch (_) {}
    return null;
  }

  function saveDualPreference() {
    try {
      const dual = ensureDual();
      localStorage.setItem('poji.dual', JSON.stringify({ enabled: dual.enabled, ids: dual.ids, hidden: dual.hidden || [] }));
    } catch (_) {}
  }

  async function switchDualTarget(id, options = {}) {
    const dual = ensureDual();
    if (!dual.enabled || !dual.ids.includes(id)) return;
    if ((dual.hidden || []).includes(id)) {
      dual.hidden = dual.hidden.filter((item) => item !== id);
      saveDualPreference();
    }
    if (dual.targetChosen && dual.activeId === id) {
      if (options.explicit) { updateComposerState(); }
      return;
    }
    // Persist the character we are leaving.
    if (state.character && dual.ids.includes(state.character.id)) {
      dual.slots[state.character.id] = snapshotCurrent();
    }
    dual.activeId = id;
    dual.targetChosen = true;
    applySlotToChat(id);
    updateComposerState();
    renderDualStage();
    resetIdleTimer();
    if (state.currentPage === 'advanced') {
      const adv = ensureAdvancedState();
      adv.slot = id === adv.bId ? 'B' : 'A';
      await loadEditChar(id);
      refreshAdvancedPage();
    }
    if (!options.silent) fireRoleLoaded(state.character);
  }

  async function enableDual(aId, bId, options = {}) {
    const dual = ensureDual();
    if (!aId || !bId || aId === bId) {
      toast('双角色模式需要选择两个不同的角色', 'error');
      return false;
    }
    if (!characterById(aId) || !characterById(bId)) {
      toast('请选择两个已存在的角色', 'error');
      return false;
    }
    const currentId = state.character?.id || '';
    const currentSnapshot = currentId && (currentId === aId || currentId === bId) ? snapshotCurrent() : null;
    try {
      const [charA, charB] = await Promise.all([
        api(`/api/characters/${encodeURIComponent(aId)}`),
        api(`/api/characters/${encodeURIComponent(bId)}`),
      ]);
      const ca = charA.character;
      const cb = charB.character;
      ensureCharAdvanced(ca); ensureCharAdvanced(cb);
      const slots = {};
      if (currentSnapshot && currentId === aId) slots[aId] = currentSnapshot;
      else slots[aId] = await latestSlotFor(ca);
      if (currentSnapshot && currentId === bId) slots[bId] = currentSnapshot;
      else slots[bId] = await latestSlotFor(cb);
      dual.enabled = true;
      dual.ids = [aId, bId];
      dual.chars = { [aId]: ca, [bId]: cb };
      dual.slots = slots;
      dual.hidden = Array.isArray(options.hidden) ? options.hidden.filter((id) => id === aId || id === bId) : [];
      if (dual.hidden.length >= 2) dual.hidden = [];
      if (visibleRoleIds().length === 0) dual.hidden = [];
      const activeId = visibleRoleIds().includes(aId) ? aId : visibleRoleIds()[0];
      const activeChar = dual.chars[activeId];
      const activeSlot = slots[activeId];
      dual.activeId = activeId;
      // Two visible characters still require an explicit target choice; a
      // restored single-character display (one hidden) can auto-select it.
      dual.targetChosen = visibleRoleIds().length === 1;
      saveDualPreference();
      state.character = activeChar;
      state.messages = activeSlot.messages.slice();
      state.sessionId = activeSlot.sessionId || null;
      state.expression = activeChar.expressions?.[activeSlot.expression] ? activeSlot.expression : (activeChar.expressions?.normal ? 'normal' : (Object.keys(activeChar.expressions || {})[0] || ''));
      state.emotion = activeSlot.emotion || activeChar.emotion_default || '平静';
      state.scene = activeChar.backgrounds?.some((bg) => bg.id === activeSlot.scene) ? activeSlot.scene : (activeChar.default_background || activeChar.backgrounds?.[0]?.id || '');
      state.innerOs = activeSlot.innerOs || '';
      state.autoScene = null;
      state.image = null;
      try { clearImage(); } catch (_) {}
      renderAll();
      renderDialogue();
      applyBackground(state.scene, false);
      applyLayout(activeChar.layout || {});
      renderCharacterEditor();
      renderCharacterList();
      renderCharacterSelect();
      refreshStory();
      updateModelBadge();
      updateComposerState();
      renderDualStage();
      renderAdvancedRoleSelectors();
      if (state.currentPage === 'advanced') refreshAdvancedPage();
      resetIdleTimer();
      if (!options.silent) toast('已载入双角色，请先在对话输入区选择对话对象');
      if (!options.restore) fireRoleLoaded(activeChar);
      return true;
    } catch (error) {
      toast(`载入双角色失败：${error.message}`, 'error');
      return false;
    }
  }

  function disableDual(options = {}) {
    const dual = ensureDual();
    if (!dual.enabled) return;
    syncDualSlot();
    dual.enabled = false;
    dual.targetChosen = false;
    dual.activeId = null;
    dual.hidden = [];
    saveDualPreference();
    renderDualStage();
    // Reset the primary layer to normal single-character layout. This is the
    // key fix for "returning to single mode makes the character disappear":
    // otherwise the stale dual x/y/scale offsets stay on #characterLayer.
    if (state.character) {
      applyLayout(state.character.layout || {});
      applyBackground(state.scene, false);
    }
    renderCharacterSelect();
    updateComposerState();
    renderDialogue();
    renderTouchBar();
    resetIdleTimer();
    if (state.currentPage === 'advanced') refreshAdvancedPage();
    if (!options.silent) toast('已退出双角色同屏，当前只显示正在对话的角色');
  }

  function setDualVisibility(id, visible) {
    const dual = ensureDual();
    if (!dual.enabled || !dual.ids.includes(id)) return false;
    const currentVisible = visibleRoleIds();
    const hidden = new Set(dual.hidden || []);
    if (visible) {
      hidden.delete(id);
    } else {
      if (currentVisible.length <= 1 && !hidden.has(id)) {
        toast('至少保留一个角色可见');
        return false;
      }
      hidden.add(id);
    }
    dual.hidden = [...hidden];
    const visibleNow = visibleRoleIds();
    if (!visibleNow.includes(dual.activeId)) {
      // The active character was hidden: switch to the remaining one and
      // make it the explicit target so single-character view is usable at once.
      dual.activeId = visibleNow[0];
      dual.targetChosen = true;
      applySlotToChat(dual.activeId);
    } else if (visibleNow.length === 1) {
      // Only one character remains: select it automatically and refresh the
      // dialogue placeholder so it no longer says "选择对话对象".
      dual.targetChosen = true;
      renderDialogue();
    }
    saveDualPreference();
    renderDualStage();
    updateComposerState();
    if (state.currentPage === 'advanced') {
      renderAdvancedSwitches();
      renderRoleTabs();
    }
    return true;
  }

  function toggleDualVisibility(id) {
    const dual = ensureDual();
    return setDualVisibility(id, (dual.hidden || []).includes(id));
  }

  function updateDualScalePanel() {
    const panel = q('#dualSizePanel');
    if (!panel) return;
    const dual = ensureDual();
    const both = Boolean(dual.enabled && dual.ids.length === 2 && visibleRoleIds().length === 2 && state.editingLayout);
    panel.hidden = !both;
    if (!both) return;
    const fill = (nameSel, inputSel, outputSel, index) => {
      const id = dual.ids[index];
      const char = dual.chars[id] || characterById(id);
      const name = q(nameSel);
      if (name) name.textContent = `${index === 0 ? 'A' : 'B'} · ${char?.name || '角色'}`;
      const value = Math.round(dualEffectiveScale(char?.layout || {}) * 100);
      const input = q(inputSel);
      if (input && document.activeElement !== input) input.value = String(value);
      const output = q(outputSel);
      if (output) output.textContent = `${value}%`;
    };
    fill('#dualSizeNameA', '#dualScaleA', '#dualScaleAValue', 0);
    fill('#dualSizeNameB', '#dualScaleB', '#dualScaleBValue', 1);
  }

  let layoutSaveTimers = {};
  function scheduleCharacterLayoutSave(char) {
    if (!char?.id) return;
    clearTimeout(layoutSaveTimers[char.id]);
    layoutSaveTimers[char.id] = setTimeout(async () => {
      const dual = ensureDual();
      const fresh = state.character?.id === char.id
        ? state.character
        : (dual.chars?.[char.id] || char);
      try {
        const data = await api(`/api/characters/${encodeURIComponent(fresh.id)}`, { method: 'POST', body: fresh });
        const saved = data.character || fresh;
        if (state.character?.id === saved.id) state.character = saved;
        if (dual.chars?.[saved.id]) dual.chars[saved.id] = saved;
        afterCharacterSaved(saved);
        updateDualScalePanel();
      } catch (error) {
        toast(`保存角色大小失败：${error.message}`, 'error');
      }
    }, 650);
  }

  function bindDualScaleEvents() {
    const bindSlider = (selector, index) => {
      q(selector)?.addEventListener('input', (event) => {
        const dual = ensureDual();
        if (!dual.enabled || dual.ids.length !== 2) return;
        const id = dual.ids[index];
        const char = dual.chars[id] || characterById(id);
        if (!char) return;
        const value = Math.max(40, Math.min(160, Number(event.target.value) || 80)) / 100;
        char.layout = { ...(char.layout || {}), dual_scale: value };
        if (state.character?.id === id) state.character = char;
        if (dual.chars[id]) dual.chars[id] = char;
        applyDualLayout();
        updateDualScalePanel();
        scheduleCharacterLayoutSave(char);
      });
    };
    bindSlider('#dualScaleA', 0);
    bindSlider('#dualScaleB', 1);

    document.addEventListener('wheel', (event) => {
      if (!state.editingLayout || !state.dual?.enabled) return;
      const layer = event.target?.closest?.('#characterLayer, #characterLayerB');
      if (!layer) return;
      const dual = ensureDual();
      let char = null;
      let isOther = false;
      if (layer.id === 'characterLayerB') {
        const otherId = dual.ids.find((id) => id !== state.character?.id);
        char = otherId ? dual.chars[otherId] : null;
        isOther = true;
      } else {
        char = state.character;
      }
      if (!char) return;
      event.preventDefault();
      const both = visibleRoleIds().length === 2;
      const current = both ? dualEffectiveScale(char.layout || {}) : Number(char.layout?.scale || 1);
      const step = event.deltaY < 0 ? 0.04 : -0.04;
      const next = Math.round((Math.max(0.4, Math.min(1.6, current + step))) * 100) / 100;
      if (both) char.layout = { ...(char.layout || {}), dual_scale: next };
      else char.layout = { ...(char.layout || {}), scale: next };
      if (state.character?.id === char.id) state.character = char;
      if (dual.chars[char.id]) dual.chars[char.id] = char;
      if (isOther || both) applyDualLayout();
      else applyLayout(char.layout);
      updateDualScalePanel();
      scheduleCharacterLayoutSave(char);
    }, { passive: false });
  }

  function onLayoutEditingChange() {
    updateDualScalePanel();
  }

  function interceptLoadCharacter(id, options = {}) {
    const dual = ensureDual();
    if (!dual.enabled) return false;
    if (dual.ids.includes(id)) {
      switchDualTarget(id, { explicit: true });
      return true;
    }
    disableDual({ silent: true });
    return false;
  }

  /* ---- role-loaded event -------------------------------------------------- */
  async function fireRoleLoaded(char) {
    if (!char || !char.advanced) return;
    const adv = ensureCharAdvanced(char);
    if (!adv.enabled) return;
    const hasLoad = (adv.blocks || []).some((b) => b && b.type === 'event_load');
    if (!hasLoad) return;
    const advState = ensureAdvancedState();
    if (advState.roleLoading) return;
    advState.roleLoading = true;
    try {
      const data = await api('/api/advanced/run', { method: 'POST', body: {
        character_id: char.id, event: 'role_loaded', message: '（角色被加载）',
        lat: state.location?.lat, lon: state.location?.lon,
        location_label: state.location?.label || state.settings?.map?.default_city || '当前位置',
        weather: state.weather || null,
      } });
      const result = data.advanced || {};
      if (result.variables && char.advanced) char.advanced.state = result.variables;
      if (state.character?.id === char.id) state.character = char;
      if (state.dual?.chars?.[char.id]) state.dual.chars[char.id] = char;
      if (advState.editChar?.id === char.id) advState.editChar = char;
      applyAdvancedUiActions(result.ui_actions || [], char.id);
      if (state.currentPage === 'advanced') {
        advState.logs = result.logs || [];
        renderAdvancedConsole(result);
      }
      renderDualStage();
    } catch (_) {
      // Role-loaded actions are optional; never block page startup.
    } finally {
      advState.roleLoading = false;
    }
  }

  async function afterAssistantReply(data) {
    const dual = ensureDual();
    if (data?.advanced?.variables && state.character?.advanced) {
      state.character.advanced.state = data.advanced.variables;
      if (dual.chars?.[state.character.id]) dual.chars[state.character.id] = state.character;
      const adv = ensureAdvancedState();
      if (adv.editChar?.id === state.character.id) adv.editChar = state.character;
    }
    if (data?.advanced?.logs?.length) {
      const adv = ensureAdvancedState();
      adv.logs = data.advanced.logs;
      if (state.currentPage === 'advanced') renderAdvancedConsole(data.advanced);
    }
    applyAdvancedUiActions(data?.advanced_ui_actions || [], state.character?.id);
    syncDualSlot();
    renderDualStage();
    renderCharacterSelect();
    updateComposerState();
  }

  function applyAdvancedUiActions(actions, fallbackId) {
    if (!Array.isArray(actions)) return;
    for (const action of actions) {
      const kind = String(action.action || '');
      const targetId = action.character_id || fallbackId || state.character?.id;
      if (kind === 'browser_open' && action.url) {
        try { openWidget('browser'); browserOpenUrl(action.url); } catch (_) { window.open(action.url, '_blank', 'noopener'); }
        continue;
      }
      if (kind === 'browser_search' && action.query) {
        try { openWidget('browser'); browserSearch(action.query); } catch (_) {}
        continue;
      }
      const isActive = targetId && state.character?.id === targetId;
      let targetChar = isActive ? state.character : (state.dual?.chars?.[targetId] || (state.advanced?.editChar?.id === targetId ? state.advanced.editChar : null));
      if (!targetChar) continue;
      if (kind === 'set_expression') {
        const expr = action.expression;
        if (expr && targetChar.expressions?.[expr]) {
          const emotion = action.emotion || targetChar.expression_labels?.[expr] || state.emotion;
          if (isActive) {
            state.expression = expr;
            state.emotion = emotion;
            setExpression(expr, emotion, true);
          }
          if (state.dual?.slots?.[targetId]) { state.dual.slots[targetId].expression = expr; state.dual.slots[targetId].emotion = emotion; }
          else if (state.advanced?.editChar?.id === targetId) { /* edit-only preview, no chat state */ }
        }
      } else if (kind === 'set_emotion') {
        const emotion = action.emotion;
        if (emotion) {
          if (isActive) {
            state.emotion = emotion;
            renderAll();
          }
          if (state.dual?.slots?.[targetId]) state.dual.slots[targetId].emotion = emotion;
        }
      } else if (kind === 'set_scene') {
        const scene = action.scene;
        if (scene && targetChar.backgrounds?.some((bg) => bg.id === scene)) {
          if (isActive) {
            state.scene = scene;
            applyBackground(scene, false);
            renderSceneSelect();
          }
          if (state.dual?.slots?.[targetId]) state.dual.slots[targetId].scene = scene;
        }
      }
    }
    renderDualStage();
  }

  /* ======================================================================
     Advanced page: role selectors, block editor
     ====================================================================== */
  function editableFor(char) {
    return Boolean(char?.advanced?.enabled && char?.advanced?.edit_mode);
  }

  function catOf(block) {
    const type = String(block?.type || '');
    if (block?.uiCat && PALETTE[block.uiCat]) return block.uiCat;
    if (type.startsWith('event_')) return 'events';
    if (type.startsWith('action_')) return 'actions';
    if (type.startsWith('control_')) return 'logic';
    if (type.startsWith('state_')) return 'state';
    return 'logic';
  }

  function defaultCondition(type = 'message_contains') {
    const base = { ...DEFAULT_CONDITION, type };
    if (type === 'variable_compare') { base.name = 'score'; base.op = '>='; base.compare = '1'; }
    if (type === 'nearby_count') { base.op = '>='; base.compare = '1'; }
    if (type === 'target_is') base.value = '';
    if (type === 'weather_contains') base.value = '雨';
    if (type === 'location_contains') base.value = '';
    if (type === 'result_contains') base.value = '';
    return base;
  }

  function createBlock(kind) {
    switch (kind) {
      case 'event_chat': return { id: uid(), type: 'event_chat', children: [] };
      case 'event_load': return { id: uid(), type: 'event_load', children: [] };
      case 'event_manual': return { id: uid(), type: 'event_manual', children: [] };
      case 'action_open_web': return { id: uid(), type: 'action_open_web', target: '', mode: 'widget' };
      case 'action_screenshot': return { id: uid(), type: 'action_screenshot', prompt: '', use_vision: true };
      case 'action_nearby': return { id: uid(), type: 'action_nearby', category: 'shopping', limit: 4 };
      case 'action_weather': return { id: uid(), type: 'action_weather' };
      case 'action_say': return { id: uid(), type: 'action_say', text: '' };
      case 'action_wait': return { id: uid(), type: 'action_wait', seconds: 1 };
      case 'control_if': return { id: uid(), type: 'control_if', condition: defaultCondition('message_contains'), children: [] };
      case 'control_if_else': return { id: uid(), type: 'control_if_else', condition: defaultCondition('message_contains'), children: [], else_children: [] };
      case 'control_repeat': return { id: uid(), type: 'control_repeat', times: 2, children: [] };
      case 'control_stop': return { id: uid(), type: 'control_stop' };
      case 'state_set': return { id: uid(), type: 'state_set', name: '变量', value: '0' };
      case 'state_change': return { id: uid(), type: 'state_change', name: '变量', value: '1' };
      case 'state_expression': return { id: uid(), type: 'state_expression', expression: '', emotion: '' };
      case 'state_scene': return { id: uid(), type: 'state_scene', scene: '' };
      case 'state_emotion': return { id: uid(), type: 'state_emotion', emotion: '开心' };
      case 'sensing_message': return { id: uid(), type: 'control_if', uiCat: 'sensing', source: 'sensing', condition: defaultCondition('message_contains'), children: [] };
      case 'sensing_var': return { id: uid(), type: 'control_if', uiCat: 'sensing', source: 'sensing', condition: defaultCondition('variable_compare'), children: [] };
      case 'sensing_nearby': return { id: uid(), type: 'control_if', uiCat: 'sensing', source: 'sensing', condition: defaultCondition('nearby_count'), children: [] };
      case 'sensing_weather': return { id: uid(), type: 'control_if', uiCat: 'sensing', source: 'sensing', condition: defaultCondition('weather_contains'), children: [] };
      case 'sensing_location': return { id: uid(), type: 'control_if', uiCat: 'sensing', source: 'sensing', condition: defaultCondition('location_contains'), children: [] };
      case 'sensing_target': return { id: uid(), type: 'control_if', uiCat: 'sensing', source: 'sensing', condition: defaultCondition('target_is'), children: [] };
      default: return null;
    }
  }

  function sampleProgram() {
    return [
      { id: uid(), type: 'event_chat', children: [
        { id: uid(), type: 'action_weather' },
        { id: uid(), type: 'action_nearby', category: 'food', limit: 4 },
        { id: uid(), type: 'state_change', name: 'chat_count', value: '1' },
        { id: uid(), type: 'control_if', condition: { ...defaultCondition('message_contains'), value: '附近' }, children: [
          { id: uid(), type: 'action_say', text: '附近我看了下，有 {{nearby_count}} 个地方：{{result}}' },
        ] },
        { id: uid(), type: 'action_say', text: '今天天气是 {{weather}}，这是我第 {{var:chat_count}} 次和你聊天。' },
      ] },
      { id: uid(), type: 'event_manual', children: [
        { id: uid(), type: 'action_open_web', target: 'https://www.bing.com', mode: 'widget' },
        { id: uid(), type: 'action_screenshot', prompt: '请简要说明屏幕上正在显示什么', use_vision: true },
        { id: uid(), type: 'action_say', text: '屏幕上看：{{result}}' },
      ] },
    ];
  }

  function findBlock(id, blocks, parent = null, parentSlot = 'children') {
    for (let index = 0; index < (blocks || []).length; index++) {
      const node = blocks[index];
      if (!node) continue;
      if (node.id === id) return { node, array: blocks, index, parent, parentSlot };
      for (const slot of ['children', 'else_children']) {
        if (Array.isArray(node[slot])) {
          const found = findBlock(id, node[slot], node, slot);
          if (found) return found;
        }
      }
    }
    return null;
  }

  function containsBlock(node, id) {
    if (!node) return false;
    if (node.id === id) return true;
    return ['children', 'else_children'].some((slot) => Array.isArray(node[slot]) && node[slot].some((child) => containsBlock(child, id)));
  }

  function appendInto(parentId, slot, node) {
    const char = state.advanced?.editChar;
    if (!char) return;
    const blocks = char.advanced.blocks;
    if (parentId === 'root') { blocks.push(node); return; }
    const found = findBlock(parentId, blocks);
    if (!found) { blocks.push(node); return; }
    const key = slot === 'else_children' ? 'else_children' : 'children';
    if (!Array.isArray(found.node[key])) found.node[key] = [];
    found.node[key].push(node);
  }

  function moveBlockTo(id, parentId, slot) {
    const char = state.advanced?.editChar;
    if (!char) return;
    const blocks = char.advanced.blocks;
    const found = findBlock(id, blocks);
    if (!found) return;
    if (parentId !== 'root') {
      const target = findBlock(parentId, blocks);
      if (!target) return;
      if (containsBlock(found.node, parentId)) return;
    }
    found.array.splice(found.index, 1);
    appendInto(parentId, slot, found.node);
  }

  function normalizeBlockForEditing(node) {
    if (!node || typeof node !== 'object') return node;
    if (!node.id) node.id = uid();
    for (const slot of ['children', 'else_children']) {
      if (Array.isArray(node[slot])) node[slot].forEach(normalizeBlockForEditing);
      else if (node[slot] !== undefined && slot === 'children') node[slot] = [];
    }
    if ((node.type === 'control_if' || node.type === 'control_if_else') && (!node.condition || typeof node.condition !== 'object')) {
      node.condition = defaultCondition('message_contains');
    }
    if (node.type === 'control_if_else' && !Array.isArray(node.else_children)) node.else_children = [];
    return node;
  }

  function collectProgramVariables(char) {
    const names = new Set();
    const adv = char?.advanced || {};
    Object.keys(adv.variables || {}).forEach((name) => names.add(name));
    Object.keys(adv.state || {}).forEach((name) => names.add(name));
    const walk = (blocks) => {
      for (const block of blocks || []) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'state_set' || block.type === 'state_change') {
          const name = String(block.name || '').trim();
          if (name) names.add(name);
        }
        walk(block.children);
        walk(block.else_children);
      }
    };
    walk(adv.blocks);
    return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
  }

  function variableEntries() {
    const adv = ensureAdvancedState();
    const char = adv.editChar;
    const system = SYSTEM_VARIABLES.map((item) => ({ ...item, kind: 'system' }));
    const user = collectProgramVariables(char).map((name) => ({
      key: `var:${name}`, placeholder: `{{var:${name}}}`, label: `变量 · ${name}`, hint: '程序变量 / 状态值', kind: 'user',
    }));
    return [...system, ...user];
  }

  function isTextInput(el) {
    return Boolean(el && el.matches && el.matches('input[data-block-field], textarea[data-block-field]') && !el.disabled && !['checkbox', 'radio', 'number'].includes(String(el.type || '').toLowerCase()));
  }

  function lastTextInput() {
    const adv = ensureAdvancedState();
    if (isTextInput(adv.lastInput) && document.contains(adv.lastInput)) return adv.lastInput;
    if (isTextInput(document.activeElement)) return document.activeElement;
    const inputs = qa('#advWorkspace input[data-block-field], #advWorkspace textarea[data-block-field]').filter(isTextInput);
    return inputs.length ? inputs[inputs.length - 1] : null;
  }

  function insertAtCursor(input, text) {
    if (!input) return false;
    const value = String(input.value || '');
    const focused = document.activeElement === input;
    const start = focused && Number.isFinite(input.selectionStart) ? input.selectionStart : value.length;
    const end = focused && Number.isFinite(input.selectionEnd) ? input.selectionEnd : start;
    input.value = value.slice(0, start) + text + value.slice(end);
    try { input.focus(); input.setSelectionRange(start + text.length, start + text.length); } catch (_) {}
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function insertPlaceholder(text, preferredInput = null) {
    const adv = ensureAdvancedState();
    if (!editableFor(adv.editChar)) { toast('请先开启“高级模式”和“编辑模式”', 'error'); return false; }
    const input = preferredInput || lastTextInput();
    if (!input) {
      toast('先添加一个带文本输入框的动作积木（如“说一句话”），或点一下要填入的输入框', 'error');
      return false;
    }
    insertAtCursor(input, text);
    adv.lastInput = input;
    return true;
  }

  function blockTextInputFor(block) {
    if (!block) return null;
    const fieldByType = {
      action_say: 'text', action_open_web: 'target', action_screenshot: 'prompt',
      state_set: 'value', state_change: 'value', state_emotion: 'emotion', state_expression: 'expression',
      state_scene: 'scene', action_wait: 'seconds', action_nearby: 'limit', control_repeat: 'times',
    };
    const scope = q(`#advWorkspace [data-block-id="${CSS.escape(block.id)}"]`);
    if (!scope) return null;
    const preferred = fieldByType[block.type];
    if (preferred) {
      const el = q(`[data-block-field="${preferred}"]`, scope);
      if (isTextInput(el)) return el;
    }
    return qa('input[data-block-field], textarea[data-block-field]', scope).find(isTextInput) || null;
  }

  function insertVariableIntoBlock(blockId, text) {
    const adv = ensureAdvancedState();
    const char = adv.editChar;
    if (!char) return false;
    const found = findBlock(blockId, char.advanced.blocks);
    if (!found) return false;
    const input = blockTextInputFor(found.node);
    if (input) return insertPlaceholder(text, input);
    return false;
  }

  function textInputAt(target) {
    const el = target?.closest?.('input[data-block-field], textarea[data-block-field]');
    return isTextInput(el) ? el : null;
  }

  function dropZoneFor(target) {
    const container = target?.closest?.('.adv-block--control, .adv-block--event');
    const zone = target?.closest?.('[data-drop-zone]');
    if (container) {
      // Dropping on a control's own header/condition area must go into that
      // control, not into an ancestor event's stack. If the pointer is inside
      // the control's own body (or a nested body), that body is the target.
      if (zone && container.contains(zone)) return { parentId: zone.dataset.parentId || 'root', slot: zone.dataset.slot || 'children', element: zone };
      return { parentId: container.dataset.blockId, slot: 'children', element: container };
    }
    if (zone) return { parentId: zone.dataset.parentId || 'root', slot: zone.dataset.slot || 'children', element: zone };
    return { parentId: 'root', slot: 'children', element: q('#advWorkspace .adv-root') };
  }

  function renderPalette() {
    const adv = ensureAdvancedState();
    const char = adv.editChar;
    const editable = editableFor(char);
    const wrap = q('#advPalette');
    if (!wrap) return;
    qa('#advPaletteTabs .adv-palette-tab').forEach((tab) => tab.classList.toggle('is-active', tab.dataset.advCat === adv.palette));
    const badge = q('#advPaletteBadge');
    if (badge) badge.textContent = ({ events: '事件', actions: '动作', logic: '逻辑', state: '状态', sensing: '侦测', variables: '变量' })[adv.palette] || '事件';
    if (adv.palette === 'variables') {
      const vars = variableEntries();
      const system = vars.filter((v) => v.kind === 'system');
      const user = vars.filter((v) => v.kind === 'user');
      const item = (entry) => `<button type="button" class="adv-palette-item adv-cat-variables adv-var-item" data-adv-var="${escapeHtml(entry.placeholder)}" data-adv-label="${escapeHtml(entry.label)}" draggable="false" ${editable ? '' : 'disabled'} title="${escapeHtml(entry.hint)} · 点击插入到当前文本框，或拖到任意文本输入框"><span>${escapeHtml(entry.label)}</span><small>${escapeHtml(entry.placeholder)}</small></button>`;
      wrap.innerHTML = [
        `<button type="button" class="adv-palette-item adv-cat-variables adv-new-var" data-adv-new-var="1" ${editable ? '' : 'disabled'} title="新建一个程序变量，并生成对应变量积木"><span>＋ 新建变量…</span><small>用于计数、开关、文本状态等</small></button>`,
        system.length ? `<div class="adv-palette-section">常用变量</div>${system.map(item).join('')}` : '',
        user.length ? `<div class="adv-palette-section">我的变量</div>${user.map(item).join('')}` : '',
        `<p class="hint adv-var-hint">点击变量积木会插入到当前/最近的文本输入框；也可以把它拖到输入框或“说一句话”积木上。占位符会在运行时替换为真实值。</p>`,
      ].join('');
      return;
    }
    const items = PALETTE[adv.palette] || EVENTS;
    wrap.innerHTML = items.map((item) => `<button type="button" class="adv-palette-item adv-cat-${adv.palette}" data-adv-kind="${escapeHtml(item.kind)}" draggable="false" ${editable ? '' : 'disabled'} title="${escapeHtml(item.hint)}"><span>${escapeHtml(item.label)}</span><small>${escapeHtml(item.hint)}</small></button>`).join('');
  }

  function renderRoleTabs() {
    const adv = ensureAdvancedState();
    const wrap = q('#advRoleTabs');
    if (!wrap) return;
    const rows = [];
    if (adv.aId) {
      const ch = characterById(adv.aId);
      rows.push(`<button type="button" class="adv-role-tab ${adv.slot === 'A' ? 'is-active' : ''}" data-adv-slot="A"><i></i>角色 A · ${escapeHtml(ch?.name || adv.aId)} <small>${adv.editChar?.id === adv.aId ? '编辑中' : '切换'}</small></button>`);
    }
    if (adv.bId) {
      const ch = characterById(adv.bId);
      rows.push(`<button type="button" class="adv-role-tab ${adv.slot === 'B' ? 'is-active' : ''}" data-adv-slot="B"><i></i>角色 B · ${escapeHtml(ch?.name || adv.bId)} <small>${adv.editChar?.id === adv.bId ? '编辑中' : '切换'}</small></button>`);
    }
    wrap.innerHTML = rows.join('') || '<span class="hint">请先选择角色。</span>';
  }

  function optionsHtml(entries, selected) {
    return entries.map(([value, label]) => `<option value="${escapeHtml(value)}"${String(value) === String(selected) ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
  }

  function condFieldHtml(cond, prefix, editable) {
    const dis = editable ? '' : ' disabled';
    const type = cond.type || 'message_contains';
    const fields = [];
    fields.push(`<select data-${prefix}-field="type"${dis}>${optionsHtml(Object.entries(CONDITION_LABELS), type)}</select>`);
    if (type === 'variable_compare') {
      fields.push(`<input data-${prefix}-field="name" value="${escapeHtml(cond.name || '')}" placeholder="变量名"${dis}>`);
      fields.push(`<select data-${prefix}-field="op"${dis}>${optionsHtml(Object.entries(OP_LABELS), cond.op || '>=')}</select>`);
      fields.push(`<input data-${prefix}-field="compare" value="${escapeHtml(cond.compare ?? '')}" placeholder="比较值"${dis}>`);
    } else if (type === 'nearby_count') {
      fields.push(`<select data-${prefix}-field="op"${dis}>${optionsHtml(Object.entries(OP_LABELS), cond.op || '>=')}</select>`);
      fields.push(`<input data-${prefix}-field="compare" value="${escapeHtml(cond.compare ?? '')}" placeholder="数量"${dis}>`);
    } else if (type !== 'always') {
      fields.push(`<input data-${prefix}-field="value" value="${escapeHtml(cond.value || '')}" placeholder="${type === 'target_is' ? '角色名 / 对话对象' : '关键词'}"${dis}>`);
    }
    return fields.join(' ');
  }

  function renderConditionEditor(block, editable) {
    const cond = block.condition || (block.condition = defaultCondition('message_contains'));
    if (!cond.second && cond.logic) cond.second = defaultCondition('message_contains');
    const dis = editable ? '' : ' disabled';
    const first = `<div class="adv-cond-row"><span>如果</span>${condFieldHtml(cond, 'cond', editable)}<label class="adv-cond-check"><input type="checkbox" data-cond-field="not" ${cond.not ? 'checked' : ''}${dis}> 不成立</label></div>`;
    const logic = `<div class="adv-cond-row"><span>条件组合</span><select data-cond-field="logic"${dis}>${optionsHtml([['', '不再加条件'], ['and', '并且'], ['or', '或者']], cond.logic || '')}</select></div>`;
    let second = '';
    if (cond.logic && cond.second) {
      second = `<div class="adv-cond-row adv-cond-row--second"><span>${cond.logic === 'and' ? '并且' : '或者'}</span>${condFieldHtml(cond.second, 'cond2', editable)}<label class="adv-cond-check"><input type="checkbox" data-cond2-field="not" ${cond.second.not ? 'checked' : ''}${dis}> 不成立</label></div>`;
    }
    return `<div class="adv-condition" data-cond-owner="${escapeHtml(block.id)}">${first}${logic}${second}</div>`;
  }

  function blockActions(node) {
    return `<span class="adv-block-actions"><button type="button" data-adv-act="up" title="上移" aria-label="上移">↑</button><button type="button" data-adv-act="down" title="下移" aria-label="下移">↓</button><button type="button" data-adv-act="delete" title="删除" aria-label="删除">×</button></span>`;
  }

  function blockFields(node, editable) {
    const dis = editable ? '' : ' disabled';
    const type = node.type;
    if (type === 'action_open_web') {
      return `<span class="adv-inline adv-inline--wide"><input data-block-field="target" value="${escapeHtml(node.target || '')}" placeholder="网址或搜索词"${dis}></span><span class="adv-inline"><select data-block-field="mode"${dis}>${optionsHtml([['widget', '内嵌浏览器'], ['local', '本机浏览器']], node.mode || 'widget')}</select></span>`;
    }
    if (type === 'action_screenshot') {
      return `<span class="adv-inline adv-inline--wide"><input data-block-field="prompt" value="${escapeHtml(node.prompt || '')}" placeholder="想重点关注什么（可选）"${dis}></span><label class="adv-cond-check"><input type="checkbox" data-block-field="use_vision" ${node.use_vision !== false ? 'checked' : ''}${dis}> 视觉理解</label>`;
    }
    if (type === 'action_nearby') {
      return `<span class="adv-inline"><select data-block-field="category"${dis}>${optionsHtml(Object.entries(CATEGORY_LABELS), node.category || 'shopping')}</select></span><span class="adv-inline adv-inline--small"><input type="number" min="1" max="12" data-block-field="limit" value="${Number(node.limit || 4)}"${dis}></span><span class="adv-inline">个</span>`;
    }
    if (type === 'action_say') {
      return `<span class="adv-inline adv-inline--wide"><input data-block-field="text" value="${escapeHtml(node.text || '')}" placeholder="要自然说出的内容，可用 {{weather}} / {{result}}"${dis}></span>`;
    }
    if (type === 'action_wait') {
      return `<span class="adv-inline adv-inline--small"><input type="number" min="0" max="5" step="0.5" data-block-field="seconds" value="${Number(node.seconds || 1)}"${dis}></span><span class="adv-inline">秒</span>`;
    }
    if (type === 'control_repeat') {
      return `<span class="adv-inline adv-inline--small"><input type="number" min="1" max="20" data-block-field="times" value="${Number(node.times || 2)}"${dis}></span><span class="adv-inline">次</span>`;
    }
    if (type === 'state_set' || type === 'state_change') {
      return `<span class="adv-inline"><input data-block-field="name" value="${escapeHtml(node.name || '变量')}" placeholder="变量名"${dis}></span><span class="adv-inline">${type === 'state_set' ? '设为' : '增加'}</span><span class="adv-inline"><input data-block-field="value" value="${escapeHtml(node.value ?? '')}" placeholder="值或 {{...}}"${dis}></span>`;
    }
    if (type === 'state_expression') {
      const char = state.advanced?.editChar;
      const entries = Object.entries(char?.expressions || {}).map(([key]) => [key, char?.expression_labels?.[key] || key]);
      if (!entries.length) return `<span class="adv-inline"><input data-block-field="expression" value="${escapeHtml(node.expression || '')}" placeholder="表情 key"${dis}></span>`;
      return `<span class="adv-inline"><select data-block-field="expression"${dis}>${optionsHtml(entries, node.expression || '')}</select></span>`;
    }
    if (type === 'state_scene') {
      const char = state.advanced?.editChar;
      const entries = (char?.backgrounds || []).map((bg) => [bg.id, bg.name || bg.id]);
      if (!entries.length) return `<span class="adv-inline"><input data-block-field="scene" value="${escapeHtml(node.scene || '')}" placeholder="场景 id"${dis}></span>`;
      return `<span class="adv-inline"><select data-block-field="scene"${dis}>${optionsHtml(entries, node.scene || '')}</select></span>`;
    }
    if (type === 'state_emotion') {
      return `<span class="adv-inline"><input data-block-field="emotion" value="${escapeHtml(node.emotion || '')}" placeholder="例如：开心"${dis}></span>`;
    }
    return '';
  }

  function childrenZone(node, slot, editable) {
    const children = Array.isArray(node[slot]) ? node[slot] : [];
    return `<div class="adv-block-body ${children.length ? '' : 'is-empty'}" data-drop-zone="1" data-parent-id="${escapeHtml(node.id)}" data-slot="${slot}">${children.map((child) => renderBlock(child, editable)).join('')}</div>`;
  }

  function renderBlock(node, editable) {
    if (!node) return '';
    normalizeBlockForEditing(node);
    const type = node.type || '';
    const cat = catOf(node);
    // Drag is handled by custom pointer events; native HTML5 drag is disabled.
    const dragAttrs = 'draggable="false"';
    const actions = editable ? blockActions(node) : '';
    const fields = blockFields(node, editable);
    if (type.startsWith('event_')) {
      const label = ({ event_chat: '当 收到对话', event_load: '当 角色被加载', event_manual: '当 点击测试运行' })[type] || '当 事件';
      return `<div class="adv-block adv-block--event adv-cat-${cat}" data-block-id="${escapeHtml(node.id)}" ${dragAttrs}><div class="adv-block-head"><span class="adv-grip" title="按住拖动积木">⋮⋮</span><span class="adv-block-label">${escapeHtml(label)}</span>${actions}</div>${childrenZone(node, 'children', editable)}</div>`;
    }
    if (type === 'action_open_web' || type === 'action_screenshot' || type === 'action_nearby' || type === 'action_weather' || type === 'action_say' || type === 'action_wait') {
      const labels = { action_open_web: '打开网页', action_screenshot: '截图理解', action_nearby: '获取附近地点', action_weather: '获取天气', action_say: '说一句话', action_wait: '等待' };
      return `<div class="adv-block adv-block--action adv-cat-${cat}" data-block-id="${escapeHtml(node.id)}" ${dragAttrs}><div class="adv-block-head"><span class="adv-grip" title="按住拖动积木">⋮⋮</span><span class="adv-block-label">${escapeHtml(labels[type] || '动作')} ${fields}</span>${actions}</div></div>`;
    }
    if (type === 'control_if' || type === 'control_if_else') {
      const condition = renderConditionEditor(node, editable);
      const first = childrenZone(node, 'children', editable);
      const elsePart = type === 'control_if_else'
        ? `<div class="adv-else-label">否则</div>${childrenZone(node, 'else_children', editable)}`
        : '';
      return `<div class="adv-block adv-block--control adv-cat-${cat}" data-block-id="${escapeHtml(node.id)}" ${dragAttrs}><div class="adv-block-head"><span class="adv-grip" title="按住拖动积木">⋮⋮</span><span class="adv-block-label">${type === 'control_if_else' ? '如果……那么 / 否则' : '如果……那么'}${node.source === 'sensing' ? '（侦测）' : ''}</span>${actions}</div>${condition}${first}${elsePart}</div>`;
    }
    if (type === 'control_repeat') {
      return `<div class="adv-block adv-block--control adv-cat-${cat}" data-block-id="${escapeHtml(node.id)}" ${dragAttrs}><div class="adv-block-head"><span class="adv-grip" title="按住拖动积木">⋮⋮</span><span class="adv-block-label">重复 ${fields}</span>${actions}</div>${childrenZone(node, 'children', editable)}</div>`;
    }
    if (type === 'control_stop') {
      return `<div class="adv-block adv-block--control adv-cat-${cat}" data-block-id="${escapeHtml(node.id)}" ${dragAttrs}><div class="adv-block-head"><span class="adv-grip" title="按住拖动积木">⋮⋮</span><span class="adv-block-label">停止程序</span>${actions}</div></div>`;
    }
    if (type === 'state_set' || type === 'state_change') {
      return `<div class="adv-block adv-block--state adv-cat-${cat}" data-block-id="${escapeHtml(node.id)}" ${dragAttrs}><div class="adv-block-head"><span class="adv-grip" title="按住拖动积木">⋮⋮</span><span class="adv-block-label">${type === 'state_set' ? '将变量' : '将变量'} ${fields}</span>${actions}</div></div>`;
    }
    if (type === 'state_expression' || type === 'state_scene' || type === 'state_emotion') {
      const labels = { state_expression: '切换表情为', state_scene: '切换场景为', state_emotion: '设置情绪为' };
      return `<div class="adv-block adv-block--state adv-cat-${cat}" data-block-id="${escapeHtml(node.id)}" ${dragAttrs}><div class="adv-block-head"><span class="adv-grip" title="按住拖动积木">⋮⋮</span><span class="adv-block-label">${labels[type]} ${fields}</span>${actions}</div></div>`;
    }
    return '';
  }

  function renderWorkspace() {
    const adv = ensureAdvancedState();
    const wrap = q('#advWorkspace');
    if (!wrap) return;
    const char = adv.editChar;
    if (!char) {
      wrap.innerHTML = '<div class="adv-empty"><svg class="icon"><use href="#i-spark"/></svg><span>先选择一个角色，再开始搭积木。</span></div>';
      return;
    }
    ensureCharAdvanced(char);
    const editable = editableFor(char);
    const blocks = char.advanced.blocks || [];
    if (!blocks.length) {
      wrap.innerHTML = `<div class="adv-root" data-drop-zone="1" data-parent-id="root" data-slot="children"><div class="adv-empty"><svg class="icon"><use href="#i-spark"/></svg><span>画布还是空的。<br>从左侧积木盒点击或拖入一个事件积木开始。</span></div></div>`;
      return;
    }
    wrap.innerHTML = `<div class="adv-root" data-drop-zone="1" data-parent-id="root" data-slot="children">${blocks.map((node) => renderBlock(node, editable)).join('')}</div>`;
  }

  function renderLockState() {
    const adv = ensureAdvancedState();
    const char = adv.editChar;
    const enabled = Boolean(char?.advanced?.enabled);
    const editMode = Boolean(char?.advanced?.edit_mode);
    const editable = enabled && editMode;
    const badge = q('#advLockBadge');
    const banner = q('#advLockBanner');
    const palette = q('#advPalette');
    if (badge) badge.hidden = editable;
    if (banner) {
      banner.hidden = editable;
      const text = !enabled ? '高级模式尚未开启：打开“高级模式”后，才能编辑并在对话中执行积木。' : '当前为只读运行模式：关闭了“编辑模式”，积木不可修改，但仍可测试运行。';
      const span = banner.querySelector('span');
      if (span) span.textContent = text;
    }
    if (palette) qa('.adv-palette-item', palette).forEach((item) => {
      item.disabled = !editable;
      item.setAttribute('draggable', 'false');
    });
    const sample = q('#advSampleButton');
    const clear = q('#advClearButton');
    if (sample) sample.disabled = !editable;
    if (clear) clear.disabled = !editable;
  }

  function renderRoleSelectors() {
    const adv = ensureAdvancedState();
    const aSel = q('#advRoleA');
    const bSel = q('#advRoleB');
    if (!aSel || !bSel) return;
    const all = state.characters || [];
    const entries = all.map((c) => [c.id, c.name || c.id]);
    if (!adv.aId) adv.aId = state.character?.id || all[0]?.id || '';
    if (!adv.bId) adv.bId = all.find((c) => c.id !== adv.aId)?.id || '';
    if (adv.aId === adv.bId) adv.bId = all.find((c) => c.id !== adv.aId)?.id || '';
    aSel.innerHTML = optionsHtml(entries, adv.aId);
    bSel.innerHTML = entries.length ? optionsHtml(entries, adv.bId) : '';
    aSel.value = adv.aId;
    bSel.value = adv.bId;
    bSel.disabled = all.length < 2;
    const dualSwitch = q('#advDualSwitch');
    if (dualSwitch) {
      dualSwitch.checked = Boolean(state.dual?.enabled);
      dualSwitch.disabled = all.length < 2;
    }
    const note = q('#advStripNote');
    if (note) {
      note.textContent = all.length < 2
        ? '当前角色库只有一个角色：请先在“角色”页新建/导入第二个角色，才能使用双角色同屏。'
        : '开启“高级模式”后，角色在对话中会执行“当收到对话”积木；关闭“编辑模式”后画布只读，仍可测试与运行。双角色同屏时，进入对话后必须先在下拉列表选定对话对象。';
    }
  }

  function renderAdvancedSwitches() {
    const adv = ensureAdvancedState();
    const char = adv.editChar;
    const enabledSw = q('#advEnabledSwitch');
    const editSw = q('#advEditSwitch');
    if (enabledSw) {
      enabledSw.checked = Boolean(char?.advanced?.enabled);
      enabledSw.disabled = !char;
    }
    if (editSw) {
      editSw.checked = Boolean(char?.advanced?.edit_mode);
      editSw.disabled = !char || !char?.advanced?.enabled;
    }
    const dual = ensureDual();
    const dualReady = Boolean(dual.enabled && dual.ids.length === 2);
    const visible = visibleRoleIds();
    const setShow = (id, roleId) => {
      const sw = q(id);
      if (!sw) return;
      const hidden = (dual.hidden || []).includes(roleId);
      sw.checked = dualReady && !hidden;
      sw.disabled = !dualReady || (sw.checked && visible.length <= 1);
    };
    setShow('#advShowA', adv.aId);
    setShow('#advShowB', adv.bId);
    const editTitle = q('#advEditTitle');
    const editSub = q('#advEditSubtitle');
    if (editTitle && char) {
      editTitle.textContent = `正在编辑：${adv.slot === 'B' ? '角色 B' : '角色 A'} · ${char.name || char.id}`;
      editSub.textContent = `${char.id} · ${char.advanced?.enabled ? '高级模式已开启' : '高级模式未开启'} · ${char.advanced?.edit_mode ? '可编辑' : '只读'}`;
    }
  }

  function renderConsoleEmpty() {
    const box = q('#advConsole');
    if (box) box.innerHTML = '<p class="hint">点击“测试运行”执行“当点击测试运行”事件；开启高级模式后，在对话里发送消息会触发“当收到对话”事件。</p>';
    const st = q('#advRunStatus');
    if (st) st.textContent = '尚未运行';
  }

  function renderAdvancedConsole(result) {
    const box = q('#advConsole');
    if (!box) return;
    const logs = Array.isArray(result?.logs) ? result.logs : [];
    if (!logs.length) {
      box.innerHTML = '<p class="hint">程序已执行，但没有产生日志（请检查事件积木是否匹配触发事件）。</p>';
    } else {
      box.innerHTML = logs.map((entry) => {
        const cls = entry.ok === false ? 'is-error' : (entry.action === 'say' ? 'is-say' : '');
        const detail = String(entry.detail || entry.error || '');
        return `<div class="adv-log-line ${cls}"><span class="adv-log-dot"></span><strong>${escapeHtml(entry.label || entry.action || '积木')}</strong><span>${escapeHtml(detail)}</span></div>`;
      }).join('');
    }
    const st = q('#advRunStatus');
    if (st) st.textContent = result?.triggered === false ? '未触发事件' : `已运行 · ${Number(result?.steps || 0)} 步`;
  }

  function refreshAdvancedPage() {
    const adv = ensureAdvancedState();
    renderRoleSelectors();
    renderAdvancedSwitches();
    renderRoleTabs();
    renderPalette();
    renderWorkspace();
    renderLockState();
  }

  function scheduleAdvancedSave() {
    const adv = ensureAdvancedState();
    adv.dirty = true;
    clearTimeout(adv.saveTimer);
    adv.saveTimer = setTimeout(() => { saveAdvancedProgram({ silent: true }).catch(() => {}); }, 900);
  }

  async function saveAdvancedProgram(options = {}) {
    const adv = ensureAdvancedState();
    const char = adv.editChar || state.character;
    if (!char) return null;
    ensureCharAdvanced(char);
    clearTimeout(adv.saveTimer);
    try {
      const data = await api(`/api/characters/${encodeURIComponent(char.id)}`, { method: 'POST', body: char });
      const saved = data.character;
      ensureCharAdvanced(saved);
      adv.editChar = saved;
      adv.dirty = false;
      if (state.character?.id === saved.id) state.character = saved;
      if (state.dual?.chars?.[saved.id]) state.dual.chars[saved.id] = saved;
      if (state.dual?.slots?.[saved.id] && !state.dual.slots[saved.id].messages?.length) state.dual.slots[saved.id] = makeFreshSlot(saved);
      const idx = state.characters.findIndex((c) => c.id === saved.id);
      if (idx >= 0) state.characters[idx] = { ...state.characters[idx], name: saved.name, subtitle: saved.subtitle, avatar: saved.expressions?.normal };
      renderAdvancedSwitches();
      renderLockState();
      renderDualStage();
      if (!options.silent) toast('高级程序已保存');
      return saved;
    } catch (error) {
      if (!options.silent) toast(`保存失败：${error.message}`, 'error');
      throw error;
    }
  }

  async function selectProgramSlot(slot) {
    const adv = ensureAdvancedState();
    const id = slot === 'B' ? adv.bId : adv.aId;
    if (!id) return;
    adv.slot = slot === 'B' ? 'B' : 'A';
    adv.editChar = null;
    await loadEditChar(id);
    refreshAdvancedPage();
  }

  async function loadEditChar(id) {
    const adv = ensureAdvancedState();
    if (!id) {
      adv.editChar = null;
      return;
    }
    try {
      let char = null;
      if (state.character?.id === id) char = state.character;
      else if (state.dual?.chars?.[id]) char = state.dual.chars[id];
      else {
        const data = await api(`/api/characters/${encodeURIComponent(id)}`);
        char = data.character;
      }
      ensureCharAdvanced(char);
      adv.editChar = char;
      if (state.dual?.chars) state.dual.chars[id] = char;
    } catch (error) {
      toast(`读取角色失败：${error.message}`, 'error');
      adv.editChar = null;
    }
  }

  function currentBlockId(el) {
    const block = el.closest('[data-block-id]');
    return block ? block.dataset.blockId : '';
  }

  function updateBlockField(input) {
    const adv = ensureAdvancedState();
    const char = adv.editChar;
    if (!char) return;
    const id = currentBlockId(input);
    const found = findBlock(id, char.advanced.blocks);
    if (!found) return;
    const field = input.dataset.blockField;
    let value = input.type === 'checkbox' ? input.checked : input.value;
    if (field === 'limit' || field === 'times') value = Math.max(1, Number(value) || 1);
    if (field === 'seconds') value = Math.max(0, Math.min(5, Number(value) || 0));
    found.node[field] = value;
    scheduleAdvancedSave();
  }

  function updateCondField(input, isSecond) {
    const adv = ensureAdvancedState();
    const char = adv.editChar;
    if (!char) return;
    const id = currentBlockId(input);
    const found = findBlock(id, char.advanced.blocks);
    if (!found) return;
    const node = found.node;
    if (!node.condition) node.condition = defaultCondition('message_contains');
    const cond = node.condition;
    if (isSecond) {
      if (!cond.second) cond.second = defaultCondition('message_contains');
      const field = input.dataset.cond2Field;
      if (!field) return;
      cond.second[field] = input.type === 'checkbox' ? input.checked : input.value;
      if (field === 'type') renderWorkspace();
    } else {
      const field = input.dataset.condField;
      if (!field) return;
      if (field === 'logic') {
        cond.logic = input.value;
        cond.second = cond.logic ? (cond.second || defaultCondition('message_contains')) : null;
        renderWorkspace();
      } else {
        cond[field] = input.type === 'checkbox' ? input.checked : input.value;
        if (field === 'type') renderWorkspace();
      }
    }
    scheduleAdvancedSave();
  }

  function handleWorkspaceClick(event) {
    const actBtn = event.target.closest('[data-adv-act]');
    if (actBtn) {
      event.preventDefault();
      event.stopPropagation();
      const adv = ensureAdvancedState();
      const char = adv.editChar;
      if (!char || !editableFor(char)) return;
      const id = currentBlockId(actBtn);
      const found = findBlock(id, char.advanced.blocks);
      if (!found) return;
      const act = actBtn.dataset.advAct;
      if (act === 'delete') {
        found.array.splice(found.index, 1);
      } else if (act === 'up' && found.index > 0) {
        [found.array[found.index - 1], found.array[found.index]] = [found.array[found.index], found.array[found.index - 1]];
      } else if (act === 'down' && found.index < found.array.length - 1) {
        [found.array[found.index + 1], found.array[found.index]] = [found.array[found.index], found.array[found.index + 1]];
      }
      renderWorkspace();
      scheduleAdvancedSave();
      return;
    }
    const block = event.target.closest('[data-block-id]');
    if (block && !event.target.closest('input, select, button, label')) {
      // Clicking block background does nothing; kept for future selection.
    }
  }

  function bindWorkspaceEvents() {
    const workspace = q('#advWorkspace');
    if (!workspace) return;
    workspace.addEventListener('click', handleWorkspaceClick);
    workspace.addEventListener('focusin', (event) => {
      if (isTextInput(event.target)) ensureAdvancedState().lastInput = event.target;
    });
    workspace.addEventListener('change', (event) => {
      const input = event.target;
      if (input.dataset.blockField) { updateBlockField(input); return; }
      if (input.dataset.condField) { updateCondField(input, false); return; }
      if (input.dataset.cond2Field) { updateCondField(input, true); return; }
    });
    workspace.addEventListener('input', (event) => {
      const input = event.target;
      if (input.dataset.blockField && input.type !== 'checkbox') updateBlockField(input);
      if (input.dataset.condField && input.tagName === 'INPUT' && input.type !== 'checkbox' && input.dataset.condField !== 'type') {
        const adv = ensureAdvancedState();
        const char = adv.editChar;
        if (!char) return;
        const found = findBlock(currentBlockId(input), char.advanced.blocks);
        if (!found) return;
        found.node.condition[input.dataset.condField] = input.value;
        scheduleAdvancedSave();
      }
      if (input.dataset.cond2Field && input.tagName === 'INPUT' && input.type !== 'checkbox') {
        const adv = ensureAdvancedState();
        const char = adv.editChar;
        if (!char) return;
        const found = findBlock(currentBlockId(input), char.advanced.blocks);
        if (!found) return;
        if (!found.node.condition.second) found.node.condition.second = defaultCondition('message_contains');
        found.node.condition.second[input.dataset.cond2Field] = input.value;
        scheduleAdvancedSave();
      }
    });
    workspace.addEventListener('dragstart', (event) => {
      const item = event.target.closest('.adv-block');
      const adv = ensureAdvancedState();
      if (!item || !editableFor(adv.editChar)) { event.preventDefault(); return; }
      const id = item.dataset.blockId;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-poji-advanced', JSON.stringify({ source: 'block', id }));
      item.classList.add('is-dragging');
      document.body.classList.add('is-adv-block-dragging');
    });
    workspace.addEventListener('dragend', (event) => {
      event.target.closest('.adv-block')?.classList.remove('is-dragging');
      qa('.is-dragover, .is-var-drop', workspace).forEach((el) => el.classList.remove('is-dragover', 'is-var-drop'));
      document.body.classList.remove('is-adv-block-dragging', 'is-adv-var-dragging');
    });
    workspace.addEventListener('dragenter', (event) => {
      const adv = ensureAdvancedState();
      if (!editableFor(adv.editChar)) return;
      if (!event.target.closest('#advWorkspace')) return;
      // Chromium only starts firing `drop` when dragenter/dragover are both
      // cancelled; without this, real mouse drags show a move cursor but never
      // deliver the blocks.
      event.preventDefault();
    });
    workspace.addEventListener('dragover', (event) => {
      const adv = ensureAdvancedState();
      if (!editableFor(adv.editChar)) return;
      // Variables may be dropped straight onto a text field; other blocks can
      // be dropped on a stack, a control/event header, or anywhere inside a
      // control block (which acts as its inner stack).
      const input = textInputAt(event.target);
      const targetInfo = dropZoneFor(event.target);
      if (!input && !targetInfo && !event.target.closest('.adv-block, [data-drop-zone], #advWorkspace')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      qa('.is-dragover, .is-var-drop', workspace).forEach((el) => el.classList.remove('is-dragover', 'is-var-drop'));
      if (input) input.classList.add('is-var-drop');
      else if (targetInfo?.element) targetInfo.element.classList.add('is-dragover');
    });
    workspace.addEventListener('dragleave', (event) => {
      const target = event.target.closest('[data-drop-zone], .adv-block--control, .adv-block--event, input[data-block-field]');
      if (!target) return;
      if (!event.relatedTarget || !target.contains(event.relatedTarget)) target.classList.remove('is-dragover', 'is-var-drop');
    });
    workspace.addEventListener('drop', (event) => {
      const adv = ensureAdvancedState();
      const char = adv.editChar;
      if (!char || !editableFor(char)) return;
      let payload = null;
      try { payload = JSON.parse(event.dataTransfer.getData('application/x-poji-advanced') || 'null'); } catch (_) {}
      if (!payload) return;
      event.preventDefault();
      qa('.is-dragover, .is-var-drop', workspace).forEach((el) => el.classList.remove('is-dragover', 'is-var-drop'));
      document.body.classList.remove('is-adv-block-dragging', 'is-adv-var-dragging');
      const input = textInputAt(event.target);
      if (payload.source === 'variable') {
        const placeholder = String(payload.placeholder || '');
        if (!placeholder) return;
        if (input) {
          insertPlaceholder(placeholder, input);
          return;
        }
        const block = event.target.closest('.adv-block');
        if (block && insertVariableIntoBlock(block.dataset.blockId, placeholder)) return;
        insertPlaceholder(placeholder);
        return;
      }
      const targetInfo = dropZoneFor(event.target);
      if (!targetInfo) return;
      if (payload.source === 'palette') {
        const block = createBlock(payload.kind);
        if (block) appendInto(targetInfo.parentId, targetInfo.slot, block);
      } else if (payload.source === 'block' && payload.id) {
        moveBlockTo(payload.id, targetInfo.parentId, targetInfo.slot);
      } else {
        return;
      }
      renderWorkspace();
      scheduleAdvancedSave();
    });
  }

  /* ---- Pointer-based drag & drop (more reliable than native HTML5 DnD) ----
     Native dragstart/drop proved flaky across real browsers/OS input methods,
     so blocks and variables are moved with pointer events instead. Palette
     clicks still add blocks / insert variables; a pointer move beyond a small
     threshold starts a floating ghost and drop target resolution. */
  let pointerDrag = null;
  let suppressClickUntil = 0;

  function pointerEditable() {
    return editableFor(ensureAdvancedState().editChar);
  }

  function clearPointerHighlights() {
    qa('.is-dragover, .is-var-drop', document).forEach((el) => el.classList.remove('is-dragover', 'is-var-drop'));
  }

  function cleanupPointerDrag() {
    if (!pointerDrag) return;
    pointerDrag.ghost?.remove();
    qa('.is-drag-source', document).forEach((el) => el.classList.remove('is-drag-source'));
    clearPointerHighlights();
    document.body.classList.remove('is-adv-pointer-dragging');
    pointerDrag = null;
  }

  function makeDragGhost(label, variable) {
    const ghost = document.createElement('div');
    ghost.className = `adv-drag-ghost${variable ? ' adv-drag-ghost--var' : ''}`;
    ghost.innerHTML = `<span>${escapeHtml(label || '拖动积木')}</span>`;
    document.body.appendChild(ghost);
    return ghost;
  }

  function placeDragGhost(ghost, x, y) {
    if (!ghost) return;
    ghost.style.left = `${x + 14}px`;
    ghost.style.top = `${y + 12}px`;
  }

  function beginPointerDrag(event, data) {
    if (event.button != null && event.button !== 0) return;
    if (event.pointerType === 'mouse' && event.buttons === 0) return;
    if (!pointerEditable()) return;
    pointerDrag = {
      ...data,
      startX: event.clientX,
      startY: event.clientY,
      started: false,
      ghost: null,
    };
  }

  function pointerDragMove(event) {
    const p = pointerDrag;
    if (!p) return;
    if (!p.started) {
      if (Math.hypot(event.clientX - p.startX, event.clientY - p.startY) < 6) return;
      p.started = true;
      suppressClickUntil = Date.now() + 450;
      document.body.classList.add('is-adv-pointer-dragging');
      p.ghost = makeDragGhost(p.label, p.source === 'variable');
      if (p.source === 'block') {
        const source = q(`#advWorkspace [data-block-id="${CSS.escape(p.id)}"]`);
        source?.classList.add('is-drag-source');
      }
      if (event.cancelable) event.preventDefault();
    }
    placeDragGhost(p.ghost, event.clientX, event.clientY);
    const workspace = q('#advWorkspace');
    const wsRect = workspace?.getBoundingClientRect();
    if (wsRect && workspace) {
      if (event.clientY < wsRect.top + 46) workspace.scrollTop -= 18;
      else if (event.clientY > wsRect.bottom - 46) workspace.scrollTop += 18;
    }
    const el = document.elementFromPoint(event.clientX, event.clientY);
    clearPointerHighlights();
    if (p.source === 'variable') {
      const input = textInputAt(el);
      if (input) input.classList.add('is-var-drop');
      else {
        const block = el?.closest?.('.adv-block');
        if (block) block.classList.add('is-dragover');
      }
    } else {
      const targetInfo = dropZoneFor(el);
      if (targetInfo?.element) targetInfo.element.classList.add('is-dragover');
    }
  }

  function pointerDragEnd(event) {
    const p = pointerDrag;
    if (!p) return;
    if (!p.started) { pointerDrag = null; return; }
    // Suppress the synthetic click that follows pointerup, especially for
    // long drags where the dragstart timestamp is already old.
    suppressClickUntil = Date.now() + 450;
    const workspace = q('#advWorkspace');
    const el = document.elementFromPoint(event.clientX, event.clientY);
    cleanupPointerDrag();
    if (!workspace || !el || !workspace.contains(el)) return;
    if (p.source === 'variable') {
      const placeholder = String(p.placeholder || '');
      if (!placeholder) return;
      const input = textInputAt(el);
      if (input) { insertPlaceholder(placeholder, input); return; }
      const block = el.closest('.adv-block');
      if (block && insertVariableIntoBlock(block.dataset.blockId, placeholder)) return;
      insertPlaceholder(placeholder);
      return;
    }
    const targetInfo = dropZoneFor(el);
    if (!targetInfo) return;
    if (p.source === 'palette') {
      const block = createBlock(p.kind);
      if (block) appendInto(targetInfo.parentId, targetInfo.slot, block);
      else return;
    } else if (p.source === 'block' && p.id) {
      moveBlockTo(p.id, targetInfo.parentId, targetInfo.slot);
    } else {
      return;
    }
    renderWorkspace();
    scheduleAdvancedSave();
  }

  function bindPointerDragEvents() {
    const palette = q('#advPalette');
    const workspace = q('#advWorkspace');
    const paletteWrap = q('#advPaletteTabs') || palette;
    // Pointer down on a palette block/variable prepares a custom drag; a plain
    // click is still handled by the existing click handler.
    (palette || document).addEventListener('pointerdown', (event) => {
      if (event.button != null && event.button !== 0) return;
      if (!pointerEditable()) return;
      const target = event.target;
      if (target.closest('[data-adv-new-var]')) return;
      const varItem = target.closest('[data-adv-var]');
      if (varItem && !varItem.disabled) {
        beginPointerDrag(event, {
          source: 'variable',
          placeholder: varItem.dataset.advVar || '',
          label: varItem.dataset.advLabel || '变量',
        });
        return;
      }
      const item = target.closest('[data-adv-kind]');
      if (!item || item.disabled) return;
      const label = item.querySelector('span')?.textContent || '积木';
      beginPointerDrag(event, { source: 'palette', kind: item.dataset.advKind, label });
    });
    (workspace || document).addEventListener('pointerdown', (event) => {
      if (event.button != null && event.button !== 0) return;
      if (!pointerEditable()) return;
      const target = event.target;
      if (target.closest('input, select, textarea, button, label, a')) return;
      const block = target.closest('.adv-block');
      if (!block) return;
      const label = block.querySelector(':scope > .adv-block-head .adv-block-label')?.textContent?.trim() || '积木';
      beginPointerDrag(event, { source: 'block', id: block.dataset.blockId, label });
    });
    document.addEventListener('pointermove', pointerDragMove, { passive: false });
    document.addEventListener('pointerup', pointerDragEnd);
    document.addEventListener('pointercancel', cleanupPointerDrag);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && pointerDrag) cleanupPointerDrag();
    });
    window.addEventListener('blur', cleanupPointerDrag);
    // A drag ends with a click on some browsers; swallow that click so it does
    // not accidentally trigger a palette add, delete button, or input.
    document.addEventListener('click', (event) => {
      if (Date.now() < suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
  }

  function defaultPaletteTarget(kind) {
    const char = state.advanced?.editChar;
    const blocks = char?.advanced?.blocks || [];
    // Event hats always live at root. Other blocks are added to the last event
    // stack so a single click produces a runnable program instead of an
    // orphaned block outside every event.
    if (kind.startsWith('event_') || !blocks.length) return { parentId: 'root', slot: 'children' };
    const events = [...blocks].reverse().filter((b) => b && String(b.type || '').startsWith('event_'));
    if (events.length) return { parentId: events[0].id, slot: 'children' };
    return { parentId: 'root', slot: 'children' };
  }

  function bindPaletteEvents() {
    const palette = q('#advPalette');
    if (!palette) return;
    palette.addEventListener('click', (event) => {
      const adv = ensureAdvancedState();
      if (!editableFor(adv.editChar)) return;
      const newVar = event.target.closest('[data-adv-new-var]');
      if (newVar) {
        const raw = prompt('变量名（用于计数/开关/文本状态，例如 mood、visit_count）');
        const name = String(raw || '').trim().slice(0, 30);
        if (!name) return;
        ensureCharAdvanced(adv.editChar);
        if (!adv.editChar.advanced.variables) adv.editChar.advanced.variables = {};
        if (!adv.editChar.advanced.state) adv.editChar.advanced.state = {};
        if (!(name in adv.editChar.advanced.variables)) adv.editChar.advanced.variables[name] = 0;
        if (!(name in adv.editChar.advanced.state)) adv.editChar.advanced.state[name] = adv.editChar.advanced.variables[name];
        scheduleAdvancedSave();
        renderPalette();
        toast(`已新建变量「${name}」，可在变量积木里使用`);
        return;
      }
      const varItem = event.target.closest('[data-adv-var]');
      if (varItem) {
        insertPlaceholder(varItem.dataset.advVar || '');
        return;
      }
      const item = event.target.closest('[data-adv-kind]');
      if (!item) return;
      const block = createBlock(item.dataset.advKind);
      if (!block) return;
      const target = defaultPaletteTarget(item.dataset.advKind);
      appendInto(target.parentId, target.slot, block);
      renderWorkspace();
      scheduleAdvancedSave();
      const ws = q('#advWorkspace');
      if (ws) ws.scrollTop = ws.scrollHeight;
    });
    palette.addEventListener('dragstart', (event) => {
      const varItem = event.target.closest('[data-adv-var]');
      if (varItem) {
        const adv = ensureAdvancedState();
        if (!editableFor(adv.editChar)) { event.preventDefault(); return; }
        event.dataTransfer.effectAllowed = 'copy';
        event.dataTransfer.setData('application/x-poji-advanced', JSON.stringify({ source: 'variable', placeholder: varItem.dataset.advVar || '', label: varItem.dataset.advLabel || '' }));
        document.body.classList.add('is-adv-var-dragging');
        return;
      }
      const item = event.target.closest('[data-adv-kind]');
      if (!item) return;
      const adv = ensureAdvancedState();
      if (!editableFor(adv.editChar)) { event.preventDefault(); return; }
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData('application/x-poji-advanced', JSON.stringify({ source: 'palette', kind: item.dataset.advKind }));
      document.body.classList.add('is-adv-block-dragging');
    });
    palette.addEventListener('dragend', () => {
      document.body.classList.remove('is-adv-block-dragging', 'is-adv-var-dragging');
    });
  }

  function bindStaticAdvancedEvents() {
    qa('#advPaletteTabs .adv-palette-tab').forEach((tab) => tab.addEventListener('click', () => {
      const adv = ensureAdvancedState();
      adv.palette = tab.dataset.advCat;
      renderPalette();
    }));
    q('#advRoleA')?.addEventListener('change', async (event) => {
      const adv = ensureAdvancedState();
      adv.aId = event.target.value;
      if (adv.bId === adv.aId) {
        adv.bId = (state.characters || []).find((c) => c.id !== adv.aId)?.id || '';
        const b = q('#advRoleB'); if (b) b.value = adv.bId;
      }
      if (state.dual?.enabled) {
        const ok = await enableDual(adv.aId, adv.bId, { silent: true });
        if (!ok) { renderRoleSelectors(); return; }
      }
      adv.slot = 'A';
      await loadEditChar(adv.aId);
      refreshAdvancedPage();
    });
    q('#advRoleB')?.addEventListener('change', async (event) => {
      const adv = ensureAdvancedState();
      adv.bId = event.target.value;
      if (adv.aId === adv.bId) {
        adv.aId = (state.characters || []).find((c) => c.id !== adv.bId)?.id || '';
        const a = q('#advRoleA'); if (a) a.value = adv.aId;
      }
      if (state.dual?.enabled) {
        const ok = await enableDual(adv.aId, adv.bId, { silent: true });
        if (!ok) { renderRoleSelectors(); return; }
      }
      adv.slot = 'B';
      await loadEditChar(adv.bId);
      refreshAdvancedPage();
    });
    q('#advDualSwitch')?.addEventListener('change', async (event) => {
      const adv = ensureAdvancedState();
      if (event.target.checked) {
        const ok = await enableDual(adv.aId, adv.bId, { silent: true });
        if (!ok) event.target.checked = false;
      } else {
        disableDual({ silent: true });
      }
      refreshAdvancedPage();
    });
    const bindVisibilitySwitch = (selector, roleKey) => {
      q(selector)?.addEventListener('change', (event) => {
        const adv = ensureAdvancedState();
        const roleId = roleKey === 'A' ? adv.aId : adv.bId;
        if (!roleId) { event.target.checked = false; return; }
        const ok = setDualVisibility(roleId, event.target.checked);
        if (!ok) event.target.checked = !event.target.checked;
        renderAdvancedSwitches();
      });
    };
    bindVisibilitySwitch('#advShowA', 'A');
    bindVisibilitySwitch('#advShowB', 'B');
    const bindChatVisibility = (selector, index) => {
      q(selector)?.addEventListener('click', () => {
        const dual = ensureDual();
        if (!dual.enabled || dual.ids.length !== 2) return;
        toggleDualVisibility(dual.ids[index]);
      });
    };
    bindChatVisibility('#chatVisA', 0);
    bindChatVisibility('#chatVisB', 1);
    q('#advEnabledSwitch')?.addEventListener('change', (event) => {
      const adv = ensureAdvancedState();
      if (!adv.editChar) return;
      ensureCharAdvanced(adv.editChar);
      adv.editChar.advanced.enabled = event.target.checked;
      renderAdvancedSwitches();
      renderLockState();
      renderWorkspace();
      renderPalette();
      scheduleAdvancedSave();
    });
    q('#advEditSwitch')?.addEventListener('change', (event) => {
      const adv = ensureAdvancedState();
      if (!adv.editChar) return;
      ensureCharAdvanced(adv.editChar);
      adv.editChar.advanced.edit_mode = event.target.checked;
      renderAdvancedSwitches();
      renderLockState();
      renderWorkspace();
      renderPalette();
      scheduleAdvancedSave();
    });
    q('#advSaveButton')?.addEventListener('click', async () => {
      try { await saveAdvancedProgram({ silent: false }); } catch (_) {}
    });
    q('#advRunButton')?.addEventListener('click', runManualProgram);
    q('#advEnterChatButton')?.addEventListener('click', () => {
      switchPage('chat');
      if (isWaitingForTarget()) {
        setTimeout(() => { q('#chatTargetSelect')?.focus(); }, 200);
        toast('已进入双角色对话，请先选择对话对象');
      }
    });
    q('#advSampleButton')?.addEventListener('click', () => {
      const adv = ensureAdvancedState();
      if (!adv.editChar || !editableFor(adv.editChar)) return;
      if ((adv.editChar.advanced.blocks || []).length && !confirm('用示例程序替换当前画布中的积木？')) return;
      adv.editChar.advanced.blocks = sampleProgram();
      renderWorkspace();
      scheduleAdvancedSave();
      toast('示例程序已载入：包含天气、附近地点、变量、逻辑和截图理解');
    });
    q('#advClearButton')?.addEventListener('click', () => {
      const adv = ensureAdvancedState();
      if (!adv.editChar || !editableFor(adv.editChar)) return;
      if (!confirm('清空当前角色的全部积木？（变量状态保留）')) return;
      adv.editChar.advanced.blocks = [];
      renderWorkspace();
      scheduleAdvancedSave();
    });
    q('#advRoleTabs')?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-adv-slot]');
      if (!btn) return;
      selectProgramSlot(btn.dataset.advSlot);
    });
    q('#chatTargetSelect')?.addEventListener('change', (event) => {
      const id = event.target.value;
      if (id) switchDualTarget(id, { explicit: true });
    });
    bindPaletteEvents();
    bindWorkspaceEvents();
    bindPointerDragEvents();
    bindDualScaleEvents();
  }

  async function runManualProgram() {
    const adv = ensureAdvancedState();
    const char = adv.editChar;
    if (!char || adv.running) return;
    adv.running = true;
    const btn = q('#advRunButton');
    const old = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.textContent = '运行中…'; }
    try {
      await saveAdvancedProgram({ silent: true });
      const body = {
        character_id: char.id, event: 'manual',
        message: q('#advTestMessage')?.value || '测试运行',
        lat: state.location?.lat, lon: state.location?.lon,
        location_label: state.location?.label || state.settings?.map?.default_city || '当前位置',
        weather: state.weather || null,
      };
      const data = await api('/api/advanced/run', { method: 'POST', body });
      const result = data.advanced || {};
      if (result.variables && char.advanced) char.advanced.state = result.variables;
      if (state.character?.id === char.id) state.character.advanced.state = result.variables || {};
      if (state.dual?.chars?.[char.id]) state.dual.chars[char.id] = char;
      adv.editChar = char;
      adv.logs = result.logs || [];
      applyAdvancedUiActions(result.ui_actions || [], char.id);
      renderAdvancedConsole(result);
      refreshAdvancedPage();
      toast(result.triggered === false ? '没有匹配“当点击测试运行”的事件积木' : '测试运行完成', result.triggered === false ? 'error' : 'ok');
    } catch (error) {
      toast(`测试运行失败：${error.message}`, 'error');
      const box = q('#advConsole');
      if (box) box.innerHTML = `<p class="hint">运行失败：${escapeHtml(error.message)}</p>`;
      const st = q('#advRunStatus'); if (st) st.textContent = '运行失败';
    } finally {
      adv.running = false;
      if (btn) { btn.disabled = false; btn.innerHTML = old; }
    }
  }

  /* ======================================================================
     Page lifecycle / hooks
     ====================================================================== */
  async function onPageEnter() {
    const adv = ensureAdvancedState();
    const dual = ensureDual();
    if (!adv.aId) adv.aId = state.character?.id || state.characters?.[0]?.id || '';
    if (!adv.bId) adv.bId = state.characters?.find((c) => c.id !== adv.aId)?.id || '';
    if (dual.enabled && dual.ids.length === 2) {
      adv.aId = dual.ids[0];
      adv.bId = dual.ids[1];
      adv.slot = (state.character?.id === adv.bId) ? 'B' : 'A';
      if (state.character) syncDualSlot();
    } else if (!adv.editChar || (adv.slot === 'A' && adv.editChar.id !== adv.aId) || (adv.slot === 'B' && adv.editChar.id !== adv.bId)) {
      adv.slot = 'A';
      await loadEditChar(adv.aId);
    }
    const wantEditId = adv.slot === 'B' ? adv.bId : adv.aId;
    if (wantEditId && (!adv.editChar || adv.editChar.id !== wantEditId)) await loadEditChar(wantEditId);
    refreshAdvancedPage();
    if (adv.logs && adv.logs.length) renderAdvancedConsole({ logs: adv.logs, steps: 0 });
    else renderConsoleEmpty();
  }

  function onPageLeave() {
    const adv = ensureAdvancedState();
    if (adv.dirty) saveAdvancedProgram({ silent: true }).catch(() => {});
  }

  async function afterCharacterSaved(char) {
    if (!char) return;
    const adv = ensureAdvancedState();
    const dual = ensureDual();
    if (dual.chars && dual.chars[char.id]) dual.chars[char.id] = char;
    if (adv.editChar?.id === char.id) adv.editChar = char;
    if (state.character?.id === char.id) state.character = char;
    if (state.currentPage === 'advanced') {
      renderAdvancedSwitches();
      renderRoleTabs();
      renderLockState();
    }
    renderDualStage();
    if (state.currentPage === 'chat') updateComposerState();
  }

  function onCharactersChanged() {
    const adv = ensureAdvancedState();
    const dual = ensureDual();
    if (dual.enabled && dual.ids.some((id) => !characterById(id))) {
      disableDual({ silent: true });
    }
    if (adv.aId && !characterById(adv.aId)) adv.aId = state.character?.id || state.characters?.[0]?.id || '';
    if (adv.bId && !characterById(adv.bId)) adv.bId = state.characters?.find((c) => c.id !== adv.aId)?.id || '';
    if (adv.editChar && !characterById(adv.editChar.id)) adv.editChar = null;
    if (state.currentPage === 'advanced') refreshAdvancedPage();
  }

  async function onCharacterLoaded(char) {
    if (!char) return;
    ensureAdvancedState();
    const dual = ensureDual();
    if (dual.chars && dual.chars[char.id]) dual.chars[char.id] = char;
    renderDualStage();
    updateComposerState();
    fireRoleLoaded(char);
  }

  let bound = false;
  function init() {
    ensureDual();
    ensureAdvancedState();
    if (bound) { updateComposerState(); renderDualStage(); return; }
    bound = true;
    bindStaticAdvancedEvents();
    updateComposerState();
    renderDualStage();
    const saved = readDualPreference();
    if (saved && saved.ids.every((id) => characterById(id))) {
      setTimeout(() => { enableDual(saved.ids[0], saved.ids[1], { restore: true, silent: true, hidden: saved.hidden || [] }); }, 0);
    }
  }

  window.PojiAdvanced = {
    init,
    isDualEnabled,
    isWaitingForTarget,
    chatContext,
    interceptLoadCharacter,
    onCharacterLoaded,
    renderDualStage,
    applyDualLayout,
    updateComposerState,
    switchDualTarget,
    enableDual,
    exitDual: disableDual,
    disableDual,
    afterAssistantReply,
    syncDualSlot,
    afterCharacterSaved,
    onCharactersChanged,
    onPageEnter,
    onPageLeave,
    applyAdvancedUiActions,
    fireRoleLoaded,
    onLayoutEditingChange,
  };
})();

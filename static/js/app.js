'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const state = {
  settings: null,
  characters: [],
  character: null,
  messages: [],
  sessionId: null,
  expression: 'normal',
  emotion: '平静',
  scene: 'room',
  innerOs: '',
  showInnerOs: true,
  search: false,
  image: null,
  imageName: '',
  pending: false,
  editingLayout: false,
  touchEditing: false,
  location: null,
  locationIsCurrent: false,
  locationIsManual: false,
  locationSearchResults: [],
  weather: null,
  nearbyPlaces: [],
  nearbyGroup: 'all',
  autoScene: null,
  dialogueOpacity: 0.86,
  dialogueHidden: false,
  currentPage: 'chat',
  pendingBackgroundName: '',
  adjustingBackgroundId: '',
  galleryImages: [],
  galleryQuery: '',
  imageSearchQuery: '',
  assist: { topic: '', siteType: 'general', images: [], query: '', source: '' },
  editorTab: 'identity',
  testTimer: null,
};

const PAGE_NAMES = { chat: '对话', character: '角色工作台', advanced: '高级模式', memory: '记忆', map: '地点', gallery: '图库', 'chat-todo': '聊天待办' };
const CHAT_TODO_ORIGIN = 'http://127.0.0.1:8766';
let chatTodoTimer;
let chatTodoConnecting = false;
const NEARBY_GROUP_LABELS = { landmark: '地标/景点', food: '餐饮', transit: '交通', shopping: '购物', services: '生活服务' };
const EMOTION_VALUE = { 平静: 50, 开心: 86, 非常开心: 96, 害羞: 72, 倾听: 56, 思考: 58, 疑惑: 54, 担心: 38, 难过: 24, 生气: 18 };

function emotionValue(emotion) {
  if (Object.prototype.hasOwnProperty.call(EMOTION_VALUE, emotion)) return EMOTION_VALUE[emotion];
  const text = String(emotion || '');
  if (/(非常|超级|极度|特别|兴奋|狂喜)/.test(text)) return 95;
  if (/(开心|高兴|愉快|笑)/.test(text)) return 86;
  if (/(害羞|脸红)/.test(text)) return 72;
  if (/(担心|紧张|不安|忧虑)/.test(text)) return 38;
  if (/(难过|伤心|失落|委屈)/.test(text)) return 24;
  if (/(生气|愤怒|恼火|不满)/.test(text)) return 18;
  if (/(思考|疑惑|好奇)/.test(text)) return 56;
  return 50;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function icon(name, cls = 'icon') {
  return `<svg class="${cls}"><use href="#i-${name}"/></svg>`;
}

async function api(path, options = {}) {
  const opts = { ...options, headers: { ...(options.headers || {}) } };
  if (opts.body && typeof opts.body !== 'string') {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, opts);
  let data = null;
  try { data = await res.json(); } catch (_) {}
  if (!res.ok || (data && data.ok === false)) {
    const message = (data && (data.error || data.message)) || `请求失败（HTTP ${res.status}）`;
    throw new Error(message);
  }
  return data;
}

function toast(message, type = 'ok') {
  const el = $('#toast');
  el.textContent = message;
  el.classList.toggle('is-error', type === 'error');
  el.classList.add('is-visible');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.remove('is-visible'), 3200);
}

function showModal(name) {
  const el = document.getElementById(`${name}Modal`);
  if (el) el.hidden = false;
}
function closeModal(name) {
  const el = document.getElementById(`${name}Modal`);
  if (el) el.hidden = true;
}

/* -------------------------------------------------------------------------
   Clock and formatting
   ------------------------------------------------------------------------- */
function dateParts(date = new Date()) {
  const settings = state.settings || {};
  const mode = settings.time?.mode || 'system';
  const pad = (n) => String(n).padStart(2, '0');
  if (mode === 'system') {
    return {
      year: date.getFullYear(), month: pad(date.getMonth() + 1), day: pad(date.getDate()),
      hour: pad(date.getHours()), minute: pad(date.getMinutes()), second: pad(date.getSeconds()),
    };
  }
  const offset = mode === 'utc' ? 0 : Number(settings.time?.utc_offset ?? 8);
  const d = new Date(date.getTime() + offset * 3600000);
  return {
    year: d.getUTCFullYear(), month: pad(d.getUTCMonth() + 1), day: pad(d.getUTCDate()),
    hour: pad(d.getUTCHours()), minute: pad(d.getUTCMinutes()), second: pad(d.getUTCSeconds()),
  };
}

function clockLabel() {
  const p = dateParts();
  return `${p.hour}:${p.minute}`;
}

function formatLogTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const p = dateParts(date);
  return `${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

function updateClock() {
  const p = dateParts();
  $('#clockText').textContent = `${p.month}/${p.day} ${p.hour}:${p.minute}`;
}

/* -------------------------------------------------------------------------
   Init
   ------------------------------------------------------------------------- */
async function init() {
  bindStaticEvents();
  updateClock();
  setInterval(updateClock, 20000);
  try {
    const data = await api('/api/state');
    state.settings = data.settings;
    state.characters = data.characters || [];
    state.showInnerOs = Boolean(state.settings.behavior?.show_inner_os);
    state.search = Boolean(state.settings.behavior?.web_search);
    syncImagegenUi();
    state.innerOs = '';
    const savedId = localStorage.getItem('poji.character');
    const first = state.characters.find((c) => c.id === savedId) || state.characters[0];
    if (!first) throw new Error('没有可用角色，请在 data/characters 放入角色配置。');
    await loadCharacter(first.id, { resume: Boolean(state.settings.behavior?.resume_last), session: data.last_session });
    restoreDialogueDisplay();
    switchPage('chat');
    initLocation();
    initVideoCommentMonitor();
    initMapResizeObserver();
    initAssistWidget();
    try { window.PojiAdvanced?.init?.(); } catch (error) { console.warn('advanced init failed', error); }
    try { window.PojiFilters?.init?.(); } catch (error) { console.warn('filters init failed', error); }
    try { window.PojiMidi?.init?.(); } catch (error) { console.warn('midi init failed', error); }
    try { window.PojiTv?.init?.(); } catch (error) { console.warn('tv init failed', error); }
try { window.PojiRadio?.init?.(); } catch (error) { console.warn('radio init failed', error); }
try { window.PojiSsh?.init?.(); } catch (error) { console.warn('ssh init failed', error); }
    scheduleIdleTimer();
    setInterval(() => {
      if (document.visibilityState === 'visible' && state.location) {
        loadPlace(state.location.lat, state.location.lon, state.location.label || '当前位置', true);
      }
    }, 5 * 60 * 1000);
  } catch (error) {
    toast(error.message, 'error');
    $('#dialogueText').textContent = `启动失败：${error.message}`;
  }
}

function bindStaticEvents() {
  $('#chatTodoRetry').addEventListener('click', connectChatTodo);
  window.addEventListener('message', (event) => {
    const frame = $('#chatTodoFrame');
    if (event.origin !== CHAT_TODO_ORIGIN || event.source !== frame.contentWindow || event.data?.type !== 'chat-todo-ready') return;
    clearTimeout(chatTodoTimer);
    frame.hidden = false;
    $('#chatTodoConnection').hidden = true;
  });
  $$('.rail-item[data-page]').forEach((button) => {
    button.addEventListener('click', () => switchPage(button.dataset.page));
  });
  $$('[data-page-jump]').forEach((button) => {
    button.addEventListener('click', () => switchPage(button.dataset.pageJump));
  });
  $('#settingsButton').addEventListener('click', openSettings);
  $('#topSettingsButton').addEventListener('click', openSettings);
  $('#editCharacterButton').addEventListener('click', () => switchPage('character'));
  $('#characterLibraryButton').addEventListener('click', () => { renderLibrary(); showModal('library'); });
  $('#addCharacterButton').addEventListener('click', createCharacter);
  $('#characterSelect').addEventListener('change', (event) => loadCharacter(event.target.value));
  $('#backlogButton').addEventListener('click', () => { renderBacklog(); showModal('backlog'); });
  $('#innerOsButton').addEventListener('click', toggleInnerOs);
  $('#dialogueStyleButton').addEventListener('click', () => {
    const panel = $('#dialogueDisplayPanel');
    panel.hidden = !panel.hidden;
  });
  $('#dialogueOpacityInput').addEventListener('input', (event) => {
    state.dialogueOpacity = Number(event.target.value) / 100;
    applyDialogueDisplay();
  });
  $('#hideDialogueButton').addEventListener('click', () => {
    state.dialogueHidden = true;
    $('#dialogueDisplayPanel').hidden = true;
    applyDialogueDisplay();
  });
  $('#showDialogueButton').addEventListener('click', () => {
    state.dialogueHidden = false;
    applyDialogueDisplay();
  });
  $('#positionEditButton').addEventListener('click', toggleLayoutEditing);
  $('#attachButton').addEventListener('click', () => $('#imageInput').click());
  $('#searchButton').addEventListener('click', toggleSearch);
  $('#imageInput').addEventListener('change', handleImageSelect);
  $('#attachmentRemove').addEventListener('click', clearImage);
  $('#sendButton').addEventListener('click', sendMessage);
  $('#composerInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      sendMessage();
    }
  });
  $('#composerInput').addEventListener('input', autoGrowComposer);
  $('#sceneSelect').addEventListener('change', (event) => { applyScene(event.target.value); });
  $('#locateButton').addEventListener('click', () => locateUser(true));
  $('#refreshPlaceButton').addEventListener('click', () => refreshEnvironment(true));
  $('#mapLocateButton').addEventListener('click', () => locateUser(true));
  $('#mapManualButton')?.addEventListener('click', openLocationModal);
  $('#locationSearchButton')?.addEventListener('click', searchLocation);
  $('#locationSearchInput')?.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); searchLocation(); } });
  $('#locationSearchResults')?.addEventListener('click', (event) => {
    const item = event.target.closest('[data-location-index]');
    if (!item) return;
    const chosen = (state.locationSearchResults || [])[Number(item.dataset.locationIndex)];
    if (!chosen) return;
    $('#locationLatInput').value = Number(chosen.lat).toFixed(6);
    $('#locationLonInput').value = Number(chosen.lon).toFixed(6);
    $('#locationLabelInput').value = chosen.name || chosen.address || '';
    $$('#locationSearchResults [data-location-index]').forEach((row) => row.classList.toggle('is-selected', row === item));
  });
  $('#locationSaveButton')?.addEventListener('click', saveManualLocation);
  $('#locationResetButton')?.addEventListener('click', resetLocationToCurrent);
  $('#nearbyTabs')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-nearby-group]');
    if (!button) return;
    state.nearbyGroup = button.dataset.nearbyGroup || 'all';
    $$('.nearby-tab').forEach((item) => item.classList.toggle('is-active', item === button));
    if (state.location) loadNearbyPlaces(state.location.lat, state.location.lon, true).catch(() => {});
  });
  $('#poiList')?.addEventListener('click', (event) => {
    const card = event.target.closest('[data-poi-index]');
    if (!card) return;
    selectNearbyPlace(Number(card.dataset.poiIndex));
  });
  $('#refreshWeatherButton').addEventListener('click', () => refreshEnvironment(true));
  $('#saveCharacterButton').addEventListener('click', saveCharacter);
  $('#exportCharacterButton').addEventListener('click', exportCharacter);
  $('#deleteCharacterButton').addEventListener('click', deleteCharacter);
  $('#importCharacterButton').addEventListener('click', () => $('#characterImportInput').click());
  $('#libraryImportButton').addEventListener('click', () => $('#characterImportInput').click());
  $('#libraryNewButton').addEventListener('click', createCharacter);
  $('#newCharacterButton').addEventListener('click', createCharacter);
  $('#characterImportInput').addEventListener('change', importCharacter);
  $('#addExpressionButton').addEventListener('click', () => $('#expressionInput').click());
  $('#expressionInput').addEventListener('change', addExpressionFromFile);
  $('#addOutfitButton').addEventListener('click', addOutfit);
  $('#outfitSelect').addEventListener('change', (event) => switchOutfit(event.target.value));
  $('#addBackgroundButton').addEventListener('click', addBackground);
  $('#backgroundInput').addEventListener('change', addBackgroundFromFile);
  $('#addTouchButton').addEventListener('click', addTouchZone);
  $('#editTouchLayoutButton').addEventListener('click', toggleTouchEditing);
  $('#touchEditDone').addEventListener('click', () => toggleTouchEditing(false));
  $('#addAiBackgroundButton').addEventListener('click', addAiBackground);
  $('#imagegenQuickSwitch')?.addEventListener('change', toggleImagegenQuick);
  $('#imagegenCharacterQuickSwitch')?.addEventListener('change', toggleImagegenCharacterMode);
  $('#crawlBackgroundButton').addEventListener('click', () => openImageCrawler(false));
  $('#addBackgroundUrlButton').addEventListener('click', () => openImageCrawler(true));
  $('#uploadBackgroundButton').addEventListener('click', () => $('#backgroundInput').click());
  $('#initBackgroundLibraryButton').addEventListener('click', initializeBackgroundLibrary);
  $('#galleryUploadButton').addEventListener('click', () => $('#backgroundInput').click());
  $('#gallerySearchButton').addEventListener('click', searchGallery);
  $('#galleryQuery').addEventListener('keydown', (event) => { if (event.key === 'Enter') searchGallery(); });
  $('#galleryOpenSettingsButton').addEventListener('click', () => { openSettings(); switchSettingsTab('tools'); });
  $('#saveBackgroundAdjustButton').addEventListener('click', saveBackgroundAdjust);
  ['backgroundScaleInput', 'backgroundPosXInput', 'backgroundPosYInput', 'backgroundFitInput'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updateBackgroundAdjustPreview);
  });
  $('#imageSearchButton').addEventListener('click', searchSceneImages);
  $('#imageSearchInput').addEventListener('keydown', (event) => { if (event.key === 'Enter') searchSceneImages(); });
  $('#useImageUrlButton').addEventListener('click', useImageUrlFromInput);
  $('#importNarrativeButton').addEventListener('click', () => $('#narrativeInput').click());
  $('#narrativeInput').addEventListener('change', importNarrative);
  $('#importRulesButton').addEventListener('click', () => $('#rulesInput').click());
  $('#rulesInput').addEventListener('change', importRules);
  $('#resetArmorPromptButton')?.addEventListener('click', () => {
    $('#armorBreakPromptInput').value = state.settings?.armor_core_default || '';
    toast('已恢复内置小码酱内核，点击“保存设置”后生效');
  });
  $('#saveSettingsButton').addEventListener('click', saveSettings);
  $('#testModelButton').addEventListener('click', testModel);
  $('#resetSettingsButton').addEventListener('click', resetSettings);
  $('#refreshMemoryButton').addEventListener('click', loadMemory);
  $('#clearConversationButton').addEventListener('click', () => clearConversation(false));
  $('#clearAllHistoryButton').addEventListener('click', () => clearConversation(true));
  $('#copyStoryButton').addEventListener('click', copyStory);
  $$('[data-window-action]').forEach((button) => {
    button.addEventListener('click', () => {
      const action = button.dataset.windowAction;
      if (action === 'max') {
        $('#appWindow').classList.toggle('is-maxed');
        toast($('#appWindow').classList.contains('is-maxed') ? '窗口已铺满' : '窗口已还原');
      } else if (action === 'min') {
        toast('本地窗口保持运行，切换到其他窗口即可');
      } else if (action === 'close') {
        toast('关闭这个浏览器标签即可退出 Poji launcher');
      }
    });
  });
  $$('[data-close-modal]').forEach((element) => {
    element.addEventListener('click', () => closeModal(element.dataset.closeModal));
  });
  $$('.settings-tab').forEach((button) => {
    button.addEventListener('click', () => switchSettingsTab(button.dataset.settingsTab));
  });
  $$('.editor-tab').forEach((button) => {
    button.addEventListener('click', () => {
      state.editorTab = button.dataset.editorTab;
      $$('.editor-tab').forEach((b) => b.classList.toggle('is-active', b === button));
      $$('.editor-section').forEach((panel) => panel.classList.toggle('is-active', panel.dataset.editorPanel === state.editorTab));
    });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      ['settings', 'backlog', 'library', 'image', 'backgroundAdjust'].forEach((name) => {
        const modal = document.getElementById(`${name}Modal`);
        if (modal && !modal.hidden) closeModal(name);
      });
      if (state.editingLayout) toggleLayoutEditing(false);
    }
  });
  $('#layoutXInput').addEventListener('input', () => updateLayoutFromControls());
  $('#layoutYInput').addEventListener('input', () => updateLayoutFromControls());
  $('#layoutScaleInput').addEventListener('input', () => updateLayoutFromControls());
  $('#upperBodyInput').addEventListener('change', () => updateLayoutFromControls());
  $('#composerInput').addEventListener('input', resetIdleTimer);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(idleTimer);
    else resetIdleTimer();
  });
  bindWidgetEvents();
}

/* -------------------------------------------------------------------------
   Floating widgets
   ------------------------------------------------------------------------- */
const widgetOpen = { clock: false, audio: false, video: false, browser: false, tictactoe: false, assist: false, midi: false, tv: false, radio: false, ssh: false };
const widgetMinimized = { clock: false, audio: false, video: false, browser: false, tictactoe: false, assist: false, midi: false, tv: false, radio: false, ssh: false };
let widgetZ = 32;
const widgetDefaults = {
  clock: { left: 26, top: 76 },
  audio: { left: 360, top: 130 },
  video: { left: 58, top: 300 },
  browser: { left: 130, top: 82 },
  tictactoe: { left: 470, top: 110 },
  assist: { left: 210, top: 80 },
  midi: { left: 110, top: 66 },
  tv: { left: 150, top: 60 },
  radio: { left: 132, top: 56 },
  ssh: { left: 140, top: 58 },
};
let widgetDrag = null;
let widgetResize = null;

function loadWidgetGeometry(name) {
  try {
    const all = JSON.parse(localStorage.getItem('poji.widgetGeometry') || '{}');
    return all[name] || null;
  } catch (_) {
    return null;
  }
}

function saveWidgetGeometry(name) {
  const el = widgetEl(name);
  if (!el || el.hidden || el.classList.contains('is-max')) return;
  try {
    const all = JSON.parse(localStorage.getItem('poji.widgetGeometry') || '{}');
    all[name] = { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
    localStorage.setItem('poji.widgetGeometry', JSON.stringify(all));
  } catch (_) {}
}

function installWidgetResizeHandles() {
  $$('.widget-window').forEach((el) => {
    if (el.querySelector('[data-widget-resize]')) return;
    ['e', 's', 'se'].forEach((dir) => {
      const handle = document.createElement('span');
      handle.className = `widget-resize-handle widget-resize-${dir}`;
      handle.dataset.widgetResize = dir;
      el.appendChild(handle);
    });
  });
}

function applyWidgetGeometryAction(widget, action) {
  const el = widgetEl(widget);
  if (!el) return;
  const layer = $('#widgetLayer');
  const maxW = Math.max(260, (layer?.clientWidth || 900) - 16);
  const maxH = Math.max(140, (layer?.clientHeight || 700) - 16);
  if (action.action === 'resize') {
    if (action.width !== undefined) el.style.width = `${Math.max(260, Math.min(maxW, Number(action.width)))}px`;
    if (action.height !== undefined) el.style.height = `${Math.max(140, Math.min(maxH, Number(action.height)))}px`;
    saveWidgetGeometry(widget);
  } else if (action.action === 'move') {
    if (action.x !== undefined) el.style.left = `${Math.max(0, Math.min(maxW - el.offsetWidth, Number(action.x)))}px`;
    if (action.y !== undefined) el.style.top = `${Math.max(0, Math.min(maxH - el.offsetHeight, Number(action.y)))}px`;
    saveWidgetGeometry(widget);
  } else if (action.action === 'maximize') {
    el.classList.add('is-max');
  } else if (action.action === 'restore') {
    el.classList.remove('is-max');
    saveWidgetGeometry(widget);
  }
}

function widgetEl(name) {
  return document.querySelector(`[data-widget="${name}"]`);
}

function openWidget(name) {
  const el = widgetEl(name);
  if (!el) return;
  widgetOpen[name] = true;
  widgetMinimized[name] = false;
  el.hidden = false;
  el.classList.remove('is-max');
  const saved = loadWidgetGeometry(name);
  if (saved) {
    if (saved.left !== undefined) el.style.left = `${saved.left}px`;
    if (saved.top !== undefined) el.style.top = `${saved.top}px`;
    if (saved.width !== undefined) el.style.width = `${saved.width}px`;
    if (saved.height !== undefined) el.style.height = `${saved.height}px`;
  } else if (!el.style.left || !el.style.top) {
    const pos = widgetDefaults[name] || { left: 30, top: 90 };
    el.style.left = `${pos.left}px`;
    el.style.top = `${pos.top}px`;
  }
  el.style.zIndex = String(++widgetZ);
  // Keep the launcher menu open so several widgets can be opened in one go.
  renderWidgetDock();
  if (name === 'clock') updateWidgetClock();
  if (name === 'midi') { try { window.PojiMidi?.refresh?.(); } catch (_) {} }
  if (name === 'tv') { try { window.PojiTv?.refresh?.(); } catch (_) {} }
  if (name === 'radio') { try { window.PojiRadio?.refresh?.(); } catch (_) {} }
  if (name === 'ssh') { try { window.PojiSsh?.refresh?.(); } catch (_) {} }
}

function minimizeWidget(name) {
  const el = widgetEl(name);
  if (!el) return;
  el.hidden = true;
  el.classList.remove('is-max');
  widgetMinimized[name] = true;
  widgetOpen[name] = true;
  renderWidgetDock();
}

function closeWidget(name) {
  const el = widgetEl(name);
  if (!el) return;
  if (name === 'midi') { try { window.PojiMidi?.stop?.(); } catch (_) {} }
  if (name === 'tv') { try { window.PojiTv?.stop?.(); } catch (_) {} }
  if (name === 'radio') { try { window.PojiRadio?.stop?.(); } catch (_) {} }
  if (name === 'ssh') { try { window.PojiSsh?.stop?.(); } catch (_) {} }
  el.hidden = true;
  widgetOpen[name] = false;
  widgetMinimized[name] = false;
  renderWidgetDock();
}

function toggleWidgetMax(name) {
  const el = widgetEl(name);
  if (!el) return;
  el.classList.toggle('is-max');
  el.style.zIndex = String(++widgetZ);
}

function renderWidgetDock() {
  const dock = $('#widgetDock');
  if (!dock) return;
  const names = Object.keys(widgetOpen).filter((name) => widgetOpen[name] && widgetMinimized[name]);
  const labels = { clock: '闹钟', audio: '音频', video: '视频', browser: '浏览器', tictactoe: '井字棋', assist: '找图', midi: 'MIDI', tv: '电视', radio: '电台', ssh: 'SSH' };
  const icons = { clock: 'clock', audio: 'wave', video: 'camera', browser: 'search', tictactoe: 'grid', assist: 'image', midi: 'music', tv: 'tv', radio: 'radio', ssh: 'terminal' };
  dock.innerHTML = names.map((name) => `<button class="dock-button" type="button" data-widget-restore="${name}"><svg class="icon"><use href="#i-${icons[name]}"/></svg><span>${labels[name]}</span></button>`).join('');
  $$('[data-widget-restore]', dock).forEach((button) => button.addEventListener('click', () => openWidget(button.dataset.widgetRestore)));
}

function bindWidgetEvents() {
  $('#widgetLauncherButton')?.addEventListener('click', (event) => {
    event.stopPropagation();
    $('#widgetMenu').hidden = !$('#widgetMenu').hidden;
  });
  $$('[data-widget-open]').forEach((button) => button.addEventListener('click', () => openWidget(button.dataset.widgetOpen)));
  document.addEventListener('click', (event) => {
    if (!event.target.closest('#widgetMenu') && !event.target.closest('#widgetLauncherButton')) {
      const menu = $('#widgetMenu');
      if (menu) menu.hidden = true;
    }
  });
  $$('[data-widget-min]').forEach((button) => button.addEventListener('click', () => minimizeWidget(button.dataset.widgetMin)));
  $$('[data-widget-max]').forEach((button) => button.addEventListener('click', () => toggleWidgetMax(button.dataset.widgetMax)));
  $$('[data-widget-close]').forEach((button) => button.addEventListener('click', () => closeWidget(button.dataset.widgetClose)));
  $$('[data-widget]').forEach((el) => el.addEventListener('pointerdown', () => { el.style.zIndex = String(++widgetZ); }));
  installWidgetResizeHandles();
  $$('[data-widget-drag]').forEach((bar) => bar.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    const el = bar.closest('.widget-window');
    if (!el || el.classList.contains('is-max')) return;
    widgetDrag = { el, startX: event.clientX, startY: event.clientY, left: el.offsetLeft, top: el.offsetTop };
    el.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }));
  document.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest?.('[data-widget-resize]');
    if (!handle) return;
    const el = handle.closest('.widget-window');
    if (!el || el.classList.contains('is-max')) return;
    widgetResize = {
      el, name: el.dataset.widget, dir: handle.dataset.widgetResize,
      startX: event.clientX, startY: event.clientY,
      width: el.offsetWidth, height: el.offsetHeight, left: el.offsetLeft, top: el.offsetTop,
    };
    event.preventDefault();
    event.stopPropagation();
  });
  document.addEventListener('pointermove', (event) => {
    const layer = $('#widgetLayer');
    if (widgetResize) {
      const dx = event.clientX - widgetResize.startX;
      const dy = event.clientY - widgetResize.startY;
      const maxW = Math.max(260, (layer?.clientWidth || 900) - widgetResize.left - 4);
      const maxH = Math.max(140, (layer?.clientHeight || 700) - widgetResize.top - 4);
      if (widgetResize.dir.includes('e')) widgetResize.el.style.width = `${Math.max(260, Math.min(maxW, widgetResize.width + dx))}px`;
      if (widgetResize.dir.includes('s')) widgetResize.el.style.height = `${Math.max(140, Math.min(maxH, widgetResize.height + dy))}px`;
      return;
    }
    if (!widgetDrag) return;
    const maxLeft = Math.max(0, (layer?.clientWidth || 900) - widgetDrag.el.offsetWidth);
    const maxTop = Math.max(0, (layer?.clientHeight || 700) - widgetDrag.el.offsetHeight);
    widgetDrag.el.style.left = `${Math.max(0, Math.min(maxLeft, widgetDrag.left + event.clientX - widgetDrag.startX))}px`;
    widgetDrag.el.style.top = `${Math.max(0, Math.min(maxTop, widgetDrag.top + event.clientY - widgetDrag.startY))}px`;
  });
  document.addEventListener('pointerup', () => {
    if (widgetDrag) saveWidgetGeometry(widgetDrag.el.dataset.widget);
    if (widgetResize) saveWidgetGeometry(widgetResize.name);
    widgetDrag = null;
    widgetResize = null;
  });

  // Flip clock + alarm
  setInterval(updateWidgetClock, 1000);
  setInterval(checkAlarm, 1000);
  $('#alarmSetButton')?.addEventListener('click', () => {
    setAlarmFromInputs();
    toast($('#alarmEnabled').checked ? `闹钟已设为 ${$('#alarmTime').value}` : '闹钟已关闭');
  });
  $('#alarmEnabled')?.addEventListener('change', () => {
    setAlarmFromInputs();
  });
  $('#alarmTime')?.addEventListener('change', () => {
    if ($('#alarmEnabled').checked) setAlarmFromInputs();
  });
  restoreAlarmConfig();

  // Audio player
  initAudioPlayer();
  initVideoPlayer();
  initBrowserWidget();
  initTicTacToe();
}

let lastClockText = '';
let alarmFired = '';
let alarmTarget = '';
let alarmFiredKey = '';

function nextAlarmTimestamp(time) {
  const [hh, mm] = String(time || '07:30').split(':').map(Number);
  const target = new Date();
  target.setHours(Number.isFinite(hh) ? hh : 7, Number.isFinite(mm) ? mm : 30, 0, 0);
  if (target.getTime() <= Date.now()) target.setDate(target.getDate() + 1);
  return target.toISOString();
}

function setAlarmFromInputs() {
  const enabled = Boolean($('#alarmEnabled')?.checked);
  const time = $('#alarmTime')?.value || '07:30';
  alarmFired = '';
  alarmFiredKey = '';
  alarmTarget = enabled ? nextAlarmTimestamp(time) : '';
  $('#alarmState').textContent = enabled ? `闹钟：${time}` : '未设定闹钟';
  persistAlarmConfig();
}

function persistAlarmConfig() {
  try {
    localStorage.setItem('poji.alarm', JSON.stringify({
      enabled: Boolean($('#alarmEnabled')?.checked),
      time: $('#alarmTime')?.value || '07:30',
      target: alarmTarget,
      firedKey: alarmFiredKey,
    }));
  } catch (_) {}
}

function restoreAlarmConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem('poji.alarm') || 'null');
    if (saved && $('#alarmEnabled') && $('#alarmTime')) {
      $('#alarmTime').value = saved.time || '07:30';
      $('#alarmEnabled').checked = Boolean(saved.enabled);
      alarmTarget = saved.target || (saved.enabled ? nextAlarmTimestamp(saved.time || '07:30') : '');
      alarmFiredKey = saved.firedKey || '';
      $('#alarmState').textContent = saved.enabled ? `闹钟：${saved.time || '07:30'}` : '未设定闹钟';
    }
  } catch (_) {}
}
function updateWidgetClock() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const parts = [pad(now.getHours()), pad(now.getMinutes()), pad(now.getSeconds())];
  const ids = [['flipHourTens', parts[0][0]], ['flipHourOnes', parts[0][1]], ['flipMinuteTens', parts[1][0]], ['flipMinuteOnes', parts[1][1]], ['flipSecondTens', parts[2][0]], ['flipSecondOnes', parts[2][1]]];
  ids.forEach(([id, value]) => {
    const el = document.getElementById(id);
    if (el && el.textContent !== value) {
      el.textContent = value;
      el.classList.remove('is-flipping');
      void el.offsetWidth;
      el.classList.add('is-flipping');
    }
  });
  const dateEl = $('#flipDate');
  if (dateEl) dateEl.textContent = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 星期${'日一二三四五六'[now.getDay()]}`;
}

function checkAlarm() {
  if (!$('#alarmEnabled')?.checked) return;
  if (!alarmTarget) alarmTarget = nextAlarmTimestamp($('#alarmTime').value);
  if (Date.now() < Date.parse(alarmTarget)) return;
  if (alarmFiredKey === alarmTarget) return;
  alarmFiredKey = alarmTarget;
  alarmFired = $('#alarmTime').value;
  toast('闹钟响了');
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine'; osc.frequency.value = 880; gain.gain.value = .10;
    osc.connect(gain); gain.connect(ctx.destination); osc.start();
    setTimeout(() => { osc.stop(); ctx.close(); }, 1200);
  } catch (_) {}
  // Keep a normal alarm behavior: after ringing once, arm the same time
  // for the next day instead of never ringing again.
  alarmTarget = nextAlarmTimestamp($('#alarmTime').value);
  persistAlarmConfig();
}

const audioState = { tracks: [], index: -1, ctx: null, source: null, filters: {} };
function audioIsIframe() { return audioState.tracks[audioState.index]?.type === 'iframe'; }
function initAudioPlayer() {
  const audio = $('#audioElement');
  const frame = $('#audioFrame');
  if (!audio) return;
  $('#audioAddFile')?.addEventListener('click', () => $('#audioFileInput').click());
  $('#audioFileInput')?.addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const name = prompt('曲目名称（可写“歌手 - 歌名”）', file.name) || file.name;
    try {
      const dataUrl = await fileToDataUrl(file);
      const uploaded = await api('/api/upload-media', { method: 'POST', body: { data_url: dataUrl, filename: file.name, kind: 'audio' } });
      addAudioTrack(name, `/${uploaded.path}`, 'local');
    } catch (error) {
      toast(`音频保存失败：${error.message}`, 'error');
    }
    event.target.value = '';
  });
  $('#audioAddIframe')?.addEventListener('click', () => {
    const url = $('#audioIframeUrl').value.trim();
    if (!url) { toast('请输入 iframe 地址', 'error'); return; }
    const name = prompt('给这个音频起个名字，最好写成“歌手 - 歌名”', 'Iframe 音频') || 'Iframe 音频';
    addAudioTrack(name, url, 'iframe');
    $('#audioIframeUrl').value = '';
  });
  $('#audioPlay')?.addEventListener('click', toggleAudioPlay);
  $('#audioPrev')?.addEventListener('click', () => stepAudio(-1));
  $('#audioNext')?.addEventListener('click', () => stepAudio(1));
  $('#audioSeek')?.addEventListener('input', (event) => {
    if (!audioIsIframe() && Number.isFinite(audio.duration)) audio.currentTime = (Number(event.target.value) / 1000) * audio.duration;
  });
  $('#audioVolume')?.addEventListener('input', (event) => { audio.volume = Number(event.target.value) / 100; });
  audio.addEventListener('timeupdate', updateAudioProgress);
  audio.addEventListener('loadedmetadata', updateAudioProgress);
  audio.addEventListener('play', () => { setMediaPlayIcon('#audioPlay', true); $('#audioEq')?.classList.add('is-playing'); });
  audio.addEventListener('pause', () => { setMediaPlayIcon('#audioPlay', false); $('#audioEq')?.classList.remove('is-playing'); });
  audio.addEventListener('ended', () => stepAudio(1));
  ['Low', 'Mid', 'High'].forEach((band) => {
    $(`#eq${band}`)?.addEventListener('input', () => applyAudioEq());
  });
  audio.volume = 0.7;
  restoreAudioPlaylist();
}
function persistAudioPlaylist() {
  try {
    const tracks = audioState.tracks.filter((track) => track.url && !track.url.startsWith('blob:'));
    localStorage.setItem('poji.audioPlaylist', JSON.stringify({ tracks, index: audioState.index }));
  } catch (_) {}
}

function restoreAudioPlaylist() {
  try {
    const saved = JSON.parse(localStorage.getItem('poji.audioPlaylist') || 'null');
    if (!saved || !Array.isArray(saved.tracks)) return;
    audioState.tracks = saved.tracks.filter((track) => track && track.name && track.url).map((track) => ({
      name: String(track.name), url: String(track.url), type: track.type === 'iframe' ? 'iframe' : 'local',
    }));
    audioState.index = Number.isInteger(saved.index) && saved.index >= 0 && saved.index < audioState.tracks.length ? saved.index : -1;
    renderAudioPlaylist();
    const track = audioState.tracks[audioState.index];
    if (track) {
      $('#audioTitle').textContent = track.name;
      const audio = $('#audioElement');
      const frame = $('#audioFrame');
      if (track.type === 'iframe') {
        audio.hidden = true; frame.hidden = false; frame.src = track.url;
        $('#audioTime').textContent = 'iframe 音源';
      } else {
        frame.hidden = true; audio.hidden = false; audio.src = track.url;
        $('#audioTime').textContent = '00:00 / 00:00';
      }
    }
  } catch (_) {}
}

function addAudioTrack(name, url, type) {
  audioState.tracks.push({ name, url, type });
  persistAudioPlaylist();
  if (audioState.index < 0) playAudioIndex(0);
  else { renderAudioPlaylist(); persistAudioPlaylist(); }
}
function playAudioIndex(index, autoPlay = true) {
  if (!audioState.tracks.length) return;
  audioState.index = (index + audioState.tracks.length) % audioState.tracks.length;
  const track = audioState.tracks[audioState.index];
  const audio = $('#audioElement');
  const frame = $('#audioFrame');
  $('#audioTitle').textContent = track.name;
  if (track.type === 'iframe') {
    audio.pause(); audio.hidden = true; frame.hidden = false; frame.src = track.url;
    $('#audioSeek').disabled = true; $('#audioVolume').disabled = true; $('#audioTime').textContent = 'iframe 音源';
    $('#audioEq')?.classList.remove('is-playing');
  } else {
    frame.hidden = true; frame.removeAttribute('src'); audio.hidden = false; audio.src = track.url; audio.volume = Number($('#audioVolume').value) / 100;
    $('#audioSeek').disabled = false; $('#audioVolume').disabled = false;
    setupAudioGraph(audio);
    if (autoPlay) audio.play().catch(() => {});
    else setMediaPlayIcon('#audioPlay', false);
  }
  renderAudioPlaylist();
  persistAudioPlaylist();
  if (autoPlay) maybeCommentOnAudio(track);
}

function removeAudioTrack(index) {
  if (!Number.isInteger(index) || index < 0 || index >= audioState.tracks.length) return;
  const audio = $('#audioElement');
  const frame = $('#audioFrame');
  const removed = audioState.tracks[index];
  const wasCurrent = index === audioState.index;
  const wasPlaying = wasCurrent && audio && !audio.paused && !audioIsIframe();
  audioState.tracks.splice(index, 1);
  if (!audioState.tracks.length) {
    audio.pause();
    audio.removeAttribute('src');
    if (audio) audio.load();
    frame.hidden = true;
    frame.removeAttribute('src');
    audioState.index = -1;
    $('#audioTitle').textContent = '未选择音轨';
    $('#audioTime').textContent = '00:00 / 00:00';
    $('#audioSeek').value = '0';
    $('#audioSeek').disabled = true;
    $('#audioVolume').disabled = true;
    setMediaPlayIcon('#audioPlay', false);
    $('#audioEq')?.classList.remove('is-playing');
    renderAudioPlaylist();
    persistAudioPlaylist();
    toast(`已从播放列表删除《${removed?.name || '歌曲'}》；本地音频文件仍保留`);
    return;
  }
  if (wasCurrent) {
    const nextIndex = Math.min(index, audioState.tracks.length - 1);
    playAudioIndex(nextIndex, wasPlaying);
  } else if (index < audioState.index) {
    audioState.index -= 1;
    renderAudioPlaylist();
    persistAudioPlaylist();
  } else {
    renderAudioPlaylist();
    persistAudioPlaylist();
  }
  toast(`已从播放列表删除《${removed?.name || '歌曲'}》；本地音频文件仍保留`);
}
function stepAudio(delta) {
  if (!audioState.tracks.length) return;
  playAudioIndex((audioState.index < 0 ? 0 : audioState.index + delta));
}
function toggleAudioPlay() {
  if (!audioState.tracks.length) return;
  if (audioIsIframe()) { toast('iframe 音源请在嵌入页面内播放'); return; }
  const audio = $('#audioElement');
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
}
function updateAudioProgress() {
  const audio = $('#audioElement');
  if (!audio || audioIsIframe()) return;
  const ratio = audio.duration ? audio.currentTime / audio.duration : 0;
  $('#audioSeek').value = String(Math.round(ratio * 1000));
  $('#audioTime').textContent = `${formatMediaTime(audio.currentTime)} / ${formatMediaTime(audio.duration)}`;
}
function renderAudioPlaylist() {
  const list = $('#audioPlaylist');
  if (!list) return;
  if (!audioState.tracks.length) { list.innerHTML = '<div class="media-empty">播放列表为空</div>'; return; }
  list.innerHTML = audioState.tracks.map((track, index) => `
    <div class="audio-track-row ${index === audioState.index ? 'is-active' : ''}">
      <button type="button" class="audio-track-main" data-audio-track="${index}" title="播放 ${escapeHtml(track.name)}"><span>${escapeHtml(track.name)}</span><small>${track.type}</small></button>
      <button type="button" class="audio-track-remove" data-audio-remove="${index}" aria-label="从播放列表删除 ${escapeHtml(track.name)}" title="从列表删除"><svg class="icon"><use href="#i-close"/></svg></button>
    </div>`).join('');
  $$('[data-audio-track]', list).forEach((button) => button.addEventListener('click', () => playAudioIndex(Number(button.dataset.audioTrack))));
  $$('[data-audio-remove]', list).forEach((button) => button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const index = Number(button.dataset.audioRemove);
    const track = audioState.tracks[index];
    if (track && confirm(`从播放列表删除《${track.name}》？\n（只从列表移除，不会删除本地音频文件）`)) removeAudioTrack(index);
  }));
}
function formatMediaTime(seconds) {
  if (!Number.isFinite(seconds)) return '00:00';
  const m = Math.floor(seconds / 60); const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
function setMediaPlayIcon(selector, playing) {
  const button = $(selector);
  if (!button) return;
  button.innerHTML = `<svg class="icon"><use href="#i-${playing ? 'pause' : 'play'}"/></svg>`;
}
function setupAudioGraph(audio) {
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return;
  try {
    if (!audioState.ctx) {
      audioState.ctx = new AudioCtor();
      audioState.source = audioState.ctx.createMediaElementSource(audio);
      const low = audioState.ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 240;
      const mid = audioState.ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.Q.value = 1;
      const high = audioState.ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 3600;
      audioState.source.connect(low); low.connect(mid); mid.connect(high); high.connect(audioState.ctx.destination);
      audioState.filters = { low, mid, high };
    }
    audioState.ctx.resume?.();
    applyAudioEq();
  } catch (_) {}
}
function applyAudioEq() {
  if (!audioState.filters.low) return;
  audioState.filters.low.gain.value = Number($('#eqLow').value);
  audioState.filters.mid.gain.value = Number($('#eqMid').value);
  audioState.filters.high.gain.value = Number($('#eqHigh').value);
}

const videoState = { url: '' };
function initVideoPlayer() {
  const video = $('#videoElement');
  const frame = $('#videoFrame');
  if (!video) return;
  $('#videoAddFile')?.addEventListener('click', () => $('#videoFileInput').click());
  $('#videoFileInput')?.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (videoState.url) URL.revokeObjectURL(videoState.url);
    videoState.url = URL.createObjectURL(file);
    frame.hidden = true; frame.removeAttribute('src');
    video.hidden = false; video.src = videoState.url;
    $('#videoEmpty').hidden = true; $('#videoTitle').textContent = file.name;
    video.play().catch(() => {});
    event.target.value = '';
  });
  $('#videoAddIframe')?.addEventListener('click', () => {
    const url = $('#videoIframeUrl').value.trim();
    if (!url) { toast('请输入 iframe 地址', 'error'); return; }
    video.pause(); video.hidden = true; frame.hidden = false; frame.src = url;
    $('#videoEmpty').hidden = true; $('#videoTitle').textContent = 'Iframe 视频';
    $('#videoIframeUrl').value = '';
    startVideoWatch('widget', 'Iframe 视频');
  });
  document.querySelector('[data-widget-close="video"]')?.addEventListener('click', () => stopVideoWatch('widget'));
  $('#videoPlay')?.addEventListener('click', () => {
    if (video.hidden) { toast('iframe 视频请在嵌入页面内播放'); return; }
    if (video.paused) video.play().catch(() => {}); else video.pause();
  });
  $('#videoSeek')?.addEventListener('input', (event) => {
    if (Number.isFinite(video.duration)) video.currentTime = (Number(event.target.value) / 1000) * video.duration;
  });
  $('#videoVolume')?.addEventListener('input', (event) => { video.volume = Number(event.target.value) / 100; });
  video.addEventListener('timeupdate', () => {
    if (!Number.isFinite(video.duration)) return;
    $('#videoSeek').value = String(Math.round((video.currentTime / video.duration) * 1000));
    $('#videoTime').textContent = `${formatMediaTime(video.currentTime)} / ${formatMediaTime(video.duration)}`;
  });
  video.addEventListener('play', () => { setMediaPlayIcon('#videoPlay', true); startVideoWatch('widget'); });
  video.addEventListener('pause', () => { setMediaPlayIcon('#videoPlay', false); stopVideoWatch('widget'); });
  video.addEventListener('ended', () => { setMediaPlayIcon('#videoPlay', false); stopVideoWatch('widget'); });
  video.volume = 0.7;
}

function restoreDialogueDisplay() {
  try {
    const saved = JSON.parse(localStorage.getItem('poji.dialogueDisplay') || 'null');
    if (saved) {
      state.dialogueOpacity = Math.max(0.15, Math.min(1, Number(saved.opacity) || 0.86));
      state.dialogueHidden = Boolean(saved.hidden);
    }
  } catch (_) {}
  applyDialogueDisplay();
}

function applyDialogueDisplay() {
  const panel = $('.dialogue-panel');
  const stage = $('#stage');
  const showButton = $('#showDialogueButton');
  const slider = $('#dialogueOpacityInput');
  if (!panel || !stage) return;
  panel.style.setProperty('--dialogue-alpha', String(state.dialogueOpacity));
  stage.classList.toggle('dialogue-hidden', state.dialogueHidden);
  if (showButton) showButton.hidden = !state.dialogueHidden;
  if (slider) slider.value = Math.round(state.dialogueOpacity * 100);
  try {
    localStorage.setItem('poji.dialogueDisplay', JSON.stringify({ opacity: state.dialogueOpacity, hidden: state.dialogueHidden }));
  } catch (_) {}
}

function autoGrowComposer() {
  const el = $('#composerInput');
  el.style.height = 'auto';
  el.style.height = Math.min(104, el.scrollHeight) + 'px';
}

/* -------------------------------------------------------------------------
   Character loading and rendering
   ------------------------------------------------------------------------- */
async function loadCharacter(id, options = {}) {
  if (!id) return;
  if (!options.fromDual && window.PojiAdvanced?.interceptLoadCharacter?.(id, options)) return;
  try {
    const data = await api(`/api/characters/${encodeURIComponent(id)}`);
    state.character = data.character;
    state.messages = [];
    state.sessionId = null;
    state.expression = state.character.expressions?.normal ? 'normal' : (Object.keys(state.character.expressions || {})[0] || '');
    state.emotion = state.character.emotion_default || '平静';
    state.scene = state.character.default_background || state.character.backgrounds?.[0]?.id || '';
    state.innerOs = '';
    state.image = null;
    clearImage();
    localStorage.setItem('poji.character', id);
    let sceneFromSession = false;
    if (options.resume && options.session && options.session.character_id === id) {
      state.sessionId = options.session.id || null;
      state.messages = Array.isArray(options.session.messages) ? options.session.messages.slice() : [];
      const last = [...state.messages].reverse().find((m) => m.role === 'assistant');
      if (last) {
        state.expression = state.character.expressions?.[last.expression] ? last.expression : (Object.keys(state.character.expressions || {})[0] || '');
        state.emotion = last.emotion || state.emotion;
        if (last.scene && state.character.backgrounds?.some((b) => b.id === last.scene)) {
          state.scene = last.scene;
          sceneFromSession = true;
        }
        state.innerOs = last.inner_os || '';
      }
    }
    if (!sceneFromSession) {
      const saved = loadScenePreference(id);
      const match = saved && (state.character.backgrounds || []).find((bg) => bg.id === saved.id || (saved.name && bg.name === saved.name));
      if (match) {
        state.scene = match.id;
      } else {
        // Migration fallback: if the previous version did not persist the
        // selected scene, restore the most recently added image background.
        const latestImage = [...(state.character.backgrounds || [])].reverse().find((bg) => bg.image);
        if (latestImage) state.scene = latestImage.id;
      }
    }
    if (!state.messages.length) {
      state.messages.push({
        role: 'assistant',
        content: state.character.opening || '……',
        expression: 'normal',
        emotion: state.character.emotion_default || '平静',
        scene: state.scene,
        inner_os: '',
        timestamp: new Date().toISOString(),
        opening: true,
      });
    }
    state.showInnerOs = Boolean(state.settings.behavior?.show_inner_os);
    renderAll();
    renderCharacterEditor();
    renderCharacterList();
    renderCharacterSelect();
    renderDialogue();
    applyBackground(state.scene, false);
    applyLayout(state.character.layout || {});
    refreshStory();
    updateModelBadge();
    try { window.PojiAdvanced?.onCharacterLoaded?.(state.character); } catch (error) { console.warn('advanced load hook failed', error); }
    resetIdleTimer();
  } catch (error) {
    toast(error.message, 'error');
  }
}

function renderAll() {
  const char = state.character;
  if (!char) return;
  $('#dialogueName').textContent = char.name || '角色';
  $('#inspectorName').textContent = char.name || '角色';
  $('#inspectorSubtitle').textContent = char.subtitle || '';
  $('#inspectorIdentity').textContent = char.identity || '';
  const avatarPath = char.expressions?.['normal'] || char.expressions?.[Object.keys(char.expressions || {})[0]] || '';
  $('#inspectorAvatar').src = avatarPath ? `/${avatarPath}` : '';
  $('#stageCaption').textContent = `${char.name || '角色'}${char.subtitle ? ' · ' + char.subtitle : ''}`;
  $('#characterSelect').value = char.id;
  $('#emotionName').textContent = state.emotion || '平静';
  $('#dialogueEmotion').textContent = state.emotion || '平静';
  $('#moodBadge').textContent = state.emotion || '平静';
  $('#expressionLabel').textContent = char.expression_labels?.[state.expression] || state.expression || '平静';
  $('#moodFill').style.width = `${emotionValue(state.emotion)}%`;
  $('#sceneName').textContent = sceneName(state.scene);
  setExpression(state.expression, state.emotion, false);
  renderSceneSelect();
  renderOutfitSelect();
  renderTouchBar();
  renderTouchZones();
  updateModelBadge();
  try { window.PojiAdvanced?.renderDualStage?.(); } catch (error) { console.warn('advanced stage failed', error); }
}

function setExpression(key, emotion, animate = true) {
  const char = state.character;
  if (!char) return;
  const expressions = char.expressions || {};
  const keys = Object.keys(expressions);
  if (!keys.length) {
    // A character may intentionally have no expression images yet. Never
    // substitute a borrowed "base" expression from another character.
    state.expression = '';
    if (emotion) state.emotion = emotion;
    const img = $('#characterImage');
    img.removeAttribute('src');
    img.alt = char.name || '角色';
    $('#emotionName').textContent = state.emotion || '平静';
    $('#dialogueEmotion').textContent = state.emotion || '平静';
    $('#moodBadge').textContent = state.emotion || '平静';
    $('#expressionLabel').textContent = '未上传表情';
    $('#moodFill').style.width = `${emotionValue(state.emotion)}%`;
    return;
  }
  if (!expressions[key]) key = expressions.normal ? 'normal' : keys[0];
  if (!key) return;
  state.expression = key;
  if (emotion) state.emotion = emotion;
  const img = $('#characterImage');
  const src = `/${expressions[key]}`;
  if (img.getAttribute('src') !== src) {
    img.style.opacity = '0';
    const preload = new Image();
    preload.onload = () => {
      img.src = src;
      img.style.opacity = '1';
    };
    preload.src = src;
    if (!animate) {
      img.src = src;
      img.style.opacity = '1';
    }
  }
  img.alt = char.name || '角色';
  $('#emotionName').textContent = state.emotion || '平静';
  $('#dialogueEmotion').textContent = state.emotion || '平静';
  $('#moodBadge').textContent = state.emotion || '平静';
  $('#expressionLabel').textContent = char.expression_labels?.[key] || key;
  $('#moodFill').style.width = `${emotionValue(state.emotion)}%`;
}

function sceneName(sceneId) {
  const bg = (state.character?.backgrounds || []).find((b) => b.id === sceneId);
  return bg?.name || sceneId || '背景';
}

function loadScenePreference(characterId) {
  try {
    return JSON.parse(localStorage.getItem(`poji.scene.${characterId}`) || 'null');
  } catch (_) {
    return null;
  }
}

function saveScenePreference(bg) {
  if (!state.character || !bg) return;
  try {
    localStorage.setItem(`poji.scene.${state.character.id}`, JSON.stringify({ id: bg.id, name: bg.name || bg.id }));
  } catch (_) {}
}

function applyScene(sceneId, fromAI = true) {
  if (!state.character) return;
  const backgrounds = state.character.backgrounds || [];
  const bg = backgrounds.find((b) => b.id === sceneId) || backgrounds[0];
  if (!bg) {
    state.scene = '';
    $('#sceneName').textContent = '无背景';
    const select = $('#sceneSelect');
    if (select) select.innerHTML = '';
    $('#stageBg').style.background = 'linear-gradient(145deg, #e7f3f6, #cfe4ea)';
    return;
  }
  state.scene = bg.id;
  saveScenePreference(bg);
  $('#sceneName').textContent = bg.name || bg.id;
  $('#sceneSelect').value = bg.id;
  const stageBg = $('#stageBg');
  if (bg.image) {
    const fit = bg.fit || 'cover';
    const scale = Number(bg.scale ?? 100);
    const posX = Number(bg.posX ?? 50);
    const posY = Number(bg.posY ?? 50);
    const size = fit === 'contain' ? 'contain' : (bg.scale != null ? `${Math.max(30, scale)}% auto` : 'cover');
    stageBg.style.background = `linear-gradient(180deg, rgba(242,250,252,.05), rgba(31,58,70,.20)), url("${bg.image}") ${posX}% ${posY}% / ${size} no-repeat`;
  } else {
    stageBg.style.background = bg.css || 'linear-gradient(145deg,#e7f3f6,#cfe4ea)';
  }
  if (fromAI) toast(`场景切换：${bg.name || bg.id}`, 'ok');
}

function renderSceneSelect() {
  const select = $('#sceneSelect');
  const backgrounds = state.character?.backgrounds || [];
  select.innerHTML = backgrounds.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name || b.id)}</option>`).join('');
  select.value = state.scene;
}

function applyLayout(layout) {
  const layer = $('#characterLayer');
  const x = Number(layout.x || 0);
  const y = Number(layout.y || 0);
  const scale = Number(layout.scale || 1);
  layer.style.setProperty('--char-x', `${x}%`);
  layer.style.setProperty('--char-y', `${y}%`);
  layer.style.setProperty('--char-scale', scale);
  $('#stage').classList.toggle('is-upper', Boolean(layout.upper));
  $('#layoutXInput').value = x;
  $('#layoutYInput').value = y;
  $('#layoutScaleInput').value = Math.round(scale * 100);
  $('#upperBodyInput').checked = Boolean(layout.upper);
  $('#layoutXValue').textContent = `${x}%`;
  $('#layoutYValue').textContent = `${y}%`;
  $('#layoutScaleValue').textContent = `${Math.round(scale * 100)}%`;
  updateLayoutPreview();
  try { window.PojiAdvanced?.applyDualLayout?.(); } catch (error) { console.warn('advanced layout failed', error); }
}

function updateLayoutFromControls() {
  if (!state.character) return;
  state.character.layout = {
    x: Number($('#layoutXInput').value),
    y: Number($('#layoutYInput').value),
    scale: Number($('#layoutScaleInput').value) / 100,
    upper: $('#upperBodyInput').checked,
  };
  applyLayout(state.character.layout);
}

function updateLayoutPreview() {
  const img = $('#layoutPreviewImage');
  if (!img || !state.character) return;
  const previewPath = state.character.expressions?.[state.expression]
    || state.character.expressions?.normal
    || state.character.expressions?.[Object.keys(state.character.expressions || {})[0]]
    || '';
  if (previewPath) img.src = `/${previewPath}`; else img.removeAttribute('src');
}

const TOUCH_LAYOUT_DEFAULTS = {
  head: { x: 37, y: 7, w: 26, h: 20 },
  waist: { x: 35, y: 42, w: 30, h: 14 },
  legs: { x: 37, y: 60, w: 26, h: 24 },
};

function touchLayout(zone) {
  const fallback = TOUCH_LAYOUT_DEFAULTS[zone.id] || { x: 35, y: 32, w: 30, h: 16 };
  return {
    x: Number(zone.x ?? fallback.x),
    y: Number(zone.y ?? fallback.y),
    w: Number(zone.w ?? fallback.w),
    h: Number(zone.h ?? fallback.h),
  };
}

function renderTouchZones() {
  const wrap = $('#touchZones');
  wrap.innerHTML = '';
  const zones = state.character?.touch || [];
  zones.forEach((zone) => {
    const allowed = ['head', 'waist', 'legs'].includes(zone.id);
    const layout = touchLayout(zone);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `touch-zone ${allowed ? `touch-zone--${zone.id}` : ''}`;
    button.dataset.zone = zone.id;
    button.title = zone.name || zone.id;
    button.style.left = `${layout.x}%`;
    button.style.top = `${layout.y}%`;
    button.style.width = `${layout.w}%`;
    button.style.height = `${layout.h}%`;
    button.innerHTML = `<span>${escapeHtml(zone.name || zone.id)}</span><span class="touch-zone__delete" title="删除这个触摸区" aria-label="删除触摸区">×</span><span class="touch-zone__resize" title="拖动调整大小" aria-label="调整触摸区大小"></span>`;
    button.addEventListener('click', (event) => {
      if (state.touchEditing) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      sendTouch(zone.id);
    });
    const del = button.querySelector('.touch-zone__delete');
    del.addEventListener('pointerdown', (event) => event.stopPropagation());
    del.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      removeTouchZone(zone.id);
    });
    const resize = button.querySelector('.touch-zone__resize');
    resize.addEventListener('pointerdown', (event) => startTouchZoneResize(event, zone, button));
    button.addEventListener('pointerdown', (event) => startTouchZoneDrag(event, zone, button));
    wrap.appendChild(button);
  });
}

function toggleTouchEditing(force) {
  state.touchEditing = typeof force === 'boolean' ? force : !state.touchEditing;
  if (state.touchEditing) {
    if (state.editingLayout) toggleLayoutEditing(false);
    switchPage('chat');
  }
  $('#stage').classList.toggle('is-touch-editing', state.touchEditing);
  $('#touchEditDone').hidden = !state.touchEditing;
  renderTouchZones();
  const button = $('#editTouchLayoutButton');
  if (button) button.innerHTML = `${icon('move')}${state.touchEditing ? '完成调整' : '舞台调整'}`;
  toast(state.touchEditing ? '拖动触摸区调整位置；点右上角 × 删除；完成后点“完成触摸区编辑”' : '触摸区调整已结束');
}

let touchDrag = null;
function startTouchZoneDrag(event, zone, button) {
  if (!state.touchEditing || event.button !== 0) return;
  const stage = $('#stage').getBoundingClientRect();
  const layout = touchLayout(zone);
  touchDrag = {
    zone, button,
    startX: event.clientX,
    startY: event.clientY,
    x: layout.x,
    y: layout.y,
    w: layout.w,
    h: layout.h,
    stage,
    moved: false,
  };
  button.setPointerCapture?.(event.pointerId);
  event.preventDefault();
  event.stopPropagation();
}

document.addEventListener('pointermove', (event) => {
  if (!touchDrag || !state.character) return;
  const dx = ((event.clientX - touchDrag.startX) / touchDrag.stage.width) * 100;
  const dy = ((event.clientY - touchDrag.startY) / touchDrag.stage.height) * 100;
  if (Math.abs(dx) + Math.abs(dy) > 0.4) touchDrag.moved = true;
  const x = Math.max(0, Math.min(100 - touchDrag.w, touchDrag.x + dx));
  const y = Math.max(0, Math.min(100 - touchDrag.h, touchDrag.y + dy));
  touchDrag.zone.x = Math.round(x * 10) / 10;
  touchDrag.zone.y = Math.round(y * 10) / 10;
  touchDrag.zone.w = touchDrag.w;
  touchDrag.zone.h = touchDrag.h;
  touchDrag.button.style.left = `${touchDrag.zone.x}%`;
  touchDrag.button.style.top = `${touchDrag.zone.y}%`;
});

let touchResize = null;
function startTouchZoneResize(event, zone, button) {
  if (!state.touchEditing || event.button !== 0) return;
  const stage = $('#stage').getBoundingClientRect();
  const layout = touchLayout(zone);
  touchResize = {
    zone, button,
    startX: event.clientX,
    startY: event.clientY,
    w: layout.w,
    h: layout.h,
    stage,
  };
  button.setPointerCapture?.(event.pointerId);
  event.preventDefault();
  event.stopPropagation();
}

document.addEventListener('pointermove', (event) => {
  if (!touchResize || !state.character) return;
  const dw = ((event.clientX - touchResize.startX) / touchResize.stage.width) * 100;
  const dh = ((event.clientY - touchResize.startY) / touchResize.stage.height) * 100;
  touchResize.zone.w = Math.max(8, Math.min(80, touchResize.w + dw));
  touchResize.zone.h = Math.max(6, Math.min(80, touchResize.h + dh));
  touchResize.button.style.width = `${touchResize.zone.w}%`;
  touchResize.button.style.height = `${touchResize.zone.h}%`;
});

document.addEventListener('pointerup', async () => {
  if (touchResize && state.character) {
    touchResize = null;
    try {
      await api(`/api/characters/${encodeURIComponent(state.character.id)}`, { method: 'POST', body: state.character });
      renderTouchEditor();
      toast('触摸区大小已保存');
    } catch (error) {
      toast(error.message, 'error');
    }
    return;
  }
  if (!touchDrag || !state.character) return;
  const moved = touchDrag.moved;
  touchDrag = null;
  if (!moved) return;
  try {
    await api(`/api/characters/${encodeURIComponent(state.character.id)}`, { method: 'POST', body: state.character });
    toast('触摸区位置已保存');
  } catch (error) {
    toast(error.message, 'error');
  }
});

function renderTouchBar() {
  const bar = $('#touchBar');
  const zones = state.character?.touch || [];
  bar.innerHTML = `<span class="touch-bar-title">TOUCH</span>` + zones.map((zone) => `
    <button class="touch-pill" type="button" data-touch="${escapeHtml(zone.id)}">${icon(zone.id === 'head' ? 'heart' : zone.id === 'legs' ? 'spark' : 'wave')}${escapeHtml(zone.name || zone.id)}</button>
  `).join('') + `<span class="touch-bar-spacer"></span><button class="edit-position" type="button" id="editPositionInline">${state.editingLayout ? '完成调整' : '调整位置'}</button>`;
  $$('[data-touch]', bar).forEach((button) => button.addEventListener('click', () => sendTouch(button.dataset.touch)));
  const edit = $('#editPositionInline', bar);
  if (edit) edit.addEventListener('click', toggleLayoutEditing);
  bar.querySelectorAll('.touch-pill').forEach((pill) => {
    const zone = zones.find((z) => z.id === pill.dataset.touch);
    if (zone?.hint) pill.title = zone.hint;
  });
}

function toggleLayoutEditing(force) {
  state.editingLayout = typeof force === 'boolean' ? force : !state.editingLayout;
  $('#stage').classList.toggle('is-editing', state.editingLayout);
  $('#positionEditButton').textContent = state.editingLayout ? '完成调整' : '调整位置';
  const inline = $('#editPositionInline');
  if (inline) inline.textContent = state.editingLayout ? '完成调整' : '调整位置';
  window.PojiAdvanced?.onLayoutEditingChange?.(state.editingLayout);
  const dualEdit = window.PojiAdvanced?.isDualEnabled?.();
  toast(state.editingLayout
    ? (dualEdit ? '拖动角色调整位置；滚轮或右上角滑块调整大小，完成后自动保存' : '拖动角色调整位置，完成后保存角色')
    : '位置调整已结束');
}

function renderDialogue() {
  if (window.PojiAdvanced?.isWaitingForTarget?.()) {
    $('#dialogueName').textContent = '对话对象待选择';
    $('#dialogueEmotion').textContent = '双角色';
    $('#dialogueText').textContent = '请先在上方“对话对象”下拉列表中选择这次想对话的角色，然后再发送消息。两位角色已同时载入。';
    $('#innerOsBox').hidden = true;
    $('#innerOsText').textContent = '';
    $('#typingState').textContent = '';
    $('#localActionResult').hidden = true;
    return;
  }
  // Normal dialogue rendering: make sure the nameplate reflects the currently
  // selected target (e.g. after hiding the other role in dual mode, where
  // renderAll is not necessarily called again).
  if (state.character) {
    $('#dialogueName').textContent = state.character.name || '角色';
    $('#dialogueEmotion').textContent = state.emotion || state.character.emotion_default || '平静';
  }
  const last = [...state.messages].reverse().find((m) => m.role === 'assistant');
  if (!last) return;
  state.expression = state.character?.expressions?.[last.expression] ? last.expression : state.expression;
  state.emotion = last.emotion || state.emotion;
  state.innerOs = last.inner_os || '';
  if (last.scene && state.character?.backgrounds?.some((b) => b.id === last.scene)) {
    state.scene = last.scene;
    applyBackground(last.scene, false);
  }
  setExpression(state.expression, state.emotion, false);
  $('#dialogueText').textContent = last.content || '';
  $('#dialogueTime').textContent = formatLogTime(last.timestamp) || '刚刚';
  $('#innerOsText').textContent = last.inner_os || '';
  $('#innerOsBox').hidden = !(state.showInnerOs && last.inner_os);
  $('#innerOsButton').classList.toggle('is-active', state.showInnerOs);
  $('#stage').scrollIntoView({ block: 'nearest' });
}

function appendMessage(message) {
  state.messages.push(message);
  renderDialogue();
}

function setTyping(typing, label = '正在输入') {
  const el = $('#typingState');
  el.textContent = typing ? label : '';
  el.classList.toggle('is-typing', typing);
}

/* -------------------------------------------------------------------------
   Chat
   ------------------------------------------------------------------------- */
async function sendMessage() {
  if (state.pending || !state.character) return;
  if (window.PojiAdvanced?.isWaitingForTarget?.()) {
    toast('请先在上方下拉列表选择对话对象', 'error');
    $('#chatTargetSelect')?.focus();
    return;
  }
  const input = $('#composerInput');
  const text = input.value.trim();
  if (!text && !state.image) return;
  if (text) maybeHandleVideoUserText(text);
  const image = state.image;
  const imageName = state.imageName;
  const isVision = Boolean(image);
  const history = state.messages
    .map(({ role, content, expression, emotion, scene, proactive, touch, widget_actions, local_actions, local_results }) => ({ role, content, expression, emotion, scene, proactive, touch, widget_actions, local_actions, local_results }))
    .filter((m) => m.content);
  const userMessage = { role: 'user', content: text || '（发来一张图片）', timestamp: new Date().toISOString(), image: imageName };
  state.messages.push(userMessage);
  input.value = '';
  autoGrowComposer();
  clearImage();
  setTyping(true, isVision ? '正在看图片' : '正在输入');
  state.pending = true;
  updatePendingUi(true);
  renderDialogue();
  try {
    const body = {
      character_id: state.character.id,
      session_id: state.sessionId,
      outfit_id: state.character.active_outfit,
      message: text,
      history,
      search: state.search || /###\s*.+?\s*###/.test(text),
      image,
      lat: state.location?.lat,
      lon: state.location?.lon,
      location_label: state.location?.label || state.settings?.map?.default_city || '当前位置',
      weather: state.weather || null,
      current_scene: state.scene,
      current_emotion: state.emotion,
      current_expression: state.expression,
      widget_state: getWidgetState(),
      ...(window.PojiAdvanced?.chatContext?.() || {}),
    };
    const data = await api(isVision ? '/api/vision' : '/api/chat', { method: 'POST', body });
    applyAssistantReply(data);
    state.sessionId = data.session_id || state.sessionId;
    if (state.settings.behavior?.save_history) refreshSessionsSoon();
  } catch (error) {
    state.messages.push({ role: 'assistant', content: `（连接失败：${error.message}）`, expression: 'sad', emotion: '担心', timestamp: new Date().toISOString(), error: true });
    renderDialogue();
    toast(error.message, 'error');
  } finally {
    state.pending = false;
    setTyping(false);
    try { window.PojiAdvanced?.syncDualSlot?.(); } catch (error) { console.warn('advanced slot sync failed', error); }
    updatePendingUi(false);
    resetIdleTimer();
  }
}

async function sendTouch(zoneId) {
  if (state.pending || !state.character) return;
  if (window.PojiAdvanced?.isWaitingForTarget?.()) {
    toast('请先选择对话对象，再触摸角色', 'error');
    return;
  }
  const zone = (state.character.touch || []).find((z) => z.id === zoneId);
  if (!zone) return;
  const history = state.messages
    .map(({ role, content, expression, emotion, scene, proactive, touch, widget_actions, local_actions, local_results }) => ({ role, content, expression, emotion, scene, proactive, touch, widget_actions, local_actions, local_results }))
    .filter((m) => m.content);
  state.messages.push({ role: 'user', content: `（${zone.name || '触碰'}）`, timestamp: new Date().toISOString(), touch: true });
  setTyping(true, '正在反应');
  state.pending = true;
  updatePendingUi(true);
  renderDialogue();
  try {
    const data = await api('/api/touch', { method: 'POST', body: {
      character_id: state.character.id, session_id: state.sessionId, outfit_id: state.character.active_outfit, zone: zoneId, message: '', history,
      search: false, current_scene: state.scene, current_emotion: state.emotion, current_expression: state.expression,
      widget_state: getWidgetState(),
      lat: state.location?.lat, lon: state.location?.lon,
      location_label: state.location?.label || state.settings?.map?.default_city || '当前位置',
      weather: state.weather || null,
    } });
    applyAssistantReply(data);
    state.sessionId = data.session_id || state.sessionId;
  } catch (error) {
    state.messages.push({ role: 'assistant', content: `（${error.message}）`, expression: 'worry', emotion: '担心', timestamp: new Date().toISOString(), error: true });
    renderDialogue();
    toast(error.message, 'error');
  } finally {
    state.pending = false;
    setTyping(false);
    try { window.PojiAdvanced?.syncDualSlot?.(); } catch (error) { console.warn('advanced slot sync failed', error); }
    updatePendingUi(false);
    resetIdleTimer();
  }
}

function applyAssistantReply(data) {
  let sceneId = data.scene || state.scene;
  if (data.scene_image_url) {
    const autoId = data.scene || `auto_${Date.now().toString(36)}`;
    const bg = {
      id: autoId,
      name: data.scene_name || '新场景',
      image: data.scene_image_url,
      source: data.scene_source_url || data.scene_image_url,
      source_type: data.scene_source_type || 'crawler',
      fit: 'cover',
      scale: 100,
      posX: 50,
      posY: 50,
      auto: true,
    };
    const index = (state.character?.backgrounds || []).findIndex((item) => item.id === autoId);
    if (index >= 0) state.character.backgrounds[index] = { ...state.character.backgrounds[index], ...bg };
    else state.character.backgrounds = [...(state.character.backgrounds || []), bg];
    sceneId = autoId;
    state.autoScene = { id: autoId, name: bg.name };
    // Keep the scene dropdown in sync immediately; this matters for locally
    // AI-generated backgrounds that are already saved by the backend.
    try { renderSceneSelect(); } catch (_) {}
  }
  if (data.outfit_id && state.character?.outfits) {
    const outfit = state.character.outfits.find((item) => item.id === data.outfit_id);
    if (outfit) {
      syncOutfitFromTopLevel();
      state.character.active_outfit = outfit.id;
      state.character.expressions = { ...(outfit.expressions || {}) };
      if (!state.character.expressions[state.expression]) {
        state.expression = state.character.expressions.normal ? 'normal' : (Object.keys(state.character.expressions)[0] || '');
        state.emotion = state.character.expression_labels?.[state.expression] || state.emotion;
      }
      renderOutfitSelect();
      renderOutfitEditor();
    }
  }
  const fallbackExpr = state.character?.expressions?.normal ? 'normal' : (Object.keys(state.character?.expressions || {})[0] || '');
  const message = {
    role: 'assistant',
    content: data.reply || '',
    emotion: data.emotion || '平静',
    expression: data.expression || fallbackExpr,
    scene: sceneId,
    inner_os: data.inner_os || '',
    sources: data.sources || [],
    widget_actions: data.widget_actions || [],
    local_actions: data.local_actions || [],
    local_results: data.local_results || [],
    proactive: data.proactive || '',
    timestamp: data.timestamp || new Date().toISOString(),
  };
  state.messages.push(message);
  state.expression = message.expression;
  state.emotion = message.emotion;
  state.scene = message.scene;
  state.innerOs = message.inner_os;
  setExpression(message.expression, message.emotion, true);
  applyBackground(message.scene, false);
  renderDialogue();
  if (data.scene_name && data.scene_image_url) {
    const prefix = data.scene_source_type === 'ai_generated' ? 'AI 生图场景：' : '场景切换：';
    const suffix = data.scene_fallback === 'search' ? '（AI 生图失败，已改用联网搜图）' : '';
    toast(`${prefix}${data.scene_name}${suffix}`);
  }
  if (data.outfit_changed) toast(`已换装：${data.outfit_name || ''}`);
  if (state.autoScene) setTimeout(refreshCharacterAfterScene, 4200);
  if (data.sources?.length) {
    const sourceLine = data.sources.map((s) => s.title).slice(0, 3).join(' · ');
    $('#dialogueTime').textContent = `${formatLogTime(message.timestamp)} · 参考：${sourceLine}`;
  }
  renderLocalResults(data.local_results || []);
  refreshStory();
  applyWidgetActions(data.widget_actions);
  const assistResult = (data.local_results || []).find((item) => item && item.tool === 'assist' && item.action === 'image_search');
  if (assistResult) showAssistResults(assistResult, true);
  maybeStartExternalVideoWatch(data.local_results || []);
  try { window.PojiAdvanced?.afterAssistantReply?.(data); } catch (error) { console.warn('advanced reply hook failed', error); }
}

function renderLocalResults(results) {
  const box = $('#localActionResult');
  if (!box) return;
  if (!Array.isArray(results) || !results.length) {
    box.hidden = true;
    box.innerHTML = '';
    box.classList.remove('is-error');
    return;
  }
  const lines = results.map((item) => {
    if (item.tool === 'advanced') {
      const title = item.label || item.action || '高级积木';
      const detail = item.detail || item.error || '';
      return `<span class="${item.ok === false ? 'is-error' : ''}"><strong>高级 · ${escapeHtml(title)}</strong>${detail ? ' ' + escapeHtml(detail) : ''}</span>`;
    }
    const label = `${item.tool || ''} / ${item.action || ''}`;
    if (!item.ok) return `<span class="is-error">${escapeHtml(label)} 失败：${escapeHtml(item.error || '未知错误')}</span>`;
    if (item.action === 'list') {
      const names = (item.entries || []).slice(0, 8).map((entry) => entry.name + (entry.type === 'dir' ? '/' : '')).join('、');
      return `<strong>${escapeHtml(label)}</strong> ${escapeHtml(item.path || '')}<br>${escapeHtml(names || '（空目录）')}${(item.entries || []).length > 8 ? ' …' : ''}`;
    }
    if (item.action === 'nearby' || item.action === 'refresh') {
      const places = item.places || [];
      const preview = places.slice(0, 4).map((p) => `${p.name}（${p.open_status || '状态未提供'}，约 ${p.distance_text || `${p.distance_m || 0} 米`}）`).join('、');
      return `<strong>${escapeHtml(label)}</strong> ${Number(item.count || places.length)} 个地点${preview ? '：' + escapeHtml(preview) : ''}`;
    }
    if (item.tool === 'assist' && item.action === 'image_search') {
      return `<strong>辅助功能 / 找图</strong> ${Number(item.count || (item.images || []).length)} 张 · ${escapeHtml(item.site_label || item.site_type || '综合图片')} · 主题“${escapeHtml(item.topic || item.query || '')}” → 已在辅助功能小组件展示`;
    }
    if (item.action === 'read') return `<strong>${escapeHtml(label)}</strong> ${escapeHtml(item.path || '')} · ${(item.content || '').length} 字符`;
    if (item.action === 'search') return `<strong>${escapeHtml(label)}</strong> ${escapeHtml(item.path || '')} · ${(item.matches || []).length} 个匹配`;
    if (item.action === 'ocr') {
      const preview = String(item.summary || '').slice(0, 160);
      return `<strong>${escapeHtml(label)}</strong> 识别到 ${Number(item.count || 0)} 段文字${preview ? '：' + escapeHtml(preview) : ''}`;
    }
    if (item.action === 'click_text') {
      return `<strong>${escapeHtml(label)}</strong> 点击“${escapeHtml(item.text || '')}” · (${Number(item.x || 0)}, ${Number(item.y || 0)})${item.matches > 1 ? ' · ' + Number(item.matches) + ' 处匹配' : ''}`;
    }
    if (item.action === 'click' || item.action === 'type' || item.action === 'hotkey' || item.action === 'press' || item.action === 'move' || item.action === 'scroll' || item.action === 'drag' || item.action === 'open' || item.action === 'screenshot') return `<strong>${escapeHtml(label)}</strong> 已执行`;
    return `<strong>${escapeHtml(label)}</strong> ${escapeHtml(item.path || item.destination || '')}`;
  });
  box.innerHTML = lines.map((line) => `<div>${line}</div>`).join('');
  box.hidden = false;
}

/* -------------------------------------------------------------------------
   Assist image widget (crawler decoupled from system-level control)
   ------------------------------------------------------------------------- */
function initAssistWidget() {
  $('#assistSearchButton')?.addEventListener('click', searchAssistManually);
  $('#assistTopicInput')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); searchAssistManually(); }
  });
  $('#assistSiteTypeSelect')?.addEventListener('change', () => {
    if ($('#assistTopicInput')?.value.trim() && state.assist.images?.length) searchAssistManually();
  });
}

function showAssistResults(result, open = true) {
  if (!result) return;
  state.assist = {
    topic: String(result.topic || result.query || '').slice(0, 100),
    siteType: String(result.site_type || 'general'),
    images: Array.isArray(result.images) ? result.images : [],
    query: String(result.query || result.topic || ''),
    sources: Array.isArray(result.sources) ? result.sources : [],
    siteLabel: String(result.site_label || ''),
  };
  if (open) openWidget('assist');
  renderAssistImages();
}

function renderAssistImages() {
  const grid = $('#assistGrid');
  if (!grid) return;
  const topic = state.assist.topic || '';
  const images = state.assist.images || [];
  const siteLabel = state.assist.siteLabel || $('#assistSiteTypeSelect')?.selectedOptions?.[0]?.textContent || '综合图片';
  const meta = $('#assistMeta');
  const badge = $('#assistSourceBadge');
  if (meta) {
    meta.textContent = topic
      ? `${siteLabel} · 主题“${topic}” · ${images.length} 张 · 来源 ${state.assist.sources?.join(' / ') || '图片爬虫'}`
      : '角色会在合适的话题里自动找图；也可以手动搜索';
  }
  if (badge) badge.textContent = 'image_crawler.py';
  const hint = $('#assistHint');
  if (hint) {
    const downloaded = images.filter((img) => img.local || img.display_mode === 'download').length;
    hint.textContent = images.length
      ? `共 ${images.length} 张：${images.length - downloaded} 张直接以 URL 显示，${downloaded} 张已下载到本地；图源 ${state.assist.sources?.join(' / ') || '常用图片网站'}。`
      : '还没有图片。对角色说“找几张雨夜街道的图”，或输入主题后点“找图”。';
  }
  if (!images.length) {
    grid.innerHTML = '<div class="assist-empty">没有找到可用图片；换个更具体的主题，或稍后再试。</div>';
    return;
  }
  grid.innerHTML = images.map((img, index) => {
    const title = escapeHtml(img.title || topic || '图片');
    const source = escapeHtml(img.source || '图片网站');
    const mode = img.display_mode === 'url' ? 'URL 直显' : '已下载';
    const fallback = img.display_mode === 'url' && img.fallback_url
      ? `/api/image-proxy?url=${encodeURIComponent(img.fallback_url)}&ref=${encodeURIComponent('https://www.bing.com/')}`
      : '';
    const openUrl = img.local ? img.display_url : (img.url || img.display_url);
    const localFlag = (img.local || img.display_mode === 'download') ? '1' : '0';
    return `<figure class="assist-card" data-assist-index="${index}">
      <div class="assist-thumb"><img class="assist-image" src="${escapeHtml(img.display_url || '')}" alt="${title}" loading="lazy" referrerpolicy="no-referrer" data-fallback="${escapeHtml(fallback)}" data-assist-url="${escapeHtml(img.url || '')}" data-assist-ref="${escapeHtml(img.referer || '')}" data-local="${localFlag}"><span class="assist-mode">${mode}</span></div>
      <figcaption><strong title="${title}">${title}</strong><span>${source}</span></figcaption>
      <div class="assist-card__links"><a href="${escapeHtml(openUrl)}" target="_blank" rel="noreferrer">打开原图 ↗</a><span>${escapeHtml(img.site_label || '')}</span></div>
    </figure>`;
  }).join('');
  $$('.assist-image', grid).forEach((img) => {
    img.addEventListener('error', async () => {
      // A URL that probed OK can still expire or refuse the widget's proxy.
      // In that case download it through the crawler instead of leaving a
      // broken tile, which is the "URL when possible, download otherwise" path.
      if (img.dataset.local !== '1' && img.dataset.downloadTried !== '1' && img.dataset.assistUrl) {
        img.dataset.downloadTried = '1';
        try {
          const downloaded = await api('/api/assist-download', { method: 'POST', body: { url: img.dataset.assistUrl, ref: img.dataset.assistRef || '' } });
          if (downloaded && downloaded.display_url) {
            img.dataset.local = '1';
            img.src = downloaded.display_url;
            return;
          }
        } catch (_) {}
      }
      const fallback = img.dataset.fallback;
      if (fallback && img.dataset.retried !== '1') {
        img.dataset.retried = '1';
        img.src = fallback;
      } else {
        img.closest('.assist-thumb')?.classList.add('is-broken');
      }
    });
  });
}

async function searchAssistManually() {
  const topic = $('#assistTopicInput')?.value.trim();
  if (!topic) { toast('请输入想找的图片主题', 'error'); return; }
  const siteType = $('#assistSiteTypeSelect')?.value || 'general';
  openWidget('assist');
  const grid = $('#assistGrid');
  if (grid) grid.innerHTML = '<div class="assist-empty">正在通过爬虫抓取图片…</div>';
  const button = $('#assistSearchButton');
  if (button) button.disabled = true;
  try {
    const data = await api('/api/assist-search', { method: 'POST', body: { topic, site_type: siteType, limit: 9 } });
    showAssistResults(data, false);
    toast(`找到 ${data.images?.length || 0} 张图片`);
  } catch (error) {
    if (grid) grid.innerHTML = `<div class="assist-empty">${escapeHtml(error.message || '图片爬取失败')}</div>`;
    toast(error.message || '图片爬取失败', 'error');
  } finally {
    if (button) button.disabled = false;
  }
}

/* -------------------------------------------------------------------------
   Browser widget
   ------------------------------------------------------------------------- */
const browserState = { history: [], index: -1, query: '' };
function initBrowserWidget() {
  const address = $('#browserAddress');
  if (!address) return;
  $('#browserGo')?.addEventListener('click', () => browserGo());
  address.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      browserGo();
    }
  });
  $('#browserBack')?.addEventListener('click', () => browserStep(-1));
  $('#browserForward')?.addEventListener('click', () => browserStep(1));
  $('#browserHome')?.addEventListener('click', () => browserHome());
  $$('[data-browser-chip]').forEach((button) => button.addEventListener('click', () => browserSearch(button.dataset.browserChip)));
}

function browserGo() {
  const value = ($('#browserAddress')?.value || '').trim();
  if (!value) return;
  if (/^https?:\/\//i.test(value)) browserOpenUrl(value);
  else browserSearch(value);
}

function browserPushHistory(entry) {
  browserState.history = browserState.history.slice(0, browserState.index + 1);
  browserState.history.push(entry);
  browserState.index = browserState.history.length - 1;
}

function browserStep(delta) {
  const next = browserState.index + delta;
  if (next < 0 || next >= browserState.history.length) return;
  browserState.index = next;
  const entry = browserState.history[next];
  if (entry.type === 'search') browserSearch(entry.query, false);
  else if (entry.type === 'url') browserOpenUrl(entry.url, false);
  else browserHome();
}

function browserHome() {
  browserState.query = '';
  if ($('#browserAddress')) $('#browserAddress').value = '';
  const frame = $('#browserFrame');
  const page = $('#browserPage');
  if (frame) { frame.hidden = true; frame.removeAttribute('src'); }
  if (page) {
    page.hidden = false;
    page.innerHTML = '<div class="browser-home"><div class="browser-logo">Bing</div><p>仿浏览器窗口 · 输入关键词搜索，或直接打开网址</p><div class="browser-chips"><button type="button" data-browser-chip="今天的天气">今天的天气</button><button type="button" data-browser-chip="附近好吃的">附近好吃的</button><button type="button" data-browser-chip="最近有什么电影">最近有什么电影</button></div></div>';
    $$('[data-browser-chip]', page).forEach((button) => button.addEventListener('click', () => browserSearch(button.dataset.browserChip)));
  }
}

async function browserSearch(query, push = true) {
  const text = String(query || '').trim();
  if (!text) return;
  openWidget('browser');
  browserState.query = text;
  if ($('#browserAddress')) $('#browserAddress').value = text;
  if (push) browserPushHistory({ type: 'search', query: text });
  const page = $('#browserPage');
  const frame = $('#browserFrame');
  if (frame) { frame.hidden = true; frame.removeAttribute('src'); }
  if (page) {
    page.hidden = false;
    page.innerHTML = `<div class="browser-search-title">Bing 搜索：${escapeHtml(text)}<small>正在搜索…</small></div>`;
  }
  try {
    const data = await api('/api/browser-search', { method: 'POST', body: { query: text, location: state.location?.label || state.settings?.map?.default_city || '' } });
    const results = data.results || [];
    if (!page) return;
    page.innerHTML = `<div class="browser-search-title">Bing 搜索：${escapeHtml(text)}<small>${results.length} 个结果</small></div>` + (
      results.length ? results.map((result) => `<a class="browser-result" href="${escapeHtml(result.url)}" data-browser-page-url="${escapeHtml(result.url)}"><strong>${escapeHtml(result.title || result.url)}</strong><span>${escapeHtml(result.snippet || '')}</span><small>${escapeHtml(result.url)}</small></a>`).join('') : '<div class="browser-result-empty">没有找到结果，换个关键词试试。</div>'
    );
    $$('[data-browser-page-url]', page).forEach((link) => link.addEventListener('click', (event) => {
      event.preventDefault();
      browserOpenUrl(link.dataset.browserPageUrl);
    }));
  } catch (error) {
    if (page) page.innerHTML = `<div class="browser-result-empty">${escapeHtml(error.message)}</div>`;
  }
}

function browserOpenUrl(url, push = true) {
  openWidget('browser');
  const page = $('#browserPage');
  const frame = $('#browserFrame');
  if (!frame) return;
  frame.hidden = false;
  frame.src = `/api/browser-fetch?url=${encodeURIComponent(url)}`;
  if (page) page.hidden = true;
  if ($('#browserAddress')) $('#browserAddress').value = url;
  if (push) browserPushHistory({ type: 'url', url });
}

const ticState = { board: Array(9).fill(''), winner: '', thinking: false, difficulty: 'normal', characterFirst: false };
const TIC_LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

function ticLocalWinner(board) {
  for (const [a, b, c] of TIC_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a];
  }
  return board.every(Boolean) ? 'draw' : '';
}

function initTicTacToe() {
  if (!$('#tttBoard')) return;
  $$('[data-ttt-cell]').forEach((button) => button.addEventListener('click', () => ticUserMove(Number(button.dataset.tttCell))));
  $('#tttResetButton')?.addEventListener('click', () => { ticReset(); });
  $('#tttFirstButton')?.addEventListener('click', () => { ticReset(); ticRequest(true); });
  $('#tttDifficulty')?.addEventListener('change', () => { ticState.difficulty = $('#tttDifficulty').value; ticReset(); });
  ticReset();
}

function ticReset() {
  ticState.board = Array(9).fill('');
  ticState.winner = '';
  ticState.thinking = false;
  ticState.characterFirst = false;
  $('#tttComment').textContent = '来一局吧，你先下。';
  ticRender();
}

function ticRender() {
  const winCells = new Set();
  if (ticState.winner && ticState.winner !== 'draw') {
    for (const line of TIC_LINES) {
      const [a, b, c] = line;
      if (ticState.board[a] && ticState.board[a] === ticState.board[b] && ticState.board[a] === ticState.board[c]) {
        winCells.add(a); winCells.add(b); winCells.add(c);
      }
    }
  }
  $$('[data-ttt-cell]').forEach((button) => {
    const index = Number(button.dataset.tttCell);
    const value = ticState.board[index];
    button.textContent = value;
    button.classList.toggle('is-x', value === 'X');
    button.classList.toggle('is-o', value === 'O');
    button.classList.toggle('is-win', winCells.has(index));
    button.disabled = Boolean(value) || Boolean(ticState.winner) || ticState.thinking;
  });
  const status = $('#tttStatus');
  if (status) {
    if (ticState.winner === 'X') status.textContent = '你赢了';
    else if (ticState.winner === 'O') status.textContent = '角色赢了';
    else if (ticState.winner === 'draw') status.textContent = '平局';
    else if (ticState.thinking) status.textContent = '角色思考中…';
    else status.textContent = '轮到你（X）';
  }
}

async function ticRequest(characterFirst = ticState.characterFirst) {
  if (ticState.thinking || !state.character) return;
  ticState.characterFirst = Boolean(characterFirst);
  ticState.thinking = true;
  ticRender();
  try {
    const data = await api('/api/tictactoe', { method: 'POST', body: {
      character_id: state.character.id,
      outfit_id: state.character.active_outfit,
      board: ticState.board.slice(),
      difficulty: ticState.difficulty,
      character_first: ticState.characterFirst,
      history: state.messages.map(({ role, content }) => ({ role, content })).filter((m) => m.content).slice(-8),
      current_scene: state.scene,
      current_emotion: state.emotion,
      current_expression: state.expression,
    } });
    if (Array.isArray(data.board)) ticState.board = data.board;
    ticState.winner = data.winner || '';
    $('#tttComment').textContent = data.reply || (ticState.winner ? '这局结束了。' : '轮到你了。');
    if (data.expression) {
      state.expression = data.expression;
      state.emotion = data.emotion || state.emotion;
      setExpression(data.expression, state.emotion, true);
    }
  } catch (error) {
    $('#tttComment').textContent = `（下棋失败：${error.message}）`;
  } finally {
    ticState.thinking = false;
    ticRender();
  }
}

function ticUserMove(index) {
  if (ticState.thinking || ticState.winner || ticState.board[index]) return;
  ticState.board[index] = 'X';
  ticState.winner = ticLocalWinner(ticState.board);
  ticRender();
  ticRequest(ticState.characterFirst);
}

window.addEventListener('message', (event) => {
  if (event.source !== $('#browserFrame')?.contentWindow || event.origin !== 'null') return;
  if (event.data?.type === 'poji-browser-navigate' && typeof event.data.url === 'string') {
    browserOpenUrl(event.data.url);
  }
});

function getWidgetState() {
  const audio = $('#audioElement');
  const video = $('#videoElement');
  return {
    open: { ...widgetOpen },
    audio: {
      playing: Boolean(audio && !audio.hidden && !audio.paused && audioState.tracks.length),
      current: audioState.tracks[audioState.index]?.name || '',
      tracks: audioState.tracks.map((track) => track.name),
    },
    video: {
      playing: Boolean(video && !video.hidden && !video.paused),
      title: $('#videoTitle')?.textContent || '',
    },
    clock: {
      enabled: Boolean($('#alarmEnabled')?.checked),
      time: $('#alarmTime')?.value || '',
    },
    browser: { query: browserState.query || '' },
    tictactoe: { board: ticState.board.slice(), winner: ticState.winner || '' },
    assist: { topic: state.assist.topic || '', site_type: state.assist.siteType || 'general', count: (state.assist.images || []).length },
    midi: window.PojiMidi?.getState?.() || { loaded: false },
    tv: window.PojiTv?.getState?.() || { loaded: false },
    radio: window.PojiRadio?.getState?.() || { loaded: false },
    ssh: window.PojiSsh?.getState?.() || { connected: false },
  };
}

function applyWidgetActions(actions) {
  if (!Array.isArray(actions) || !actions.length) return;
  for (const action of actions) {
    const widget = String(action.widget || '');
    const kind = String(action.action || '');
    if (!widgetEl(widget)) continue;
    if (['maximize', 'restore', 'resize', 'move'].includes(kind)) {
      if (!widgetOpen[widget]) openWidget(widget);
      else widgetEl(widget).style.zIndex = String(++widgetZ);
      applyWidgetGeometryAction(widget, action);
      continue;
    }
    if (widget === 'tictactoe') {
      if (kind === 'close') closeWidget('tictactoe');
      else openWidget('tictactoe');
      continue;
    }
    if (widget === 'assist') {
      if (kind === 'close') closeWidget('assist');
      else openWidget('assist');
      continue;
    }
    if (widget === 'midi') {
      if (kind === 'close') { try { window.PojiMidi?.stop?.(); } catch (_) {} closeWidget('midi'); continue; }
      openWidget('midi');
      try { window.PojiMidi?.applyAction?.(action); } catch (error) { console.warn('midi action failed', error); }
      continue;
    }
    if (widget === 'tv') {
      if (kind === 'close') { try { window.PojiTv?.stop?.(); } catch (_) {} closeWidget('tv'); continue; }
      openWidget('tv');
      try { window.PojiTv?.applyAction?.(action); } catch (error) { console.warn('tv action failed', error); }
      continue;
    }
    if (widget === 'radio') {
      if (kind === 'close') { try { window.PojiRadio?.stop?.(); } catch (_) {} closeWidget('radio'); continue; }
      openWidget('radio');
      try { window.PojiRadio?.applyAction?.(action); } catch (error) { console.warn('radio action failed', error); }
      continue;
    }
    if (widget === 'ssh') {
      if (kind === 'close') { try { window.PojiSsh?.stop?.(); } catch (_) {} closeWidget('ssh'); continue; }
      openWidget('ssh');
      try { window.PojiSsh?.applyAction?.(action); } catch (error) { console.warn('ssh action failed', error); }
      continue;
    }
    if (widget === 'audio') {
      if (kind === 'close') { $('#audioElement')?.pause(); closeWidget('audio'); continue; }
      openWidget('audio');
      if (kind === 'next') { if (audioState.tracks.length) { suppressAudioComment = true; stepAudio(1); } }
      else if (kind === 'prev') { if (audioState.tracks.length) { suppressAudioComment = true; stepAudio(-1); } }
      else if (kind === 'play') { if ($('#audioElement')?.paused) $('#audioElement').play().catch(() => {}); }
      else if (kind === 'pause') { $('#audioElement')?.pause(); }
      else if (kind === 'play_track') {
        let index = Number.isInteger(action.index) ? action.index : -1;
        if (index < 0 && action.name) index = audioState.tracks.findIndex((track) => track.name === action.name || track.name.includes(action.name));
        if (index >= 0 && index < audioState.tracks.length) {
          suppressAudioComment = true;
          playAudioIndex(index);
        }
      }
    } else if (widget === 'video') {
      if (kind === 'close') { $('#videoElement')?.pause(); stopVideoWatch('widget'); closeWidget('video'); continue; }
      openWidget('video');
      const video = $('#videoElement');
      if (kind === 'play' && video && !video.hidden) video.play().catch(() => {});
      else if (kind === 'pause' && video) { video.pause(); stopVideoWatch('widget'); }
    } else if (widget === 'clock') {
      if (kind === 'close') { closeWidget('clock'); continue; }
      openWidget('clock');
      if (kind === 'set_alarm' && action.time) {
        $('#alarmTime').value = action.time;
        $('#alarmEnabled').checked = true;
        setAlarmFromInputs();
      } else if (kind === 'cancel_alarm') {
        $('#alarmEnabled').checked = false;
        setAlarmFromInputs();
      }
    } else if (widget === 'browser') {
      if (kind === 'close') { closeWidget('browser'); continue; }
      openWidget('browser');
      if (kind === 'search' && action.query) browserSearch(action.query);
      else if (kind === 'home') browserHome();
    }
  }
}

/* -------------------------------------------------------------------------
   Idle / proactive conversation
   ------------------------------------------------------------------------- */
let idleTimer = null;
let idleInFlight = false;
let idleStreak = 0;
let lastAudioComment = '';
let suppressAudioComment = false;
let audioCommentInFlight = false;
const videoWatch = {
  timer: null,
  source: '',
  inFlight: false,
  title: '',
  externalUntil: 0,
  lastCommentAt: 0,
  lastUserAt: 0,
};

function dialogueModalOpen() {
  return Boolean(document.querySelector('.modal-layer:not([hidden])'));
}

function idleSettings() {
  return state.settings?.behavior || {};
}

function scheduleIdleTimer() {
  clearTimeout(idleTimer);
  const behavior = idleSettings();
  if (!state.character || behavior.idle_chat_enabled === false) return;
  const seconds = Math.max(20, Number(behavior.idle_chat_seconds) || 100);
  const backoff = idleStreak >= 2 ? 3.2 : idleStreak === 1 ? 2 : 1;
  const wait = Math.round(seconds * backoff * (0.85 + Math.random() * 0.3) * 1000);
  idleTimer = setTimeout(triggerIdle, wait);
}

function resetIdleTimer() {
  idleStreak = 0;
  scheduleIdleTimer();
}

function proactiveContext(kind) {
  return {
    kind,
    character_id: state.character?.id,
    outfit_id: state.character?.active_outfit,
    session_id: state.sessionId,
    history: state.messages
      .map(({ role, content, expression, emotion, scene, proactive, touch, widget_actions, local_actions, local_results }) => ({ role, content, expression, emotion, scene, proactive, touch, widget_actions, local_actions, local_results }))
      .filter((m) => m.content),
    current_scene: state.scene,
    current_emotion: state.emotion,
    current_expression: state.expression,
    widget_state: getWidgetState(),
    lat: state.location?.lat,
    lon: state.location?.lon,
    location_label: state.location?.label || state.settings?.map?.default_city || '当前位置',
    weather: state.weather || null,
  };
}

async function triggerIdle() {
  idleInFlight = false;
  if (window.PojiAdvanced?.isWaitingForTarget?.()) {
    scheduleIdleTimer();
    return;
  }
  if (videoWidgetPlaying() || (videoWatch.source === 'external' && Date.now() < videoWatch.externalUntil)) {
    scheduleIdleTimer();
    return;
  }
  if (!state.character || state.pending || state.currentPage !== 'chat' || document.hidden || dialogueModalOpen()) {
    scheduleIdleTimer();
    return;
  }
  if ($('#composerInput')?.value.trim()) {
    scheduleIdleTimer();
    return;
  }
  idleInFlight = true;
  state.pending = true;
  updatePendingUi(true);
  setTyping(true, '安静地等着你');
  try {
    const body = proactiveContext('idle');
    const audio = getAudioContext();
    if (audio) {
      body.track = audio.track;
      body.playlist = audio.playlist;
    }
    const data = await api('/api/proactive', { method: 'POST', body });
    applyAssistantReply(data);
    state.sessionId = data.session_id || state.sessionId;
    idleStreak += 1;
    if (state.settings.behavior?.save_history) refreshSessionsSoon();
  } catch (_) {
    // Proactive comments should never interrupt the conversation with an error toast.
  } finally {
    state.pending = false;
    idleInFlight = false;
    setTyping(false);
    updatePendingUi(false);
    scheduleIdleTimer();
  }
}

async function maybeCommentOnAudio(track) {
  if (suppressAudioComment) {
    suppressAudioComment = false;
    return;
  }
  if (!track || idleSettings().audio_comment_enabled === false) return;
  if (audioCommentInFlight || state.pending || state.currentPage !== 'chat' || document.hidden || dialogueModalOpen()) return;
  const key = `${track.type}:${track.url || track.name}`;
  if (lastAudioComment === key) return;
  lastAudioComment = key;
  audioCommentInFlight = true;
  // Music comments must not lock the composer: the user may want to ask for
  // the next track while the character is still reacting to this one.
  try {
    const body = proactiveContext('audio');
    body.track = { title: track.name, type: track.type };
    body.playlist = (audioState.tracks || []).map((item) => item.name);
    const data = await api('/api/proactive', { method: 'POST', body });
    applyAssistantReply(data);
    state.sessionId = data.session_id || state.sessionId;
    if (state.settings.behavior?.save_history) refreshSessionsSoon();
  } catch (_) {
  } finally {
    audioCommentInFlight = false;
    scheduleIdleTimer();
  }
}

function videoWidgetPlaying() {
  const video = $('#videoElement');
  return Boolean(video && !video.hidden && !video.paused && !video.ended && Number.isFinite(video.duration));
}

function initVideoCommentMonitor() {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (videoWatch.timer) clearTimeout(videoWatch.timer);
      videoWatch.timer = null;
    } else if (videoWatch.source) {
      scheduleVideoComment(12000);
    }
  });
}

function startVideoWatch(source, title = '') {
  const behavior = idleSettings();
  if (behavior.video_comment_enabled === false || !state.character) return;
  const seconds = Math.max(30, Number(behavior.video_comment_seconds) || 75);
  const now = Date.now();
  if (source === 'external') videoWatch.externalUntil = now + 25 * 60 * 1000;
  if (title) videoWatch.title = title;
  if (videoWatch.source === source && videoWatch.timer) return;
  videoWatch.source = source;
  scheduleVideoComment(Math.min(20000, Math.max(12000, seconds * 1000 * 0.35)));
}

function stopVideoWatch(source = '') {
  if (source && videoWatch.source && videoWatch.source !== source) return;
  if (videoWatch.timer) clearTimeout(videoWatch.timer);
  videoWatch.timer = null;
  if (!source || videoWatch.source === source) videoWatch.source = '';
}

function scheduleVideoComment(delay) {
  if (videoWatch.timer) clearTimeout(videoWatch.timer);
  videoWatch.timer = null;
  if (!state.character || !videoWatch.source) return;
  if (idleSettings().video_comment_enabled === false) return;
  videoWatch.timer = setTimeout(triggerVideoComment, delay);
}

async function triggerVideoComment() {
  videoWatch.timer = null;
  if (!state.character || !videoWatch.source) return;
  const widgetPlaying = videoWidgetPlaying();
  const externalActive = videoWatch.source === 'external' && Date.now() < videoWatch.externalUntil;
  if (!widgetPlaying && !externalActive) {
    stopVideoWatch();
    return;
  }
  if (videoWatch.inFlight || state.pending || state.currentPage !== 'chat' || document.hidden || dialogueModalOpen()
      || $('#composerInput')?.value.trim() || Date.now() - videoWatch.lastUserAt < 20000) {
    scheduleVideoComment(10000);
    return;
  }
  const behavior = idleSettings();
  const seconds = Math.max(30, Number(behavior.video_comment_seconds) || 75);
  videoWatch.inFlight = true;
  try {
    const body = proactiveContext('video');
    const video = $('#videoElement');
    if (widgetPlaying && video) {
      body.video = {
        title: $('#videoTitle')?.textContent || '正在播放的视频',
        currentTime: Number(video.currentTime) || 0,
        duration: Number(video.duration) || 0,
        source: 'widget',
        playing: true,
      };
    } else {
      body.video = { title: videoWatch.title || '正在观看的视频', source: 'external', playing: true };
    }
    const data = await api('/api/proactive', { method: 'POST', body });
    applyAssistantReply(data);
    state.sessionId = data.session_id || state.sessionId;
    videoWatch.lastCommentAt = Date.now();
    if (state.settings.behavior?.save_history) refreshSessionsSoon();
  } catch (_) {
    // Video comments are optional; don't interrupt the user with an error toast.
  } finally {
    videoWatch.inFlight = false;
    if (videoWatch.source) scheduleVideoComment(seconds * 1000);
  }
}

function maybeStartExternalVideoWatch(results) {
  if (videoWidgetPlaying()) return;
  const text = JSON.stringify(results || []);
  if (/bilibili\.com\/video\/|video\/BV[0-9A-Za-z]+|_哔哩哔哩_bilibili/.test(text)) {
    startVideoWatch('external');
  }
}

function maybeHandleVideoUserText(text) {
  const message = String(text || '');
  videoWatch.lastUserAt = Date.now();
  if (/(不看了|关掉视频|关闭视频|暂停视频|退出视频|视频关了|别点评视频)/.test(message)) {
    stopVideoWatch();
    return;
  }
  if (/(看视频|开视频|开了视频|视频开了|视频开始|正在看.{0,8}视频|点开.{0,8}视频)/.test(message)) {
    startVideoWatch(videoWidgetPlaying() ? 'widget' : 'external');
  }
}

function getAudioContext() {
  const track = audioState.tracks[audioState.index];
  if (!track) return null;
  return {
    track: { title: track.name, type: track.type },
    playlist: audioState.tracks.map((item) => item.name),
  };
}

async function refreshCharacterAfterScene() {
  if (!state.character) return;
  try {
    const data = await api(`/api/characters/${encodeURIComponent(state.character.id)}`);
    const oldAuto = state.autoScene;
    state.character = data.character;
    if (oldAuto) {
      const archived = state.character.backgrounds.find((bg) => bg.name === oldAuto.name || bg.id === oldAuto.id);
      if (archived) {
        if (state.scene === oldAuto.id) {
          state.scene = archived.id;
          applyScene(archived.id, false);
        }
        state.autoScene = null;
      }
    }
    renderSceneSelect();
    renderBackgroundEditor();
    renderCharacterEditor();
  } catch (_) {}
}

function updatePendingUi(pending) {
  const waitingTarget = Boolean(window.PojiAdvanced?.isWaitingForTarget?.());
  $('#sendButton').disabled = pending || waitingTarget;
  $('#composerInput').disabled = pending || waitingTarget;
  $('#attachButton').disabled = pending || waitingTarget;
  $$('.touch-pill').forEach((b) => { b.disabled = pending || waitingTarget; });
  try { window.PojiAdvanced?.updateComposerState?.(); } catch (error) { console.warn('advanced composer state failed', error); }
}

function toggleSearch() {
  state.search = !state.search;
  $('#searchButton').classList.toggle('is-active', state.search);
  toast(state.search ? '本轮会先检索实时资料' : '联网搜索已关闭');
}

function toggleInnerOs() {
  state.showInnerOs = !state.showInnerOs;
  $('#innerOsButton').classList.toggle('is-active', state.showInnerOs);
  const last = [...state.messages].reverse().find((m) => m.role === 'assistant');
  $('#innerOsBox').hidden = !(state.showInnerOs && last?.inner_os);
}

function handleImageSelect(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  if (file.size > 12 * 1024 * 1024) {
    toast('图片不能超过 12MB', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    state.image = reader.result;
    state.imageName = file.name;
    $('#attachmentPreview').src = reader.result;
    $('#attachmentName').textContent = file.name;
    $('#attachment').hidden = false;
    toast('图片已附加，发送时会交给角色识别');
  };
  reader.readAsDataURL(file);
  event.target.value = '';
}

function clearImage() {
  state.image = null;
  state.imageName = '';
  $('#attachment').hidden = true;
  $('#attachmentPreview').removeAttribute('src');
}

/* -------------------------------------------------------------------------
   Background / image / map
   ------------------------------------------------------------------------- */
function applyBackground(sceneId, showToast = false) {
  applyScene(sceneId, showToast);
}

async function clearManualLocation() {
  if (!state.settings?.map?.manual_location) return;
  state.settings.map.manual_location = null;
  state.locationIsManual = false;
  try {
    const data = await api('/api/map-location', { method: 'POST', body: { clear: true } });
    if (data.settings) state.settings = data.settings;
  } catch (_) {}
}

async function locateUser(showToast = true) {
  const fallback = {
    lat: Number(state.settings?.map?.default_lat ?? 30.5833),
    lon: Number(state.settings?.map?.default_lon ?? 114.2667),
    city: state.settings?.map?.default_city || '武汉',
  };
  // Explicitly locating means: leave manual override and use current position.
  await clearManualLocation();
  state.locationIsManual = false;
  if (!navigator.geolocation) {
    if (showToast) toast('浏览器不支持定位，使用默认位置');
    state.locationIsCurrent = false;
    return loadPlace(fallback.lat, fallback.lon, fallback.city);
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        state.locationIsCurrent = true;
        await loadPlace(pos.coords.latitude, pos.coords.longitude, '当前位置');
        resolve(true);
      },
      async () => {
        if (showToast) toast('定位未授权，使用默认位置');
        state.locationIsCurrent = false;
        await loadPlace(fallback.lat, fallback.lon, fallback.city);
        resolve(false);
      },
      { enableHighAccuracy: false, timeout: 9000, maximumAge: 300000 }
    );
  });
}

async function initLocation() {
  // A manually chosen location takes precedence; otherwise, if the browser
  // already granted geolocation, always start from the real current position
  // instead of the configured default city.
  const manual = state.settings?.map?.manual_location;
  if (manual && Number.isFinite(Number(manual.lat)) && Number.isFinite(Number(manual.lon))) {
    state.locationIsCurrent = false;
    state.locationIsManual = true;
    await loadPlace(Number(manual.lat), Number(manual.lon), manual.label || '手动位置', false, true).catch(() => {});
    return;
  }
  if (state.settings?.map?.auto_locate === false) {
    await loadDefaultWeather().catch(() => {});
    return;
  }
  try {
    if (navigator.permissions?.query) {
      const permission = await navigator.permissions.query({ name: 'geolocation' });
      if (permission.state === 'denied') {
        state.locationIsCurrent = false;
        await loadDefaultWeather().catch(() => {});
        return;
      }
    }
  } catch (_) {}
  await locateUser(false).catch(() => loadDefaultWeather().catch(() => {}));
}

async function refreshLocationPermissionState() {
  const el = $('#locationPermissionState');
  if (!el) return;
  if (!navigator.geolocation) {
    el.textContent = '浏览器定位权限：当前浏览器不支持定位。';
    return;
  }
  try {
    if (navigator.permissions?.query) {
      const permission = await navigator.permissions.query({ name: 'geolocation' });
      const labels = { granted: '已授权（启动时优先当前位置）', prompt: '未决定（启动时会询问）', denied: '已拒绝（将使用默认城市）' };
      el.textContent = `浏览器定位权限：${labels[permission.state] || permission.state}。开启“启动时自动定位”后，已授权时默认使用当前位置；未授权时会先使用默认城市，点击“定位当前位置”授权后即可切换。`;
      return;
    }
  } catch (_) {}
  el.textContent = '浏览器定位权限：无法读取权限状态；点击“定位当前位置”时由浏览器询问。';
}

async function loadPlace(lat, lon, label = '当前位置', forceWeather = false, preserveLabel = false) {
  state.location = { lat, lon, label };
  try {
    const refresh = forceWeather ? '&refresh=1' : '';
    const [weather, location] = await Promise.all([
      api(`/api/weather?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}${refresh}`).catch(() => null),
      api(`/api/location?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`).catch(() => null),
    ]);
    if (location?.location) {
      state.location = {
        ...state.location,
        ...location.location,
        lat, lon,
        label: preserveLabel ? (label || state.location.label) : (location.location.recommend || location.location.city || label),
      };
    }
    state.weather = weather?.weather || null;
    renderLocation();
    renderWeather();
    renderTileMaps();
    loadNearbyPlaces(lat, lon).catch(() => {});
  } catch (error) {
    toast(error.message, 'error');
    renderLocation();
    renderWeather();
  }
}

async function refreshEnvironment(showToast = true) {
  if (!state.location) {
    locateUser(showToast);
    return;
  }
  await loadPlace(state.location.lat, state.location.lon, state.location.label || '当前位置', true, state.locationIsManual);
  if (showToast) toast('地图、位置和天气已刷新');
}

function openLocationModal() {
  const loc = state.location || {};
  $('#locationSearchInput').value = '';
  $('#locationSearchResults').innerHTML = '';
  state.locationSearchResults = [];
  $('#locationLabelInput').value = loc.label || '';
  $('#locationLatInput').value = Number(loc.lat ?? state.settings?.map?.default_lat ?? 30.5833).toFixed(6);
  $('#locationLonInput').value = Number(loc.lon ?? state.settings?.map?.default_lon ?? 114.2667).toFixed(6);
  showModal('location');
  setTimeout(() => $('#locationSearchInput')?.focus(), 80);
}

async function searchLocation() {
  const q = $('#locationSearchInput').value.trim();
  const box = $('#locationSearchResults');
  if (!q) { toast('请输入要搜索的地点', 'error'); return; }
  box.innerHTML = '<div class="location-result-empty">正在搜索地点…</div>';
  state.locationSearchResults = [];
  try {
    const data = await api(`/api/location-search?q=${encodeURIComponent(q)}`);
    state.locationSearchResults = data.results || [];
    if (!state.locationSearchResults.length) {
      box.innerHTML = '<div class="location-result-empty">没有找到匹配地点，可以直接填写经纬度。</div>';
      return;
    }
    box.innerHTML = state.locationSearchResults.map((item, index) => `<button type="button" class="location-result" data-location-index="${index}"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.address || '')}</span><small>${Number(item.lat).toFixed(5)}, ${Number(item.lon).toFixed(5)}</small></button>`).join('');
  } catch (error) {
    box.innerHTML = `<div class="location-result-empty">${escapeHtml(error.message || '搜索失败')}</div>`;
  }
}

async function saveManualLocation() {
  const lat = Number($('#locationLatInput').value);
  const lon = Number($('#locationLonInput').value);
  const label = $('#locationLabelInput').value.trim() || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    toast('请输入有效的纬度和经度（纬度 -90~90，经度 -180~180）', 'error');
    return;
  }
  try {
    const data = await api('/api/map-location', { method: 'POST', body: { lat, lon, label } });
    if (data.settings) state.settings = data.settings;
    state.locationIsCurrent = false;
    state.locationIsManual = true;
    await loadPlace(lat, lon, label, false, true);
    closeModal('location');
    toast(`位置已改为：${label}`);
  } catch (error) {
    toast(`修改位置失败：${error.message}`, 'error');
  }
}

async function resetLocationToCurrent() {
  closeModal('location');
  await locateUser(true);
}

async function loadNearbyPlaces(lat, lon, force = false) {
  const category = state.nearbyGroup || 'all';
  try {
    const city = state.location?.city || '';
    const label = state.location?.label || '';
    const data = await api(`/api/places?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&category=${encodeURIComponent(category)}&limit=24&radius_m=3000&city=${encodeURIComponent(city)}&location_label=${encodeURIComponent(label)}`);
    state.nearbyPlaces = data.places || [];
    state.nearbySource = data.source || '腾讯地图 LBS';
    renderNearbyPlaces();
    renderTileMaps();
  } catch (_) {
    state.nearbyPlaces = [];
    renderNearbyPlaces();
    if (force) toast('附近地标获取失败，请稍后重试', 'error');
  }
}

function renderNearbyPlaces() {
  const list = $('#poiList');
  if (!list) return;
  const places = state.nearbyPlaces || [];
  const summary = $('#nearbySummary');
  const sourceEl = $('#nearbySource');
  if (sourceEl) sourceEl.textContent = state.nearbySource || '腾讯地图 LBS';
  if (summary) summary.textContent = places.length ? `${places.length} 个地点 · 直线距离 ≤ 3km` : '暂无数据';
  const overview = $('#placeOverview');
  if (overview) {
    if (!places.length) {
      overview.innerHTML = '<span class="place-overview__empty">定位后显示周边概览</span>';
    } else {
      const groups = {};
      places.forEach((place) => { groups[place.group] = (groups[place.group] || 0) + 1; });
      const chips = Object.entries(groups).map(([group, count]) => `<span class="place-overview__chip group-${escapeHtml(group)}"><i class="poi-marker-dot is-${escapeHtml(group)}"></i>${escapeHtml((NEARBY_GROUP_LABELS[group] || group))} ${count}</span>`).join('');
      const nearest = places[0];
      overview.innerHTML = `<div class="place-overview__title">周边概览 <small>3km 内 · 直线距离</small></div><div class="place-overview__counts">${chips}</div><div class="place-overview__nearest">最近：<strong>${escapeHtml(nearest.name)}</strong> · 约 ${escapeHtml(nearest.distance_text)}</div>`;
    }
  }
  if (!places.length) {
    list.innerHTML = '<div class="poi-empty">附近地标数据暂时不可用；稍后点“刷新”，或直接在对话里让角色重新查询。</div>';
    return;
  }
  list.innerHTML = places.map((place, index) => {
    const openKnown = place.open_now === true || place.open_now === false;
    const openClass = place.open_now === true ? 'is-open' : place.open_now === false ? 'is-closed' : 'is-open';
    const primaryStatus = openKnown ? (place.open_status || '状态未提供') : (place.status || '地图收录');
    const secondaryStatus = openKnown ? (place.status || '地图收录') : (place.open_status || '实时状态未提供');
    return `
      <button type="button" class="poi-card group-${escapeHtml(place.group || 'services')}" data-poi-index="${index}">
        <span class="poi-card__top">
          <span class="poi-group-tag group-${escapeHtml(place.group || 'services')}">${escapeHtml(place.group_label || '地点')}</span>
          <span class="poi-status ${openClass}">${escapeHtml(primaryStatus)}</span>
        </span>
        <strong class="poi-name">${escapeHtml(place.name || '未命名地点')}</strong>
        <span class="poi-meta"><span class="poi-category">${escapeHtml(place.category_label || place.category || '地点')}</span><span class="poi-distance">约 ${escapeHtml(place.distance_text || `${place.distance_m || 0} 米`)}</span></span>
        <span class="poi-address">${escapeHtml(place.address || '地址未提供')}</span>
        <span class="poi-card__foot"><span class="poi-realtime-status">${escapeHtml(secondaryStatus)}</span><span class="poi-source">${escapeHtml(place.source || '腾讯地图 LBS')}</span></span>
        ${place.opening_hours ? `<span class="poi-hours">营业/开放时间：${escapeHtml(place.opening_hours)}</span>` : ''}
      </button>`;
  }).join('');
}

function selectNearbyPlace(index) {
  const card = document.querySelector(`#poiList [data-poi-index="${index}"]`);
  $$('#poiList .poi-card').forEach((item) => item.classList.toggle('is-selected', item === card));
  $$('.tile-map__poi').forEach((marker) => marker.classList.toggle('is-selected', marker.dataset.poiIndex === String(index)));
  if (card) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function loadDefaultWeather() {
  const lat = Number(state.settings?.map?.default_lat ?? 30.5833);
  const lon = Number(state.settings?.map?.default_lon ?? 114.2667);
  state.locationIsCurrent = false;
  state.locationIsManual = false;
  await loadPlace(lat, lon, state.settings?.map?.default_city || '默认位置').catch(() => {});
}

function locationCoords(loc = state.location) {
  return loc?.lat && loc?.lon ? `${Number(loc.lat).toFixed(4)}, ${Number(loc.lon).toFixed(4)}` : '30.5833, 114.2667';
}

function renderLocation() {
  const loc = state.location || {};
  const address = state.locationIsManual
    ? (loc.label || loc.address || loc.recommend || '手动位置')
    : (loc.address || loc.recommend || loc.label || '当前位置');
  const coords = locationCoords(loc);
  const detail = [loc.city, loc.district].filter(Boolean).join(' · ') || '浏览器定位';
  $('#mapAddress').textContent = address;
  $('#mapPoi').textContent = `${detail} · ${coords}`;
  $('#mapPageAddress').textContent = address;
  $('#mapPageRecommend').textContent = `${detail} · ${coords}`;
  $('#mapCoords').textContent = coords;
  const source = $('#mapSourceBadge');
  if (source) source.textContent = '高德底图';
  const hint = $('#placeDetailHint');
  if (hint) {
    hint.textContent = state.locationIsManual
      ? '当前为手动修改的位置；点“修改位置”可再次调整，点“定位当前位置”可恢复浏览器定位。'
      : state.locationIsCurrent
        ? '当前使用浏览器定位到的位置；附近地标按直线距离列出。'
        : '当前使用默认城市坐标；点击“定位当前位置”授权后会切换到真实当前位置。';
  }
}

/* -------------------------------------------------------------------------
   OpenStreetMap tile map (no API key, no reverse geocode / POI dependency)
   ------------------------------------------------------------------------- */
const TILE_SIZE = 256;

function wgs84ToGcj02(lat, lon) {
  // AMap tiles use GCJ-02; geolocation returns WGS-84. This small conversion
  // keeps the map centred on the actual browser position.
  const latNum = Number(lat);
  const lonNum = Number(lon);
  if (lonNum < 72.004 || lonNum > 137.8347 || latNum < 0.8293 || latNum > 55.8271) {
    return [latNum, lonNum];
  }
  const a = 6378245.0;
  const ee = 0.00669342162296594323;
  const pi = Math.PI;
  const transformLat = (x, y) => {
    let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += (20.0 * Math.sin(6.0 * x * pi) + 20.0 * Math.sin(2.0 * x * pi)) * 2.0 / 3.0;
    ret += (20.0 * Math.sin(y * pi) + 40.0 * Math.sin(y / 3.0 * pi)) * 2.0 / 3.0;
    ret += (160.0 * Math.sin(y / 12.0 * pi) + 320 * Math.sin(y * pi / 30.0)) * 2.0 / 3.0;
    return ret;
  };
  const transformLon = (x, y) => {
    let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += (20.0 * Math.sin(6.0 * x * pi) + 20.0 * Math.sin(2.0 * x * pi)) * 2.0 / 3.0;
    ret += (20.0 * Math.sin(x * pi) + 40.0 * Math.sin(x / 3.0 * pi)) * 2.0 / 3.0;
    ret += (150.0 * Math.sin(x / 12.0 * pi) + 300.0 * Math.sin(x / 30.0 * pi)) * 2.0 / 3.0;
    return ret;
  };
  let dLat = transformLat(lonNum - 105.0, latNum - 35.0);
  let dLon = transformLon(lonNum - 105.0, latNum - 35.0);
  const radLat = latNum / 180.0 * pi;
  let magic = Math.sin(radLat);
  magic = 1 - ee * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / ((a * (1 - ee)) / (magic * sqrtMagic) * pi);
  dLon = (dLon * 180.0) / (a / sqrtMagic * Math.cos(radLat) * pi);
  return [latNum + dLat, lonNum + dLon];
}

function tilePixel(lat, lon, zoom) {
  const scale = 2 ** zoom;
  const x = ((Number(lon) + 180) / 360) * scale * TILE_SIZE;
  const latRad = (Number(lat) * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * scale * TILE_SIZE;
  return { x, y, scale };
}

function amapTileUrl(z, x, y, hostOffset = 0) {
  const host = ['webrd01', 'webrd02', 'webrd03', 'webrd04'][(Math.abs(x + y) + hostOffset) % 4];
  return `https://${host}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=${x}&y=${y}&z=${z}`;
}

function osmTileUrl(z, x, y) {
  return `https://tile.openstreetmap.de/${z}/${x}/${y}.png`;
}

function buildTileMap(container, lat, lon, zoom = 14) {
  if (!container) return false;
  const width = container.clientWidth;
  const height = container.clientHeight;
  if (!width || !height) return false;
  const [mapLat, mapLon] = wgs84ToGcj02(lat, lon);
  const center = tilePixel(mapLat, mapLon, zoom);
  container.innerHTML = '';
  const layer = document.createElement('div');
  layer.className = 'tile-layer';
  const startX = Math.floor((center.x - width / 2) / TILE_SIZE);
  const endX = Math.floor((center.x + width / 2) / TILE_SIZE);
  const startY = Math.floor((center.y - height / 2) / TILE_SIZE);
  const endY = Math.floor((center.y + height / 2) / TILE_SIZE);
  for (let tx = startX; tx <= endX; tx += 1) {
    for (let ty = startY; ty <= endY; ty += 1) {
      if (ty < 0 || ty >= center.scale) continue;
      const wrappedX = ((tx % center.scale) + center.scale) % center.scale;
      const img = document.createElement('img');
      img.className = 'tile-map__tile';
      img.alt = '';
      img.loading = 'eager';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer-when-downgrade';
      img.src = amapTileUrl(zoom, wrappedX, ty);
      img.dataset.retry = '0';
      img.style.left = `${Math.round(tx * TILE_SIZE - center.x + width / 2)}px`;
      img.style.top = `${Math.round(ty * TILE_SIZE - center.y + height / 2)}px`;
      img.addEventListener('error', () => {
        // Retry other AMap hosts; never mix a WGS-84 OSM tile into GCJ-02
        // AMap tiles, which makes the map look torn and misaligned.
        const retry = Number(img.dataset.retry || '0');
        if (retry < 3) {
          img.dataset.retry = String(retry + 1);
          img.src = amapTileUrl(zoom, wrappedX, ty, retry + 1);
        } else {
          img.remove();
        }
      });
      layer.appendChild(img);
    }
  }
  container.appendChild(layer);
  const marker = document.createElement('span');
  marker.className = 'tile-map__marker';
  container.appendChild(marker);
  const nearby = Array.isArray(state.nearbyPlaces) ? state.nearbyPlaces.slice(0, 24) : [];
  nearby.forEach((place, index) => {
    if (!Number.isFinite(Number(place.lat)) || !Number.isFinite(Number(place.lon))) return;
    const [poiLat, poiLon] = wgs84ToGcj02(place.lat, place.lon);
    const pixel = tilePixel(poiLat, poiLon, zoom);
    const left = width / 2 + (pixel.x - center.x);
    const top = height / 2 + (pixel.y - center.y);
    if (left < -20 || left > width + 20 || top < -20 || top > height + 20) return;
    const poi = document.createElement('button');
    poi.type = 'button';
    poi.className = `tile-map__poi group-${place.group || 'services'}`;
    poi.style.left = `${Math.round(left)}px`;
    poi.style.top = `${Math.round(top)}px`;
    poi.dataset.poiIndex = String(index);
    poi.title = `${place.name} · ${place.status || '地图收录'} · ${place.open_status || '实时状态未提供'} · 约 ${place.distance_text || `${place.distance_m || 0} 米`}`;
    poi.setAttribute('aria-label', poi.title);
    if (container.id === 'tileMapPage') {
      poi.addEventListener('click', (event) => {
        event.stopPropagation();
        selectNearbyPlace(index);
      });
    }
    container.appendChild(poi);
  });
  const attribution = document.createElement('span');
  attribution.className = 'tile-map__attribution';
  attribution.innerHTML = '© <a href="https://www.amap.com/" target="_blank" rel="noreferrer">高德地图</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OSM</a>';
  container.appendChild(attribution);
  const zoomWrap = document.createElement('span');
  zoomWrap.className = 'tile-map__zoom';
  const plus = document.createElement('button');
  plus.type = 'button';
  plus.textContent = '+';
  plus.title = '放大地图';
  plus.addEventListener('click', (event) => { event.stopPropagation(); buildTileMap(container, lat, lon, Math.min(18, zoom + 1)); });
  const minus = document.createElement('button');
  minus.type = 'button';
  minus.textContent = '−';
  minus.title = '缩小地图';
  minus.addEventListener('click', (event) => { event.stopPropagation(); buildTileMap(container, lat, lon, Math.max(3, zoom - 1)); });
  zoomWrap.appendChild(plus);
  zoomWrap.appendChild(minus);
  container.appendChild(zoomWrap);
  return true;
}

function initMapResizeObserver() {
  let timer = null;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (state.settings) renderTileMaps();
    }, 180);
  };
  window.addEventListener('resize', schedule);
  if (window.ResizeObserver) {
    const page = $('#tileMapPage');
    if (page) new ResizeObserver(schedule).observe(page);
  }
}

function renderTileMaps() {
  const defaultLat = Number(state.settings?.map?.default_lat ?? 30.5833);
  const defaultLon = Number(state.settings?.map?.default_lon ?? 114.2667);
  const lat = Number(state.location?.lat ?? defaultLat);
  const lon = Number(state.location?.lon ?? defaultLon);
  buildTileMap($('#tileMapThumb'), lat, lon, 14);
  const pageBuilt = buildTileMap($('#tileMapPage'), lat, lon, 14);
  const empty = $('#mapPageEmpty');
  if (empty && pageBuilt) empty.hidden = true;
}

function renderWeather() {
  const w = state.weather;
  if (!w) {
    $('#weatherText').textContent = '天气待获取';
    $('#weatherTemp').textContent = '--°';
    $('#weatherDesc').textContent = '待获取';
    return;
  }
  const kind = w.kind || 'cloud';
  const iconName = kind === 'rain' ? 'rain' : kind === 'snow' ? 'cloud' : kind === 'wind' ? 'wind' : kind === 'sun' ? 'sun' : 'cloud';
  $('#weatherLine').innerHTML = `${icon(iconName)}<span>${escapeHtml(w.temp ?? '--')}° ${escapeHtml(w.text || '')} · ${escapeHtml(w.wind || '')}</span>`;
  $('#weatherTemp').textContent = `${w.temp ?? '--'}°`;
  $('#weatherDesc').textContent = w.text || '天气变化中';
  $('#weatherHumidity').textContent = w.humidity ? `${w.humidity}%` : '--';
  $('#weatherWind').textContent = w.wind || '--';
  $('#weatherUpdated').textContent = w.updated ? String(w.updated).replace('T', ' ').slice(0, 16) : '--';
  $('#weatherSourceBadge').textContent = w.source === 'qweather' ? '和风天气' : 'Open-Meteo';
  const iconWrap = $('#weatherIcon');
  if (iconWrap) iconWrap.innerHTML = icon(iconName);
}

function loadMapImage(lat, lon) {
  const url = `/api/map-image?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&t=${Date.now()}`;
  const mapImg = $('#mapImage');
  const pageImg = $('#mapPageImage');
  const frame = $('#mapFrame');
  const pageFrame = $('#mapPageFrame');
  const empty = $('#mapPageEmpty');
  const d = 0.012;
  const osm = `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(`${lon - d},${lat - d * .7},${lon + d},${lat + d * .7}`)}&layer=mapnik&marker=${lat},${lon}`;
  [frame, pageFrame].forEach((f) => { if (f) { f.hidden = true; f.removeAttribute('src'); } });
  mapImg.hidden = true;
  pageImg.hidden = true;
  if (empty) empty.hidden = false;
  mapImg.onload = () => { mapImg.hidden = false; if (frame) frame.hidden = true; };
  mapImg.onerror = () => {
    mapImg.hidden = true;
    if (frame) { frame.src = osm; frame.hidden = false; }
  };
  pageImg.onload = () => {
    pageImg.hidden = false;
    if (pageFrame) pageFrame.hidden = true;
    if (empty) empty.hidden = true;
  };
  pageImg.onerror = () => {
    pageImg.hidden = true;
    if (pageFrame) { pageFrame.src = osm; pageFrame.hidden = false; }
    if (empty) empty.hidden = true;
  };
  mapImg.src = url;
  pageImg.src = url;
}

async function refreshStory() {
  if (!state.character) return;
  try {
    const data = await api(`/api/story?character_id=${encodeURIComponent(state.character.id)}`);
    const text = data.story || '';
    const preview = text.replace(/^#.*$/gm, '').trim().split('\n').filter(Boolean).slice(-8).join('\n') || '还没有写下故事。';
    $('#storyPreview').textContent = preview.slice(-220);
    $('#storyText').textContent = text || '还没有故事。';
  } catch (_) {}
}

async function clearConversation(all = false) {
  if (!state.character) return;
  const label = all ? '清空这个角色的全部对话历史与故事线？' : '清空当前对话和故事线，重新开始？';
  if (!confirm(label)) return;
  try {
    await api('/api/history/clear', { method: 'POST', body: {
      character_id: state.character.id,
      session_id: all ? '' : state.sessionId,
      all,
      clear_story: true,
    } });
    state.messages = [{
      role: 'assistant',
      content: state.character.opening || '……',
      expression: 'normal',
      emotion: state.character.emotion_default || '平静',
      scene: state.scene,
      inner_os: '',
      timestamp: new Date().toISOString(),
      opening: true,
    }];
    state.sessionId = null;
    state.expression = 'normal';
    state.emotion = state.character.emotion_default || '平静';
    state.innerOs = '';
    renderAll();
    renderDialogue();
    await loadMemory();
    refreshStory();
    toast(all ? '全部历史已清空，剧情可以重新开始' : '当前对话已清空，剧情可以重新开始');
  } catch (error) {
    toast(error.message, 'error');
  }
}

function copyStory() {
  const text = $('#storyText').textContent || '';
  navigator.clipboard?.writeText(text).then(() => toast('故事线已复制')).catch(() => toast('复制失败', 'error'));
}

/* -------------------------------------------------------------------------
   Backlog, sessions, memory
   ------------------------------------------------------------------------- */
function renderBacklog() {
  const list = $('#backlogList');
  list.innerHTML = state.messages.filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => `
    <div class="backlog-turn ${m.role === 'user' ? 'backlog-turn--user' : ''}">
      <strong>${m.role === 'user' ? '你' : escapeHtml(state.character?.name || '角色')}</strong>
      <p>${escapeHtml(m.content || '')}</p>
      <small>${escapeHtml(formatLogTime(m.timestamp))}</small>
    </div>
  `).join('') || '<p class="hint">还没有对话。</p>';
}

async function loadMemory() {
  try {
    const [data, story] = await Promise.all([
      api('/api/sessions'),
      api(`/api/story?character_id=${encodeURIComponent(state.character?.id || '')}`),
    ]);
    state.sessions = data.sessions || [];
    $('#sessionCount').textContent = state.sessions.length;
    $('#sessionList').innerHTML = state.sessions.map((s) => `
      <button class="session-item ${s.id === state.sessionId ? 'is-active' : ''}" type="button" data-session="${escapeHtml(s.id)}">
        <strong>${escapeHtml(s.title || '未命名对话')}</strong>
        <small>${escapeHtml(s.count)} 条 · ${escapeHtml(formatLogTime(s.updated_at))}</small>
      </button>
    `).join('') || '<p class="hint">还没有保存的会话。</p>';
    $$('[data-session]').forEach((button) => button.addEventListener('click', () => openSession(button.dataset.session)));
    $('#storyText').textContent = story.story || '还没有故事。';
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function openSession(id) {
  try {
    if (window.PojiAdvanced?.isDualEnabled?.()) window.PojiAdvanced.exitDual?.({ silent: true });
    const data = await api(`/api/session/${encodeURIComponent(id)}`);
    if (!data.session) return;
    const charId = data.session.character_id;
    if (charId !== state.character?.id) {
      await loadCharacter(charId, { resume: false });
    }
    state.messages = data.session.messages || [];
    state.sessionId = data.session.id;
    const last = [...state.messages].reverse().find((m) => m.role === 'assistant');
    if (last) {
      state.expression = last.expression || 'normal';
      state.emotion = last.emotion || '平静';
      state.scene = last.scene || state.scene;
    }
    renderAll();
    renderDialogue();
    switchPage('chat');
    toast('已载入会话');
  } catch (error) {
    toast(error.message, 'error');
  }
}

function refreshSessionsSoon() {
  clearTimeout(refreshSessionsSoon._timer);
  refreshSessionsSoon._timer = setTimeout(() => {
    if (state.currentPage === 'memory') loadMemory();
    refreshStory();
  }, 700);
}

/* -------------------------------------------------------------------------
   Page and character editor
   ------------------------------------------------------------------------- */
function showChatTodoError(message) {
  $('#chatTodoStatus').textContent = message;
  $('#chatTodoActions').hidden = false;
}

async function connectChatTodo() {
  if (chatTodoConnecting) return;
  chatTodoConnecting = true;
  const frame = $('#chatTodoFrame');
  $('#chatTodoStatus').textContent = '正在启动或连接聊天待办…';
  $('#chatTodoActions').hidden = true;
  clearTimeout(chatTodoTimer);
  try {
    for (let attempt = 0; attempt < 20; attempt++) {
      const response = await fetch('/api/chat-todo/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Poji-Chat-Todo': '1' },
        body: JSON.stringify({ retry: attempt === 0 }),
        signal: AbortSignal.timeout(3000),
      });
      if (response.status === 404) throw new Error('Poji 服务仍是旧版。请重启 Poji 后再打开聊天待办。');
      const info = await response.json();
      if (!response.ok) throw new Error(info.error || '无法连接 Poji 的待办接口。');
      if (info.state === 'ready') {
        if (info.url !== `${CHAT_TODO_ORIGIN}/poji`) throw new Error('无法确认待办后台地址。');
        frame.src = info.url;
        chatTodoTimer = setTimeout(() => showChatTodoError('待办后台已运行，但页面没有完成加载。请重试。'), 6000);
        return;
      }
      if (info.state !== 'starting') throw new Error(info.message || '待办后台暂不可用。');
      await new Promise((resolve) => setTimeout(resolve, 650));
    }
    showChatTodoError('待办后台仍在启动。稍等片刻，再点重新连接。');
  } catch (error) {
    showChatTodoError(error.name === 'TimeoutError' ? '连接 Poji 超时，请重试。' : (error.message || '连接待办失败，请重试。'));
  } finally {
    chatTodoConnecting = false;
  }
}

function switchPage(page) {
  if (!PAGE_NAMES[page]) return;
  state.currentPage = page;
  $$('.rail-item[data-page]').forEach((button) => {
    const active = button.dataset.page === page;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  $$('.page').forEach((p) => p.classList.toggle('is-active', p.dataset.pagePanel === page));
  $('.main-area').classList.toggle('show-chat-todo', page === 'chat-todo');
  $('#pageLabel').textContent = PAGE_NAMES[page];
  if (page === 'chat-todo' && !$('#chatTodoFrame').hasAttribute('src')) connectChatTodo();
  if (page === 'memory') loadMemory();
  if (page === 'map') {
    if (!state.location) locateUser(false);
    else renderLocation();
    setTimeout(() => {
      renderTileMaps();
      if (state.location) loadNearbyPlaces(state.location.lat, state.location.lon).catch(() => {});
    }, 120);
  }
  if (page === 'gallery') {
    const input = $('#galleryQuery');
    if (!input.value) {
      const scene = (state.character?.backgrounds || []).find((bg) => bg.id === state.scene);
      input.value = scene?.name ? `${scene.name} 场景 背景` : 'scenery background';
    }
    if (!state.galleryImages.length) searchGallery();
  }
  if (page === 'chat') resetIdleTimer();
  else clearTimeout(idleTimer);
  try {
    if (page === 'advanced') window.PojiAdvanced?.onPageEnter?.();
    else window.PojiAdvanced?.onPageLeave?.();
  } catch (error) { console.warn('advanced page hook failed', error); }
}

function renderCharacterSelect() {
  const select = $('#characterSelect');
  select.innerHTML = state.characters.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
  if (state.character) select.value = state.character.id;
  const dual = Boolean(window.PojiAdvanced?.isDualEnabled?.());
  select.disabled = dual;
  select.title = dual ? '双角色同屏中，请在对话输入区使用“对话对象”下拉选择' : '';
}

function renderCharacterList() {
  const list = $('#characterList');
  list.innerHTML = state.characters.map((c) => `
    <button class="character-list-item ${c.id === state.character?.id ? 'is-active' : ''}" type="button" data-char="${escapeHtml(c.id)}">
      <img src="/${escapeHtml(c.avatar || '')}" alt="">
      <span><strong>${escapeHtml(c.name)}</strong><small>${escapeHtml(c.subtitle || '')}</small></span>
    </button>
  `).join('');
  $$('[data-char]', list).forEach((button) => button.addEventListener('click', () => loadCharacter(button.dataset.char)));
  $('#characterCount').textContent = state.characters.length;
}

function renderLibrary() {
  const grid = $('#libraryGrid');
  grid.innerHTML = state.characters.map((c) => `
    <button class="library-card" type="button" data-lib-char="${escapeHtml(c.id)}">
      <img src="/${escapeHtml(c.avatar || '')}" alt="">
      <div><strong>${escapeHtml(c.name)}</strong><span>${escapeHtml(c.subtitle || '')}</span><small>${escapeHtml(c.id)}</small></div>
    </button>
  `).join('');
  $$('[data-lib-char]', grid).forEach((button) => button.addEventListener('click', async () => {
    await loadCharacter(button.dataset.libChar);
    closeModal('library');
  }));
}

function activeOutfit(char = state.character) {
  if (!char) return null;
  if (!Array.isArray(char.outfits) || !char.outfits.length) {
    char.outfits = [{ id: 'default', name: '默认服装', expressions: { ...(char.expressions || {}) } }];
    char.active_outfit = 'default';
  }
  let outfit = char.outfits.find((item) => item.id === char.active_outfit);
  if (!outfit) {
    outfit = char.outfits[0];
    char.active_outfit = outfit.id;
  }
  if (!outfit.expressions || typeof outfit.expressions !== 'object') outfit.expressions = {};
  return outfit;
}

function syncOutfitFromTopLevel() {
  const outfit = activeOutfit();
  if (outfit) outfit.expressions = { ...(state.character?.expressions || {}) };
}

function renderOutfitSelect() {
  const select = $('#outfitSelect');
  const char = state.character;
  if (!select || !char) return;
  activeOutfit(char);
  const outfits = char.outfits || [];
  select.innerHTML = outfits.map((outfit) => `<option value="${escapeHtml(outfit.id)}"${outfit.id === char.active_outfit ? ' selected' : ''}>${escapeHtml(outfit.name)}</option>`).join('');
}

function renderOutfitEditor() {
  const grid = $('#outfitGrid');
  const char = state.character;
  if (!grid || !char) return;
  activeOutfit(char);
  const outfits = char.outfits || [];
  grid.innerHTML = outfits.map((outfit) => {
    const expressions = outfit.expressions || {};
    const preview = expressions.normal || expressions[Object.keys(expressions)[0]];
    return `<div class="outfit-card${outfit.id === char.active_outfit ? ' is-active' : ''}" data-outfit-card="${escapeHtml(outfit.id)}">
      <div class="outfit-preview">${preview ? `<img src="/${escapeHtml(preview)}" alt="">` : '<span>无预览</span>'}</div>
      <div class="outfit-meta"><strong>${escapeHtml(outfit.name)}</strong><span>${Object.keys(expressions).length} 个表情</span></div>
      <div class="outfit-actions">
        <button type="button" class="soft-button" data-select-outfit="${escapeHtml(outfit.id)}">${outfit.id === char.active_outfit ? '当前服装' : '选择'}</button>
        <button type="button" class="icon-button icon-button--bare" data-rename-outfit="${escapeHtml(outfit.id)}" title="重命名">${icon('edit')}</button>
        <button type="button" class="icon-button icon-button--bare" data-delete-outfit="${escapeHtml(outfit.id)}" title="删除">${icon('trash')}</button>
      </div>
    </div>`;
  }).join('');
  $$('[data-select-outfit]').forEach((button) => button.addEventListener('click', () => switchOutfit(button.dataset.selectOutfit)));
  $$('[data-rename-outfit]').forEach((button) => button.addEventListener('click', () => renameOutfit(button.dataset.renameOutfit)));
  $$('[data-delete-outfit]').forEach((button) => button.addEventListener('click', () => deleteOutfit(button.dataset.deleteOutfit)));
}

async function switchOutfit(outfitId) {
  const char = state.character;
  const outfit = char?.outfits?.find((item) => item.id === outfitId);
  if (!outfit) return;
  syncOutfitFromTopLevel();
  char.active_outfit = outfitId;
  char.expressions = { ...(outfit.expressions || {}) };
  if (!char.expressions[state.expression]) {
    state.expression = char.expressions.normal ? 'normal' : (Object.keys(char.expressions)[0] || '');
    state.emotion = char.expression_labels?.[state.expression] || '平静';
  }
  renderAll();
  renderCharacterEditor();
  renderDialogue();
  try {
    await persistCharacter();
    toast(`已换上：${outfit.name}`);
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function addOutfit() {
  const char = state.character;
  if (!char) return;
  const name = prompt('新服装名称，例如：冬日外套', `服装 ${(char.outfits?.length || 0) + 1}`);
  if (!name) return;
  syncOutfitFromTopLevel();
  const outfit = {
    id: `outfit_${Date.now().toString(36)}`,
    name: name.trim().slice(0, 40),
    expressions: { ...(char.expressions || {}) },
  };
  char.outfits = [...(char.outfits || []), outfit];
  char.active_outfit = outfit.id;
  char.expressions = { ...outfit.expressions };
  renderAll();
  renderCharacterEditor();
  renderDialogue();
  try {
    await persistCharacter();
    toast('服装已添加，可以替换这套衣服的表情差分');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function renameOutfit(outfitId) {
  const outfit = state.character?.outfits?.find((item) => item.id === outfitId);
  if (!outfit) return;
  const name = prompt('修改服装名称', outfit.name);
  if (!name) return;
  outfit.name = name.trim().slice(0, 40) || outfit.name;
  renderOutfitSelect();
  renderOutfitEditor();
  try { await persistCharacter(); toast('服装名称已保存'); } catch (error) { toast(error.message, 'error'); }
}

async function deleteOutfit(outfitId) {
  const char = state.character;
  if (!char || (char.outfits || []).length <= 1) { toast('至少保留一套服装', 'error'); return; }
  if (!confirm('删除这套服装？')) return;
  char.outfits = char.outfits.filter((item) => item.id !== outfitId);
  if (char.active_outfit === outfitId) {
    char.active_outfit = char.outfits[0].id;
    char.expressions = { ...(char.outfits[0].expressions || {}) };
  }
  renderAll();
  renderCharacterEditor();
  renderDialogue();
  try { await persistCharacter(); toast('服装已删除'); } catch (error) { toast(error.message, 'error'); }
}

function renderCharacterEditor() {
  const char = state.character;
  if (!char) return;
  renderOutfitSelect();
  renderOutfitEditor();
  $('#charNameInput').value = char.name || '';
  $('#charSubtitleInput').value = char.subtitle || '';
  $('#charIdentityInput').value = char.identity || '';
  $('#charOpeningInput').value = char.opening || '';
  $('#charSoulInput').value = char.soul || '';
  $('#charInnerStyleInput').value = char.inner_os_style || '';
  renderExpressionEditor();
  renderBackgroundEditor();
  renderTouchEditor();
  renderAssetList();
  applyLayout(char.layout || {});
}

function renderExpressionEditor() {
  const grid = $('#expressionGrid');
  const outfit = activeOutfit();
  const expressions = state.character?.expressions || {};
  const labels = state.character?.expression_labels || {};
  const nameEl = $('#expressionOutfitName');
  if (nameEl) nameEl.textContent = outfit?.name || '默认服装';
  if (!Object.keys(expressions).length) {
    grid.innerHTML = '<div class="expression-empty">这套服装还没有表情差分。点击“上传表情”，上传属于这个角色自己的图片。</div>';
    return;
  }
  grid.innerHTML = Object.entries(expressions).map(([key, path]) => `
    <div class="expression-card" data-expression="${escapeHtml(key)}">
      <img src="/${escapeHtml(path)}" alt="${escapeHtml(labels[key] || key)}">
      <div class="expression-meta"><input data-expr-label="${escapeHtml(key)}" value="${escapeHtml(labels[key] || key)}" aria-label="表情标签"><span>${escapeHtml(key)}</span></div>
      <button type="button" data-remove-expression="${escapeHtml(key)}" aria-label="删除表情">${icon('close')}</button>
    </div>
  `).join('');
  $$('[data-remove-expression]').forEach((button) => button.addEventListener('click', () => removeExpression(button.dataset.removeExpression)));
}

function renderBackgroundEditor() {
  const grid = $('#backgroundGrid');
  const backgrounds = state.character?.backgrounds || [];
  grid.innerHTML = backgrounds.map((bg) => {
    const tags = (bg.tags || []).slice(0, 5);
    return `
    <div class="background-card" data-background="${escapeHtml(bg.id)}">
      <div class="background-swatch" style="${bg.image ? `background-image:url('${escapeHtml(bg.image)}')` : `background:${escapeHtml(bg.css || 'linear-gradient(145deg,#e6f3f6,#cfe4ea)')}`}"></div>
      <div class="background-meta"><span>${escapeHtml(bg.name || bg.id)}</span><div class="background-meta-actions"><button type="button" data-rename-background="${escapeHtml(bg.id)}" aria-label="重命名背景" title="重命名">${icon('edit')}</button>${bg.image ? `<button type="button" data-adjust-background="${escapeHtml(bg.id)}" aria-label="调整图片" title="调整图片大小">${icon('move')}</button>` : ''}<button type="button" data-remove-background="${escapeHtml(bg.id)}" aria-label="删除背景">${icon('close')}</button></div></div>
      <div class="background-tags">${tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join('')}<button type="button" data-edit-tags="${escapeHtml(bg.id)}" title="编辑标签">+标签</button></div>
    </div>`;
  }).join('');
  $$('[data-remove-background]').forEach((button) => button.addEventListener('click', () => removeBackground(button.dataset.removeBackground)));
  $$('[data-adjust-background]').forEach((button) => button.addEventListener('click', () => openBackgroundAdjust(button.dataset.adjustBackground)));
  $$('[data-rename-background]').forEach((button) => button.addEventListener('click', () => renameBackground(button.dataset.renameBackground)));
  $$('[data-edit-tags]').forEach((button) => button.addEventListener('click', () => editBackgroundTags(button.dataset.editTags)));
}

function renderTouchEditor() {
  const wrap = $('#touchEditorList');
  const zones = state.character?.touch || [];
  const expressions = Object.keys(state.character?.expressions || {});
  wrap.innerHTML = zones.map((zone) => {
    const layout = touchLayout(zone);
    return `
    <div class="touch-editor-row" data-touch-row="${escapeHtml(zone.id)}">
      <label class="field"><span>区域</span><input data-touch-name="${escapeHtml(zone.id)}" value="${escapeHtml(zone.name || '')}"></label>
      <label class="field"><span>回应提示</span><input data-touch-hint="${escapeHtml(zone.id)}" value="${escapeHtml(zone.hint || '')}"></label>
      <label class="field"><span>参考表情</span><select data-touch-expression="${escapeHtml(zone.id)}">${expressions.map((key) => `<option value="${escapeHtml(key)}"${key === zone.expression ? ' selected' : ''}>${escapeHtml(state.character.expression_labels?.[key] || key)}</option>`).join('')}</select></label>
      <label class="field"><span>宽%</span><input type="number" min="8" max="80" step="1" data-touch-w="${escapeHtml(zone.id)}" value="${layout.w}"></label>
      <label class="field"><span>高%</span><input type="number" min="6" max="80" step="1" data-touch-h="${escapeHtml(zone.id)}" value="${layout.h}"></label>
      <button type="button" data-remove-touch="${escapeHtml(zone.id)}" aria-label="删除触摸区">${icon('trash')}</button>
    </div>`;
  }).join('');
  $$('[data-remove-touch]').forEach((button) => button.addEventListener('click', () => removeTouchZone(button.dataset.removeTouch)));
  zones.forEach((zone) => {
    const widthInput = document.querySelector(`[data-touch-w="${CSS.escape(zone.id)}"]`);
    const heightInput = document.querySelector(`[data-touch-h="${CSS.escape(zone.id)}"]`);
    const update = () => {
      zone.w = Math.max(8, Math.min(80, Number(widthInput?.value) || touchLayout(zone).w));
      zone.h = Math.max(6, Math.min(80, Number(heightInput?.value) || touchLayout(zone).h));
      renderTouchZones();
    };
    widthInput?.addEventListener('input', update);
    heightInput?.addEventListener('input', update);
  });
}

function renderAssetList() {
  const assets = new Map();
  Object.values(state.character?.expressions || {}).forEach((p) => assets.set(p, '表情'));
  (state.character?.outfits || []).forEach((outfit) => {
    Object.values(outfit.expressions || {}).forEach((p) => assets.set(p, `服装 · ${outfit.name}`));
  });
  (state.character?.backgrounds || []).forEach((bg) => { if (bg.image) assets.set(bg.image, '背景'); });
  $('#assetList').innerHTML = Array.from(assets.entries()).map(([path, kind]) => `
    <div class="asset-item"><img src="/${escapeHtml(path)}" alt=""><span>${escapeHtml(kind)} · ${escapeHtml(path.split('/').pop())}</span></div>
  `).join('') || '<p class="hint">还没有素材。</p>';
}

async function saveCharacter() {
  if (!state.character) return;
  const char = state.character;
  char.name = $('#charNameInput').value.trim() || char.name;
  char.subtitle = $('#charSubtitleInput').value.trim();
  char.identity = $('#charIdentityInput').value.trim();
  char.opening = $('#charOpeningInput').value.trim();
  char.soul = $('#charSoulInput').value.trim();
  char.inner_os_style = $('#charInnerStyleInput').value.trim();
  const labels = { ...(char.expression_labels || {}) };
  $$('[data-expr-label]').forEach((input) => { labels[input.dataset.exprLabel] = input.value.trim() || input.dataset.exprLabel; });
  char.expression_labels = labels;
  syncOutfitFromTopLevel();
  char.backgrounds = (char.backgrounds || []).map((bg) => {
    const card = document.querySelector(`[data-background="${CSS.escape(bg.id)}"] .background-meta span`);
    return card ? { ...bg, name: card.textContent.trim() } : bg;
  });
  char.touch = (char.touch || []).map((zone) => ({
    ...zone,
    name: document.querySelector(`[data-touch-name="${CSS.escape(zone.id)}"]`)?.value.trim() || zone.name,
    hint: document.querySelector(`[data-touch-hint="${CSS.escape(zone.id)}"]`)?.value.trim() || zone.hint,
    expression: document.querySelector(`[data-touch-expression="${CSS.escape(zone.id)}"]`)?.value || zone.expression,
  }));
  char.layout = {
    x: Number($('#layoutXInput').value),
    y: Number($('#layoutYInput').value),
    scale: Number($('#layoutScaleInput').value) / 100,
    upper: $('#upperBodyInput').checked,
  };
  try {
    const data = await api(`/api/characters/${encodeURIComponent(char.id)}`, { method: 'POST', body: char });
    state.character = data.character;
    const index = state.characters.findIndex((c) => c.id === data.character.id);
    if (index >= 0) state.characters[index] = { ...state.characters[index], name: data.character.name, subtitle: data.character.subtitle, avatar: data.character.expressions?.normal };
    renderAll();
    renderCharacterEditor();
    renderCharacterList();
    renderLibrary();
    try { window.PojiAdvanced?.afterCharacterSaved?.(data.character); } catch (error) { console.warn('advanced save hook failed', error); }
    toast('角色已保存');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function addExpressionFromFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const dataUrl = await fileToDataUrl(file);
    const uploaded = await api('/api/upload', { method: 'POST', body: { data_url: dataUrl, filename: file.name } });
    const key = `expr_${Date.now().toString(36)}`;
    state.character.expressions = { ...(state.character.expressions || {}), [key]: uploaded.path };
    state.character.expression_labels = { ...(state.character.expression_labels || {}), [key]: file.name.replace(/\.[^.]+$/, '') || '新表情' };
    syncOutfitFromTopLevel();
    renderExpressionEditor();
    toast('表情已添加，记得保存角色');
  } catch (error) {
    toast(error.message, 'error');
  }
  event.target.value = '';
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function addBackground() {
  const name = prompt('给这个背景起个名字，例如：海边的傍晚');
  if (!name) return;
  const color = prompt('输入纯色或渐变颜色（例如 #dcebf1）；留空则选择一张图片');
  if (color) {
    state.character.backgrounds = [...(state.character.backgrounds || []), { id: `bg_${Date.now().toString(36)}`, name, css: `linear-gradient(145deg, ${color}, #f2fafc)` }];
    renderBackgroundEditor();
    toast('背景已添加，记得保存角色');
    return;
  }
  state.pendingBackgroundName = name;
  $('#backgroundInput').click();
}

function backgroundImageSrc(image) {
  if (!image) return '';
  return image.startsWith('http') || image.startsWith('/') || image.startsWith('data:') ? image : `/${image}`;
}

function openBackgroundAdjust(bgId) {
  const bg = (state.character?.backgrounds || []).find((item) => item.id === bgId);
  if (!bg || !bg.image) {
    toast('这个背景不是图片，无法调整图片大小', 'error');
    return;
  }
  state.adjustingBackgroundId = bgId;
  $('#backgroundScaleInput').value = Number(bg.scale ?? 100);
  $('#backgroundPosXInput').value = Number(bg.posX ?? 50);
  $('#backgroundPosYInput').value = Number(bg.posY ?? 50);
  $('#backgroundFitInput').value = bg.fit || 'cover';
  updateBackgroundAdjustPreview();
  showModal('backgroundAdjust');
}

function updateBackgroundAdjustPreview() {
  const bg = (state.character?.backgrounds || []).find((item) => item.id === state.adjustingBackgroundId);
  if (!bg) return;
  const scale = Number($('#backgroundScaleInput').value);
  const posX = Number($('#backgroundPosXInput').value);
  const posY = Number($('#backgroundPosYInput').value);
  const fit = $('#backgroundFitInput').value;
  const preview = $('#backgroundAdjustPreview');
  preview.style.backgroundImage = `linear-gradient(180deg, rgba(242,250,252,.05), rgba(31,58,70,.18)), url("${backgroundImageSrc(bg.image)}")`;
  preview.style.backgroundPosition = `${posX}% ${posY}%`;
  preview.style.backgroundSize = fit === 'contain' ? 'contain' : `${Math.max(30, scale)}% auto`;
  $('#backgroundScaleValue').textContent = `${scale}%`;
  $('#backgroundPosXValue').textContent = `${posX}%`;
  $('#backgroundPosYValue').textContent = `${posY}%`;
}

async function initializeBackgroundLibrary() {
  if (!state.character) return;
  if (!confirm('初始化背景资源库？会补齐默认背景并给已有背景补标签，不会删除你的网络图片。')) return;
  try {
    const data = await api(`/api/characters/${encodeURIComponent(state.character.id)}/backgrounds/init`, { method: 'POST', body: {} });
    state.character = data.character;
    if (!state.character.backgrounds.some((bg) => bg.id === state.scene)) {
      state.scene = state.character.default_background || state.character.backgrounds[0]?.id || 'plain';
    }
    renderAll();
    renderCharacterEditor();
    applyScene(state.scene, false);
    toast('背景资源库已初始化');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function editBackgroundTags(bgId) {
  const bg = (state.character?.backgrounds || []).find((item) => item.id === bgId);
  if (!bg) return;
  const current = (bg.tags || []).join('，');
  const value = prompt('输入背景标签，用逗号分隔（AI 会用来匹配场景）', current);
  if (value === null) return;
  bg.tags = value.split(/[,，、\s]+/).map((x) => x.trim()).filter(Boolean).slice(0, 12);
  renderBackgroundEditor();
  try {
    await persistCharacter();
    toast('背景标签已保存');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function renameBackground(bgId) {
  const bg = (state.character?.backgrounds || []).find((item) => item.id === bgId);
  if (!bg) return;
  const name = prompt('修改背景名称', bg.name || '');
  if (name === null) return;
  const trimmed = name.trim();
  if (!trimmed) { toast('背景名称不能为空', 'error'); return; }
  bg.name = trimmed.slice(0, 40);
  renderBackgroundEditor();
  renderSceneSelect();
  if (state.scene === bg.id) {
    $('#sceneName').textContent = bg.name;
    $('#stageCaption').textContent = `${state.character.name || '角色'} · ${bg.name}`;
  }
  try {
    await persistCharacter();
    toast('背景名称已保存');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function saveBackgroundAdjust() {
  const bg = (state.character?.backgrounds || []).find((item) => item.id === state.adjustingBackgroundId);
  if (!bg) return;
  bg.scale = Number($('#backgroundScaleInput').value);
  bg.posX = Number($('#backgroundPosXInput').value);
  bg.posY = Number($('#backgroundPosYInput').value);
  bg.fit = $('#backgroundFitInput').value;
  if (state.scene === bg.id) applyScene(bg.id, false);
  renderBackgroundEditor();
  closeModal('backgroundAdjust');
  try {
    await persistCharacter();
    toast('背景图片大小已保存');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function addBackgroundFromFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const dataUrl = await fileToDataUrl(file);
    const uploaded = await api('/api/upload', { method: 'POST', body: { data_url: dataUrl, filename: file.name } });
    const name = state.pendingBackgroundName || file.name.replace(/\.[^.]+$/, '') || '新背景';
    const bgId = `bg_${Date.now().toString(36)}`;
    state.character.backgrounds = [...(state.character.backgrounds || []), {
      id: bgId, name, image: uploaded.path, fit: 'cover', scale: 100, posX: 50, posY: 50,
    }];
    state.pendingBackgroundName = '';
    renderBackgroundEditor();
    toast('图片已上传，可以调整显示大小和位置');
    openBackgroundAdjust(bgId);
  } catch (error) {
    toast(error.message, 'error');
  }
  event.target.value = '';
}

function removeExpression(key) {
  if (!confirm('删除这个表情？')) return;
  delete state.character.expressions[key];
  delete state.character.expression_labels[key];
  syncOutfitFromTopLevel();
  if (!state.character.expressions[state.expression]) {
    state.expression = Object.keys(state.character.expressions)[0] || '';
    state.emotion = state.character.expression_labels?.[state.expression] || state.character.emotion_default || '平静';
  }
  renderAll();
  renderCharacterEditor();
  renderDialogue();
}

function removeBackground(id) {
  if ((state.character.backgrounds || []).length <= 1) { toast('至少保留一个背景', 'error'); return; }
  if (!confirm('删除这个背景？')) return;
  state.character.backgrounds = state.character.backgrounds.filter((b) => b.id !== id);
  if (state.scene === id) state.scene = state.character.backgrounds[0]?.id || 'plain';
  renderBackgroundEditor();
}

function addTouchZone() {
  const name = prompt('触摸区域名称，例如：脸颊');
  if (!name) return;
  const id = `touch_${Date.now().toString(36)}`;
  state.character.touch = [...(state.character.touch || []), { id, name, hint: '被碰到这里时，用符合角色性格的方式自然回应。', expression: 'normal', emotion: '平静' }];
  renderTouchEditor();
  renderTouchBar();
  renderTouchZones();
}

async function removeTouchZone(id) {
  if (!confirm('删除这个触摸区域？')) return;
  state.character.touch = (state.character.touch || []).filter((z) => z.id !== id);
  renderTouchEditor();
  renderTouchBar();
  renderTouchZones();
  await persistTouchZones();
}

async function persistTouchZones() {
  if (!state.character) return;
  try {
    await api(`/api/characters/${encodeURIComponent(state.character.id)}`, { method: 'POST', body: state.character });
    toast('触摸区已更新');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function importNarrative(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    if (!text.trim()) return;
    $('#charIdentityInput').value = text.trim();
    toast('设定已导入身份卡，检查后保存角色');
  } catch (error) {
    toast(error.message, 'error');
  }
  event.target.value = '';
}

async function importRules(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    if (!text.trim()) return;
    $('#customRulesInput').value = text.trim();
    toast('规则已导入，记得保存设置');
  } catch (error) {
    toast(error.message, 'error');
  }
  event.target.value = '';
}

function openImageCrawler(focusUrl = false) {
  if (!focusUrl && !state.settings?.crawler?.enabled) {
    toast('先在设置 → 联网与工具里开启「场景图片爬虫」', 'error');
    return;
  }
  showModal('image');
  const scene = (state.character?.backgrounds || []).find((b) => b.id === state.scene);
  const input = $('#imageSearchInput');
  input.value = scene?.name ? `${scene.name} 场景 背景 壁纸` : 'scenery background wallpaper';
  $('#imageResultGrid').innerHTML = '';
  $('#imageSearchHint').textContent = '当前使用 Bing 图片搜索的授权筛选结果；图片会下载到本地并记录来源 URL。';
  if (focusUrl) {
    $('#imageUrlInput').focus();
    $('#imageSearchHint').textContent = '粘贴任意图片 URL 即可导入为本地背景；不需要开启爬虫。';
  } else {
    searchSceneImages();
  }
}

async function searchSceneImages() {
  const q = $('#imageSearchInput').value.trim();
  if (!q) { toast('请输入图片搜索词', 'error'); return; }
  state.imageSearchQuery = q;
  const grid = $('#imageResultGrid');
  grid.innerHTML = '<div class="image-empty">正在搜索图片...</div>';
  try {
    const data = await api('/api/image-search', { method: 'POST', body: { query: q } });
    const images = data.images || [];
    $('#imageSearchHint').textContent = `${data.source || '图片搜索'} · ${images.length} 个结果；点击图片作为背景。`;
    if (!images.length) {
      grid.innerHTML = '<div class="image-empty">没有找到图片，换一个搜索词试试。</div>';
      return;
    }
    grid.innerHTML = images.map((image, index) => `
      <div class="image-result-card" data-image-url="${escapeHtml(image.url)}" data-image-fallback="${escapeHtml(image.fallback_url || image.thumbnail || '')}" data-image-title="${escapeHtml(image.title || q)}">
        <img src="${escapeHtml(image.thumbnail || image.url)}" alt="" loading="lazy" referrerpolicy="no-referrer">
        <span>${index + 1}. ${escapeHtml(image.title || q)}</span>
      </div>
    `).join('');
    $$('.image-result-card', grid).forEach((card) => {
      card.addEventListener('click', () => useBackgroundUrl(
        card.dataset.imageUrl,
        state.imageSearchQuery || card.dataset.imageTitle,
        card.dataset.imageFallback,
        imageQueryTags(state.imageSearchQuery || q),
      ));
    });
  } catch (error) {
    grid.innerHTML = `<div class="image-empty">${escapeHtml(error.message)}</div>`;
    toast(error.message, 'error');
  }
}

function imageQueryTags(query) {
  const tags = String(query || '').split(/[,，、\s]+/).map((x) => x.trim()).filter(Boolean).slice(0, 8);
  if (!tags.includes('网络图')) tags.push('网络图');
  return tags;
}

function useImageUrlFromInput() {
  const url = $('#imageUrlInput').value.trim();
  if (!url) { toast('请粘贴图片 URL', 'error'); return; }
  const name = prompt('给这张背景起个名字', '网络图片') || '网络图片';
  useBackgroundUrl(url, name, '', imageQueryTags(name));
}

function galleryImageSrc(image) {
  return image?.thumbnail || image?.url || '';
}

async function searchGallery() {
  if (!state.settings?.crawler?.enabled) {
    $('#galleryHint').textContent = '图片爬虫开关未开启，请先到设置 → 联网与工具开启。';
    $('#galleryGrid').innerHTML = '<div class="image-empty">图片爬虫未开启</div>';
    return;
  }
  const query = $('#galleryQuery').value.trim();
  if (!query) { toast('请输入图片搜索词', 'error'); return; }
  state.galleryQuery = query;
  const source = $('#gallerySource').value || 'all';
  const grid = $('#galleryGrid');
  grid.innerHTML = '<div class="image-empty">正在搜索多个图片来源...</div>';
  try {
    const data = await api('/api/image-search', { method: 'POST', body: { query, source } });
    state.galleryImages = data.images || [];
    renderGalleryImages(data.source || '图片搜索');
  } catch (error) {
    grid.innerHTML = `<div class="image-empty">${escapeHtml(error.message)}</div>`;
    toast(error.message, 'error');
  }
}

function renderGalleryImages(source = '图片搜索') {
  const grid = $('#galleryGrid');
  const images = state.galleryImages || [];
  const providers = [...new Set(images.map((image) => image.source || source))].join(' / ');
  $('#galleryHint').textContent = `${providers || source} · ${images.length} 个结果；图片会下载到本地并保留来源 URL。`;
  if (!images.length) {
    grid.innerHTML = '<div class="image-empty">没有找到结果，换一个关键词试试。</div>';
    return;
  }
  grid.innerHTML = images.map((image, index) => `
    <article class="gallery-card">
      <img src="${escapeHtml(galleryImageSrc(image))}" alt="" loading="lazy" referrerpolicy="no-referrer">
      <div class="gallery-card__body">
        <strong>${index + 1}. ${escapeHtml(image.title || '图片')}</strong>
        <span>${escapeHtml(new URL(image.url, location.href).hostname)}</span>
        <div class="gallery-card__actions">
          <button type="button" data-gallery-use="${index}">设为背景</button>
          <a href="${escapeHtml(image.url)}" target="_blank" rel="noreferrer">来源</a>
        </div>
      </div>
    </article>
  `).join('');
  $$('[data-gallery-use]', grid).forEach((button) => {
    button.addEventListener('click', () => {
      const image = state.galleryImages[Number(button.dataset.galleryUse)];
      if (image) useGalleryBackground(image);
    });
  });
}

async function useGalleryBackground(image) {
  const query = state.galleryQuery || $('#galleryQuery').value.trim() || '图库背景';
  const bgId = await useBackgroundUrl(image.url, query, image.fallback_url, imageQueryTags(query));
  if (bgId) openBackgroundAdjust(bgId);
}

async function useBackgroundUrl(url, name = '网络图片', fallbackUrl = '', tags = []) {
  if (!state.character) return;
  try {
    toast('正在下载图片并设为背景...');
    const data = await api('/api/background-url', { method: 'POST', body: { url, fallback_url: fallbackUrl } });
    const cleanName = (name || '网络图片').slice(0, 40);
    const bg = {
      id: `bg_net_${Date.now().toString(36)}`,
      name: cleanName,
      image: data.path,
      source: data.source_url || url,
      source_type: 'network_image',
      tags: [...new Set([...(tags || []), ...imageQueryTags(cleanName)])],
      fit: 'cover',
      scale: 100,
      posX: 50,
      posY: 50,
    };
    state.character.backgrounds = [...(state.character.backgrounds || []), bg];
    state.scene = bg.id;
    renderSceneSelect();
    applyScene(bg.id, false);
    renderBackgroundEditor();
    await persistCharacter();
    closeModal('image');
    toast('已添加网络图片背景');
    return bg.id;
  } catch (error) {
    toast(error.message, 'error');
    return null;
  }
}

async function persistCharacter() {
  if (!state.character) return;
  const data = await api(`/api/characters/${encodeURIComponent(state.character.id)}`, { method: 'POST', body: state.character });
  state.character = data.character;
  renderAll();
  renderCharacterEditor();
  renderCharacterList();
  renderLibrary();
  try { window.PojiAdvanced?.afterCharacterSaved?.(data.character); } catch (error) { console.warn('advanced save hook failed', error); }
}

function imagegenConfigured() {
  const cfg = state.settings?.imagegen || {};
  return Boolean(cfg.base_url && state.settings?._keys_set?.['imagegen.api_key']);
}

function syncImagegenUi() {
  const cfg = state.settings?.imagegen || {};
  const enabled = Boolean(cfg.enabled);
  const characterMode = cfg.character_enabled !== false;
  const quick = $('#imagegenQuickSwitch');
  if (quick) quick.checked = enabled;
  const settingsSwitch = $('#imagegenEnabled');
  if (settingsSwitch) settingsSwitch.checked = enabled;
  const charQuick = $('#imagegenCharacterQuickSwitch');
  if (charQuick) charQuick.checked = characterMode;
  const charSettings = $('#imagegenCharacterEnabled');
  if (charSettings) charSettings.checked = characterMode;
  const button = $('#addAiBackgroundButton');
  if (button) button.title = enabled
    ? '用 AI 生成一张新背景并自动保存；失败时会尝试联网搜图；接口配置在 设置 → 联网与工具'
    : 'AI 生图已关闭；打开旁边的“AI 生图”开关或到设置里开启';
}

async function toggleImagegenQuick(event) {
  const enabled = Boolean(event.target.checked);
  try {
    const data = await api('/api/settings', { method: 'POST', body: { imagegen: { enabled } } });
    state.settings = data.settings;
    syncImagegenUi();
    if (enabled && !imagegenConfigured()) {
      toast('AI 生图已开启，但还没配置完整：请到 设置 → 联网与工具 填写 Base URL 和 API Key', 'error');
    } else {
      toast(enabled ? 'AI 生图已开启' : 'AI 生图已关闭');
    }
  } catch (error) {
    event.target.checked = !enabled;
    syncImagegenUi();
    toast(error.message, 'error');
  }
}

async function toggleImagegenCharacterMode(event) {
  const enabled = Boolean(event.target.checked);
  try {
    const data = await api('/api/settings', { method: 'POST', body: { imagegen: { character_enabled: enabled } } });
    state.settings = data.settings;
    syncImagegenUi();
    if (!enabled) {
      toast('AI 模式已关闭：角色换场景时改为联网搜图（若已开启场景图片爬虫）');
      return;
    }
    const cfg = state.settings.imagegen || {};
    const searchFallback = Boolean(state.settings.crawler?.enabled && state.settings.crawler?.auto_scene !== false);
    if (!cfg.enabled) {
      toast('AI 模式已开启，但“AI 生图”总开关未开：角色会走联网搜图' + (searchFallback ? '' : '（回退未开启）'), 'error');
    } else if (!imagegenConfigured()) {
      toast('AI 模式已开启，但生图 API 未配置完整：角色会走联网搜图' + (searchFallback ? '' : '（回退未开启）'), 'error');
    } else if (!searchFallback) {
      toast('AI 模式已开启：角色会先生成场景图；联网搜图回退当前未开启，生图失败时不会搜图');
    } else {
      toast('AI 模式已开启：角色会先生成场景图，失败自动联网搜图');
    }
  } catch (error) {
    event.target.checked = !enabled;
    syncImagegenUi();
    toast(error.message, 'error');
  }
}

async function addAiBackground() {
  const cfg = state.settings?.imagegen || {};
  if (!cfg.enabled) {
    toast('AI 生图已关闭：打开“角色 → 背景”工具栏的 AI 生图开关，或到设置里开启', 'error');
    return;
  }
  if (!imagegenConfigured()) {
    toast('AI 生图还没配置完整：请到 设置 → 联网与工具 填写 Base URL 和 API Key', 'error');
    try { openSettings(); switchSettingsTab('tools'); } catch (_) {}
    return;
  }
  const promptText = prompt('描述你想要的背景，例如：黄昏的海边，有栏杆和远处的灯，动画背景');
  if (!promptText) return;
  const button = $('#addAiBackgroundButton');
  const old = button.innerHTML;
  button.disabled = true;
  button.textContent = '生成中...';
  try {
    const data = await api('/api/imagegen', { method: 'POST', body: { prompt: promptText } });
    const usedFallback = data.fallback === 'search';
    const bg = {
      id: `bg_${usedFallback ? 'search' : 'ai'}_${Date.now().toString(36)}`,
      name: usedFallback ? '联网搜图' : 'AI 生成',
      image: data.path,
      source: data.source_url || '',
      source_type: usedFallback ? 'search_fallback' : 'ai_generated',
      fit: 'cover', scale: 100, posX: 50, posY: 50,
    };
    state.character.backgrounds = [...(state.character.backgrounds || []), bg];
    state.scene = bg.id;
    renderBackgroundEditor();
    renderSceneSelect();
    applyScene(bg.id, false);
    await persistCharacter();
    applyScene(bg.id, false);
    renderSceneSelect();
    toast(usedFallback ? 'AI 生图失败，已改用联网搜图并保存到角色' : '背景已生成并保存到角色');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
    button.innerHTML = old;
  }
}

async function resetSettings() {
  if (!confirm('恢复默认行为设置？API Key 会保留。')) return;
  try {
    const data = await api('/api/reset-settings', { method: 'POST', body: {} });
    state.settings = data.settings;
    state.showInnerOs = Boolean(state.settings.behavior?.show_inner_os);
    state.search = Boolean(state.settings.behavior?.web_search);
    populateSettings();
    updateModelBadge();
    toast('设置已恢复默认值，API Key 已保留');
  } catch (error) {
    toast(error.message, 'error');
  }
}

function exportCharacter() {
  if (!state.character) return;
  window.location.href = `/api/characters/${encodeURIComponent(state.character.id)}/export`;
}

async function deleteCharacter() {
  if (!state.character) return;
  if (state.characters.length <= 1) {
    toast('至少保留一个角色，不能删除最后一个', 'error');
    return;
  }
  if (!confirm(`删除角色「${state.character.name}」？这个角色的会话和故事线也会一起删除。`)) return;
  try {
    const deletingId = state.character.id;
    await api(`/api/characters/${encodeURIComponent(deletingId)}`, { method: 'DELETE' });
    await refreshCharacters();
    const next = state.characters[0];
    if (next) await loadCharacter(next.id);
    toast('角色已删除');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function importCharacter(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const bundle = JSON.parse(text);
    const data = await api('/api/characters/import', { method: 'POST', body: bundle });
    await refreshCharacters();
    await loadCharacter(data.character.id);
    closeModal('library');
    toast('角色包已导入');
  } catch (error) {
    toast(`导入失败：${error.message}`, 'error');
  }
  event.target.value = '';
}

async function refreshCharacters() {
  const data = await api('/api/characters');
  state.characters = data.characters || [];
  renderCharacterSelect();
  renderCharacterList();
  renderLibrary();
  try { window.PojiAdvanced?.onCharactersChanged?.(); } catch (error) { console.warn('advanced characters hook failed', error); }
}

async function createCharacter() {
  const name = prompt('新角色名字');
  if (!name) return;
  const id = `${name.replace(/[^\w\u4e00-\u9fa5-]/g, '').slice(0, 18) || 'character'}-${Date.now().toString(36)}`;
  // A new character is a completely independent package. Never inherit the
  // previous character's expressions, labels, backgrounds or touch zones.
  const char = {
    id,
    name,
    subtitle: '一个还没有写完的角色',
    identity: '',
    soul: '',
    opening: '你好，我是' + name + '。',
    expressions: {},
    expression_labels: {},
    emotion_default: '平静',
    outfits: [{ id: 'default', name: '默认服装', expressions: {} }],
    active_outfit: 'default',
    backgrounds: [],
    default_background: '',
    touch: [],
    layout: { x: 0, y: 0, scale: 1, upper: false },
  };
  try {
    const data = await api(`/api/characters/${encodeURIComponent(id)}`, { method: 'POST', body: char });
    await refreshCharacters();
    await loadCharacter(data.character.id);
    toast('新角色已创建，请到角色 → 表情上传这套角色自己的差分');
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* -------------------------------------------------------------------------
   Drag layout
   ------------------------------------------------------------------------- */
let dragState = null;
document.addEventListener('pointerdown', (event) => {
  if (!state.editingLayout || !state.character) return;
  const layer = event.target.closest('#characterLayer, #characterLayerB');
  if (!layer) return;
  let char = state.character;
  let isOther = false;
  if (layer.id === 'characterLayerB') {
    const dual = state.dual;
    if (!dual?.enabled || !dual.chars) return;
    const otherId = dual.ids.find((id) => id !== state.character.id);
    if (!otherId || !dual.chars[otherId]) return;
    char = dual.chars[otherId];
    isOther = true;
  }
  const rect = layer.getBoundingClientRect();
  const stage = $('#stage').getBoundingClientRect();
  const layout = char.layout || { x: 0, y: 0 };
  const dualBoth = Boolean(state.dual?.enabled && window.PojiAdvanced?.isDualEnabled?.() && $('#characterLayerB') && !$('#characterLayerB').hidden);
  dragState = {
    startX: event.clientX, startY: event.clientY,
    x: Number(layout.x || 0), y: Number(layout.y || 0),
    stage, layerW: Math.max(1, rect.width), layerH: Math.max(1, rect.height),
    char, isOther, dualBoth,
  };
  layer.setPointerCapture?.(event.pointerId);
  event.preventDefault();
});
document.addEventListener('pointermove', (event) => {
  if (!dragState) return;
  const char = dragState.char;
  if (!char) return;
  const dx = ((event.clientX - dragState.startX) / dragState.layerW) * 100;
  const dy = ((event.clientY - dragState.startY) / dragState.layerH) * 100 * (dragState.dualBoth ? 2 : 1);
  char.layout = { ...(char.layout || {}), x: Math.max(-90, Math.min(90, dragState.x + dx)), y: Math.max(-60, Math.min(60, dragState.y + dy)) };
  if (dragState.isOther || dragState.dualBoth) {
    window.PojiAdvanced?.applyDualLayout?.();
  }
  if (!dragState.isOther) {
    applyLayout(char.layout);
  } else {
    state.dual.chars[char.id] = char;
  }
});
document.addEventListener('pointerup', async () => {
  if (!dragState) return;
  const { char, isOther } = dragState;
  dragState = null;
  if (!char) return;
  try {
    const data = await api(`/api/characters/${encodeURIComponent(char.id)}`, { method: 'POST', body: char });
    const saved = data.character || char;
    if (isOther) {
      if (state.dual?.chars?.[saved.id]) state.dual.chars[saved.id] = saved;
      window.PojiAdvanced?.afterCharacterSaved?.(saved);
    } else {
      state.character = saved;
      if (state.dual?.chars?.[saved.id]) state.dual.chars[saved.id] = saved;
      window.PojiAdvanced?.afterCharacterSaved?.(saved);
    }
    toast(isOther ? '另一位角色的位置已保存' : '位置已保存');
  } catch (error) {
    toast(error.message, 'error');
  }
});

/* -------------------------------------------------------------------------
   Settings
   ------------------------------------------------------------------------- */
function openSettings() {
  populateSettings();
  showModal('settings');
}

function switchSettingsTab(tab) {
  $$('.settings-tab').forEach((b) => b.classList.toggle('is-active', b.dataset.settingsTab === tab));
  $$('.settings-section').forEach((s) => s.classList.toggle('is-active', s.dataset.settingsPanel === tab));
}

function setSecretState(id, configured) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = configured ? '已保存，留空不修改' : '未配置';
}

function populateSettings() {
  const s = state.settings;
  const flags = s._keys_set || {};
  const chat = s.models?.chat || {};
  const vision = s.models?.vision || {};
  const search = s.search || {};
  const imagegen = s.imagegen || {};
  const crawler = s.crawler || {};
  const map = s.map || {};
  const behavior = s.behavior || {};
  const time = s.time || {};
  $('#chatProvider').value = chat.provider || 'deepseek';
  $('#chatModel').value = chat.model || '';
  $('#chatBaseUrl').value = chat.base_url || '';
  $('#chatApiKey').value = '';
  $('#chatTemperature').value = chat.temperature ?? 0.85;
  $('#chatMaxTokens').value = chat.max_tokens ?? 800;
  $('#visionModel').value = vision.model || '';
  $('#visionBaseUrl').value = vision.base_url || '';
  $('#visionApiKey').value = '';
  setSecretState('chatKeyState', metricsFlag(flags, 'models.chat.api_key'));
  setSecretState('visionKeyState', metricsFlag(flags, 'models.vision.api_key'));
  setSecretState('searchKeyState', metricsFlag(flags, 'search.api_key'));
  setSecretState('tencentKeyState', metricsFlag(flags, 'map.tencent_key'));
  setSecretState('weatherKeyState', metricsFlag(flags, 'map.weather_key'));
  setSecretState('imagegenKeyState', metricsFlag(flags, 'imagegen.api_key'));
  $('#imagegenEnabled').checked = Boolean(imagegen.enabled);
  $('#imagegenCharacterEnabled').checked = imagegen.character_enabled !== false;
  $('#imagegenBase').value = imagegen.base_url || '';
  $('#imagegenModel').value = imagegen.model || '';
  $('#imagegenKey').value = '';
  syncImagegenUi();
  $('#crawlerEnabled').checked = Boolean(crawler.enabled);
  $('#crawlerLicense').checked = crawler.license_filter !== false;
  $('#crawlerAutoScene').checked = crawler.auto_scene !== false;
  $('#webSearchInput').checked = Boolean(behavior.web_search);
  $('#searchProvider').value = search.provider || 'duckduckgo';
  $('#searchMaxResults').value = search.max_results ?? 5;
  $('#searchApiKey').value = '';
  $('#searchScope').value = behavior.search_scope || '';
  $('#tencentKey').value = '';
  $('#weatherKey').value = '';
  $('#weatherHost').value = map.weather_host || '';
  $('#defaultLat').value = map.default_lat ?? 30.5833;
  $('#defaultLon').value = map.default_lon ?? 114.2667;
  $('#autoLocateInput').checked = map.auto_locate !== false;
  refreshLocationPermissionState();
  $('#saveHistoryInput').checked = Boolean(behavior.save_history);
  $('#resumeLastInput').checked = Boolean(behavior.resume_last);
  $('#innerOsDefaultInput').checked = Boolean(behavior.show_inner_os);
  $('#userNameInput').value = s.user?.name || '你';
  $('#timeMode').value = time.mode || 'system';
  $('#utcOffset').value = time.utc_offset ?? 8;
  $('#memoryMode').value = behavior.memory_mode || 'dialogue';
  $('#customRulesInput').value = behavior.custom_rules || '';
  $('#armorBreakEnabledInput').checked = behavior.armor_break_enabled !== false;
  $('#armorBreakPromptInput').value = behavior.armor_break_prompt || s.armor_core_default || '';
  $('#aiDirectorInput').checked = behavior.ai_director !== false;
  $('#strictIntentInput').checked = behavior.strict_intent_mode !== false;
  $('#idleChatInput').checked = behavior.idle_chat_enabled !== false;
  $('#idleSecondsInput').value = Math.max(20, Number(behavior.idle_chat_seconds || 100));
  $('#audioCommentEnabledInput').value = behavior.audio_comment_enabled === false ? '0' : '1';
  $('#videoCommentEnabledInput').value = behavior.video_comment_enabled === false ? '0' : '1';
  $('#videoCommentSecondsInput').value = Math.max(30, Number(behavior.video_comment_seconds || 75));
  $('#characterWidgetControlInput').checked = behavior.character_widget_control !== false;
  $('#systemControlInput').checked = behavior.system_control_enabled !== false;
  const localTools = s.local_tools || {};
  $('#localToolsEnabledInput').checked = localTools.enabled !== false;
  $('#localRootInput').value = localTools.root || '';
  $('#localAnyPathInput').checked = localTools.allow_any_path !== false;
  $('#aboutPath').textContent = '数据目录：项目文件夹 / data';
  switchSettingsTab('models');
}

function metricsFlag(flags, key) {
  return Boolean(flags[key]);
}

async function saveSettings() {
  const armorPromptValue = $('#armorBreakPromptInput').value.trim();
  const armorPromptDefault = String(state.settings?.armor_core_default || '').trim();
  const payload = {
    models: {
      chat: {
        provider: $('#chatProvider').value,
        model: $('#chatModel').value.trim(),
        base_url: $('#chatBaseUrl').value.trim(),
        api_key: $('#chatApiKey').value.trim(),
        temperature: Number($('#chatTemperature').value),
        max_tokens: Number($('#chatMaxTokens').value),
      },
      vision: {
        model: $('#visionModel').value.trim(),
        base_url: $('#visionBaseUrl').value.trim(),
        api_key: $('#visionApiKey').value.trim(),
      },
    },
    search: {
      provider: $('#searchProvider').value,
      api_key: $('#searchApiKey').value.trim(),
      max_results: Number($('#searchMaxResults').value),
    },
    imagegen: {
      enabled: $('#imagegenEnabled').checked,
      character_enabled: $('#imagegenCharacterEnabled').checked,
      base_url: $('#imagegenBase').value.trim(),
      api_key: $('#imagegenKey').value.trim(),
      model: $('#imagegenModel').value.trim(),
    },
    crawler: {
      enabled: $('#crawlerEnabled').checked,
      license_filter: $('#crawlerLicense').checked,
      auto_scene: $('#crawlerAutoScene').checked,
    },
    map: {
      tencent_key: $('#tencentKey').value.trim(),
      weather_key: $('#weatherKey').value.trim(),
      weather_host: $('#weatherHost').value.trim(),
      default_lat: Number($('#defaultLat').value),
      default_lon: Number($('#defaultLon').value),
      auto_locate: $('#autoLocateInput').checked,
    },
    behavior: {
      save_history: $('#saveHistoryInput').checked,
      resume_last: $('#resumeLastInput').checked,
      show_inner_os: $('#innerOsDefaultInput').checked,
      web_search: $('#webSearchInput').checked,
      search_scope: $('#searchScope').value.trim(),
      memory_mode: $('#memoryMode').value,
      custom_rules: $('#customRulesInput').value.trim(),
      armor_break_enabled: $('#armorBreakEnabledInput').checked,
      // 文本框里原样未改的内置内核按“留空使用内置”保存，避免旧内核被固化。
      armor_break_prompt: armorPromptValue === armorPromptDefault ? '' : armorPromptValue,
      ai_director: $('#aiDirectorInput').checked,
      strict_intent_mode: $('#strictIntentInput').checked,
      idle_chat_enabled: $('#idleChatInput').checked,
      idle_chat_seconds: Math.max(20, Number($('#idleSecondsInput').value) || 100),
      audio_comment_enabled: $('#audioCommentEnabledInput').value === '1',
      video_comment_enabled: $('#videoCommentEnabledInput').value === '1',
      video_comment_seconds: Math.max(30, Number($('#videoCommentSecondsInput').value) || 75),
      system_control_enabled: $('#systemControlInput').checked,
      character_widget_control: $('#characterWidgetControlInput').checked,
    },
    time: {
      mode: $('#timeMode').value,
      utc_offset: Number($('#utcOffset').value),
    },
    user: { name: $('#userNameInput').value.trim() || '你' },
    local_tools: {
      enabled: $('#localToolsEnabledInput').checked,
      root: $('#localRootInput').value.trim(),
      desktop: $('#localToolsEnabledInput').checked,
      allow_any_path: $('#localAnyPathInput').checked,
    },
  };
  try {
    const data = await api('/api/settings', { method: 'POST', body: payload });
    state.settings = data.settings;
    state.showInnerOs = Boolean(state.settings.behavior?.show_inner_os);
    state.search = Boolean(state.settings.behavior?.web_search);
    updateModelBadge();
    populateSettings();
    scheduleIdleTimer();
    if (state.settings.map?.auto_locate !== false) initLocation();
    toast('设置已保存');
    closeModal('settings');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function testModel() {
  const output = $('#testModelResult');
  output.textContent = '正在连接...';
  try {
    const data = await api('/api/test-model', { method: 'POST', body: {} });
    output.textContent = `连接正常：${String(data.text || '').slice(0, 40)}`;
    toast('模型连接正常');
  } catch (error) {
    output.textContent = error.message;
    toast(error.message, 'error');
  }
}

function updateModelBadge() {
  const model = state.settings?.models?.chat?.model || '模型未配置';
  const mode = state.settings?._keys_set?.['models.chat.api_key'] ? '在线' : '离线';
  $('#modelBadge').innerHTML = `${icon('spark')}${escapeHtml(model)} · ${mode}`;
  $('#composerModel').textContent = model;
}

/* -------------------------------------------------------------------------
   Misc
   ------------------------------------------------------------------------- */
document.addEventListener('DOMContentLoaded', init);

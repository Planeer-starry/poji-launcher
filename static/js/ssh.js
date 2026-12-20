/* SSH terminal widget — connect via password / pasted key / local agent,
 * pin host keys, run commands over the active session.
 * Secrets are only kept in the form for the current connection and are never
 * persisted to localStorage or returned by the backend.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const API = '/api/ssh';
  const MAX_LINES = 260;
  const S = {
    connected: false,
    connecting: false,
    running: false,
    info: {},
    last: {},
    error: '',
    hostKey: null,
    history: [],
    historyIndex: -1,
    available: true,
    chain: Promise.resolve(),
    bound: false,
  };

  function toastSafe(msg, type) { try { if (typeof window.toast === 'function') window.toast(msg, type); } catch (_) {} }
  function authValue() { return $('sshAuth')?.value || 'agent'; }
  function formValues() {
    return {
      host: String($('sshHost')?.value || '').trim(),
      port: Number($('sshPort')?.value || 22) || 22,
      username: String($('sshUser')?.value || '').trim() || 'root',
      auth_method: authValue(),
    };
  }
  function persistForm() {
    try {
      const v = formValues();
      // Never persist passwords, passphrases or key material.
      localStorage.setItem('poji.ssh.form', JSON.stringify({ host: v.host, port: v.port, username: v.username, auth_method: v.auth_method }));
    } catch (_) {}
  }
  function restoreForm() {
    try {
      const saved = JSON.parse(localStorage.getItem('poji.ssh.form') || '{}');
      if (saved.host && $('sshHost')) $('sshHost').value = saved.host;
      if (saved.port && $('sshPort')) $('sshPort').value = saved.port;
      if (saved.username && $('sshUser')) $('sshUser').value = saved.username;
      if (saved.auth_method && $('sshAuth') && ['agent', 'password', 'key'].includes(saved.auth_method)) $('sshAuth').value = saved.auth_method;
    } catch (_) {}
  }
  function saveHistory() { /* command history stays in memory only */ }
  function scrollTerminal() {
    const term = $('sshTerminal');
    if (term) term.scrollTop = term.scrollHeight;
  }
  function placeholder(text) {
    const term = $('sshTerminal');
    if (!term) return;
    term.innerHTML = '';
    const line = document.createElement('div');
    line.className = 'ssh-line is-placeholder';
    line.textContent = text;
    term.appendChild(line);
  }
  function addLine(text, cls) {
    const term = $('sshTerminal');
    if (!term) return;
    term.querySelector('.is-placeholder')?.remove();
    const line = document.createElement('div');
    line.className = `ssh-line ${cls || 'out'}`;
    line.textContent = String(text == null ? '' : text);
    term.appendChild(line);
    while (term.children.length > MAX_LINES) term.removeChild(term.firstElementChild);
    scrollTerminal();
  }
  function addOutput(text, cls) {
    const value = String(text == null ? '' : text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n+$/, '');
    if (!value) return;
    addLine(value, cls || 'out');
  }
  function clearTerminal() {
    placeholder('终端已清空。输入命令，或点下面的快捷命令。');
    S.error = '';
    updateUI();
  }
  function clearSecrets() {
    for (const id of ['sshPassword', 'sshPassphrase', 'sshKeyText', 'sshKeyFile']) {
      const el = $(id);
      if (el) el.value = '';
    }
  }
  function syncAuthRows() {
    const auth = authValue();
    const passRow = $('sshPasswordRow');
    const keyRow = $('sshKeyRow');
    const passphraseRow = $('sshPassphraseRow');
    if (passRow) passRow.hidden = auth !== 'password';
    if (keyRow) keyRow.hidden = auth !== 'key';
    if (passphraseRow) passphraseRow.hidden = auth !== 'key';
  }
  function lockForm(locked) {
    for (const id of ['sshHost', 'sshPort', 'sshUser', 'sshAuth', 'sshPassword', 'sshPassphrase', 'sshKeyText', 'sshAutoTrust', 'sshKeyFileButton']) {
      const el = $(id);
      if (el) el.disabled = !!locked;
    }
  }
  function statusLabel() {
    if (S.connecting) return '连接中…';
    if (S.running) return '执行中…';
    return S.connected ? '已连接' : '未连接';
  }
  function updateUI() {
    const pill = $('sshStatus');
    if (pill) {
      pill.textContent = statusLabel();
      pill.classList.toggle('is-connected', S.connected);
      pill.classList.toggle('is-busy', S.connecting || S.running);
    }
    const connectBtn = $('sshConnectButton');
    if (connectBtn) {
      connectBtn.disabled = S.connecting || S.connected;
      connectBtn.innerHTML = `<svg class="icon"><use href="#i-terminal"/></svg>${S.connecting ? '连接中…' : '连接'}`;
    }
    const disc = $('sshDisconnectButton');
    if (disc) disc.disabled = !(S.connected || S.connecting);
    lockForm(S.connected || S.connecting);
    const info = S.info || {};
    const line = $('sshInfoLine');
    if (line) {
      if (S.connected) {
        line.textContent = `${info.username || '?'}@${info.host || '?'}:${info.port || 22}${info.fingerprint ? ' · ' + info.fingerprint : ''}${info.server_banner ? ' · ' + info.server_banner : ''}`;
      } else {
        line.textContent = '';
      }
    }
    const err = $('sshError');
    if (err) {
      err.textContent = S.error || '';
      err.hidden = !S.error;
    }
    const trustRow = $('sshTrustRow');
    if (trustRow) {
      trustRow.hidden = !S.hostKey;
      const txt = $('sshTrustText');
      if (txt && S.hostKey) {
        txt.textContent = `首次连接 ${S.hostKey.host}:${S.hostKey.port} · 主机指纹 ${S.hostKey.fingerprint}${S.hostKey.algorithm ? ' (' + S.hostKey.algorithm + ')' : ''}。确认这是你的服务器后再信任。`;
      }
    }
    const cmd = $('sshCommandInput');
    const runBtn = $('sshRunButton');
    if (cmd) {
      cmd.disabled = !S.connected || S.running;
      cmd.placeholder = S.connected ? '输入命令，例如 uname -a；Enter 执行（每条命令独立 shell）' : '连接后输入命令';
    }
    if (runBtn) runBtn.disabled = !S.connected || S.running;
    const prompt = $('sshPromptLabel');
    if (prompt) prompt.textContent = S.connected ? `${info.username || 'user'}@${info.host || 'host'}:~$` : '$';
    const clearBtn = $('sshClearButton');
    if (clearBtn) clearBtn.disabled = false;
    syncAuthRows();
  }

  function describeHostKeyError(data) {
    return String((data && data.error) || '连接失败');
  }

  async function connectFromForm(extra) {
    if (S.connecting || S.connected) return false;
    const v = formValues();
    let host = v.host;
    let username = v.username;
    // Allow typing user@host in the host box.
    if (host.includes('@') && !host.startsWith('[')) {
      const idx = host.lastIndexOf('@');
      const userPart = host.slice(0, idx).trim();
      if (userPart) { username = userPart; host = host.slice(idx + 1).trim(); }
    }
    if (!host) { S.error = '请填写主机地址'; updateUI(); return false; }
    const auth = v.auth_method;
    const payload = {
      host, port: v.port, username, auth_method: auth,
      auto_trust: !!$('sshAutoTrust')?.checked,
    };
    if (extra && extra.trust_host_key) payload.trust_host_key = true;
    if (auth === 'password') payload.password = String($('sshPassword')?.value || '');
    if (auth === 'key') {
      payload.key_text = String($('sshKeyText')?.value || '');
      payload.passphrase = String($('sshPassphrase')?.value || '');
    }
    S.connecting = true; S.error = ''; S.hostKey = null;
    addLine(`正在连接 ${username}@${host}:${v.port} …`, 'meta');
    updateUI();
    try {
      const res = await fetch(`${API}/connect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await res.json();
      if (data && data.ok) {
        S.connected = true;
        S.info = data.info || {};
        S.last = data.last || {};
        S.error = '';
        S.hostKey = null;
        clearSecrets();
        persistForm();
        const inf = S.info;
        addLine(`已连接 ${inf.username}@${inf.host}:${inf.port}（${inf.auth_method || auth}）`, 'ok');
        if (inf.fingerprint) addLine(`主机指纹：${inf.fingerprint}（${inf.host_key_new ? '首次连接，已记录到本机 known hosts' : '与上次记录一致'}）`, 'meta');
        if (inf.server_banner) addLine(`服务器：${inf.server_banner}`, 'meta');
        addLine('提示：每条命令在独立 shell 中执行；需要切换目录请用 cd /path && command。', 'meta');
        $('sshCommandInput')?.focus();
      } else if (data && data.code === 'host_key_unknown') {
        S.hostKey = { host: data.host || host, port: data.port || v.port, fingerprint: data.fingerprint || '', algorithm: data.algorithm || '' };
        S.error = data.error || '首次连接：请确认主机指纹后再信任';
        addLine(S.error, 'err');
      } else {
        S.error = data && data.error ? data.error : '连接失败';
        addLine('连接失败：' + S.error, 'err');
      }
    } catch (error) {
      S.error = '连接请求失败：' + String((error && error.message) || error).slice(0, 120);
      addLine(S.error, 'err');
    } finally {
      S.connecting = false;
      updateUI();
    }
    return S.connected;
  }

  function trustHostKey() {
    if (!S.hostKey) return;
    connectFromForm({ trust_host_key: true });
  }

  async function disconnectRemote(silent) {
    const was = S.connected || S.connecting || S.info.host;
    S.connecting = false;
    try {
      await fetch(`${API}/disconnect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    } catch (_) {}
    S.connected = false; S.running = false; S.info = {}; S.last = {}; S.hostKey = null; S.error = '';
    clearSecrets();
    if (was && !silent) addLine('已断开 SSH 连接。', 'meta');
    updateUI();
  }

  async function runCommand(raw) {
    const command = String(raw == null ? '' : raw).trim();
    if (S.running) return;
    if (!command) return;
    if (!S.connected) {
      S.error = '尚未连接 SSH，请先连接';
      addLine(S.error, 'err');
      updateUI();
      return;
    }
    S.running = true; S.error = '';
    const inf = S.info || {};
    addLine(`${inf.username || 'user'}@${inf.host || 'host'}:~$ ${command}`, 'cmd');
    updateUI();
    let result = null;
    try {
      const res = await fetch(`${API}/run`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command, timeout: 45 }),
      });
      result = await res.json();
      if (result && result.ok) {
        addOutput(result.stdout || '', 'out');
        addOutput(result.stderr || '', 'err');
        if (!result.stdout && !result.stderr) addLine('(无输出)', 'meta');
        const exit = result.exit_status;
        addLine(`[exit ${exit == null ? '?' : exit} · ${result.duration_ms || 0} ms${result.truncated ? ' · 输出已截断' : ''}]`, exit ? 'err' : 'meta');
        S.last = { command, output: (result.stdout || '') + (result.stderr ? '\n' + result.stderr : ''), exit_status: exit, duration_ms: result.duration_ms };
      } else {
        S.error = (result && result.error) || '命令执行失败';
        addLine(S.error, 'err');
        if (result && result.code === 'not_connected') { S.connected = false; S.info = {}; }
      }
    } catch (error) {
      S.error = '执行请求失败：' + String((error && error.message) || error).slice(0, 120);
      addLine(S.error, 'err');
    } finally {
      S.running = false;
      if (command && S.history[S.history.length - 1] !== command) S.history.push(command);
      if (S.history.length > 80) S.history.shift();
      S.historyIndex = -1;
      updateUI();
    }
  }

  function applyAction(action) {
    const kind = String(action && action.action || '');
    S.chain = S.chain.then(async () => {
      if (kind === 'connect') {
        const host = String(action.host || '').trim();
        if (!host) { S.error = 'SSH 连接需要主机地址'; updateUI(); return; }
        if ($('sshHost')) $('sshHost').value = host;
        if ($('sshPort')) $('sshPort').value = String(action.port || 22);
        if ($('sshUser')) $('sshUser').value = String(action.username || 'root');
        const auth = action.key_text ? 'key' : (action.password ? 'password' : 'agent');
        if ($('sshAuth')) $('sshAuth').value = auth;
        if (auth === 'password' && $('sshPassword')) $('sshPassword').value = String(action.password || '');
        if (auth === 'key') {
          if ($('sshKeyText')) $('sshKeyText').value = String(action.key_text || '');
          if ($('sshPassphrase')) $('sshPassphrase').value = String(action.passphrase || '');
        }
        if ($('sshAutoTrust')) $('sshAutoTrust').checked = action.auto_trust !== false;
        syncAuthRows();
        await connectFromForm();
        // Role-supplied credentials must not linger in the form if the
        // connection failed; the user can retype them manually when needed.
        if (!S.connected) clearSecrets();
      } else if (kind === 'run') {
        await runCommand(action.command || '');
      } else if (kind === 'disconnect') {
        await disconnectRemote();
      } else if (kind === 'clear') {
        clearTerminal();
      }
    }).catch((error) => {
      S.error = String((error && error.message) || error).slice(0, 120);
      updateUI();
    });
    return S.chain;
  }

  function getState() {
    const inf = S.info || {};
    return {
      connected: !!S.connected,
      connecting: !!S.connecting,
      running: !!S.running,
      info: S.connected ? {
        host: inf.host || '', port: inf.port || 22, username: inf.username || '',
        auth_method: inf.auth_method || '', fingerprint: inf.fingerprint || '',
        server_banner: inf.server_banner || '', host_key_new: !!inf.host_key_new,
      } : {},
      last: S.last || {},
      error: S.error || '',
      history: S.history.slice(-6),
    };
  }

  function stop() {
    const was = S.connected || S.connecting || S.info.host;
    if (was) {
      // Fire-and-forget disconnect on widget close; clear UI immediately.
      fetch(`${API}/disconnect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', keepalive: true }).catch(() => {});
    }
    S.connected = false; S.connecting = false; S.running = false; S.info = {}; S.last = {}; S.hostKey = null; S.error = ''; S.historyIndex = -1;
    clearSecrets();
    placeholder('已断开 SSH 连接。重新填写主机信息并连接。');
    updateUI();
  }

  function refresh() { updateUI(); }

  function bindUI() {
    if (S.bound) return;
    S.bound = true;
    $('sshAuth')?.addEventListener('change', () => { syncAuthRows(); persistForm(); });
    $('sshConnectButton')?.addEventListener('click', () => connectFromForm());
    $('sshDisconnectButton')?.addEventListener('click', () => disconnectRemote());
    $('sshTrustButton')?.addEventListener('click', trustHostKey);
    $('sshKeyFileButton')?.addEventListener('click', () => $('sshKeyFile')?.click());
    $('sshKeyFile')?.addEventListener('change', async () => {
      const file = $('sshKeyFile')?.files?.[0];
      if (!file) return;
      if (file.size > 128 * 1024) { S.error = '私钥文件过大（上限 128KB）'; updateUI(); return; }
      try { $('sshKeyText').value = await file.text(); S.error = ''; } catch (_) { S.error = '读取私钥文件失败'; }
      updateUI();
    });
    $('sshRunButton')?.addEventListener('click', () => {
      const input = $('sshCommandInput');
      const value = input?.value || '';
      if (input) input.value = '';
      runCommand(value);
    });
    $('sshCommandInput')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        const input = event.target;
        const value = input.value;
        input.value = '';
        runCommand(value);
      } else if (event.key === 'ArrowUp') {
        if (!S.history.length) return;
        event.preventDefault();
        S.historyIndex = S.historyIndex < 0 ? S.history.length - 1 : Math.max(0, S.historyIndex - 1);
        event.target.value = S.history[S.historyIndex] || '';
      } else if (event.key === 'ArrowDown') {
        if (!S.history.length || S.historyIndex < 0) return;
        event.preventDefault();
        S.historyIndex = Math.min(S.history.length, S.historyIndex + 1);
        event.target.value = S.historyIndex >= S.history.length ? '' : S.history[S.historyIndex] || '';
      }
    });
    $('sshClearButton')?.addEventListener('click', clearTerminal);
    $('sshQuickCommands')?.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-ssh-quick]');
      if (!chip) return;
      const cmd = chip.dataset.sshQuick || '';
      if (S.connected) runCommand(cmd);
      else if ($('sshCommandInput')) { $('sshCommandInput').value = cmd; $('sshCommandInput').focus(); }
    });
    $('sshForm')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing && event.target && event.target.tagName === 'INPUT' && !S.connected && !S.connecting) {
        event.preventDefault();
        connectFromForm();
      }
    });
    const leave = () => {
      if (!S.connected && !S.connecting) return;
      try {
        const blob = new Blob(['{}'], { type: 'application/json' });
        if (navigator.sendBeacon) navigator.sendBeacon(`${API}/disconnect`, blob);
        else fetch(`${API}/disconnect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', keepalive: true });
      } catch (_) {}
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('beforeunload', leave);
    syncAuthRows();
  }

  function init() {
    restoreForm();
    bindUI();
    placeholder('SSH 终端 · 填写主机信息并连接；密码/私钥只用于本次连接，不会保存。');
    updateUI();
  }

  window.PojiSsh = { init, refresh, getState, applyAction, stop, connect: () => connectFromForm(), disconnect: () => disconnectRemote(), run: runCommand, clear: clearTerminal, _state: S };
})();

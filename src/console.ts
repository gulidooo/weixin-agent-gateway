// Fixed Personal Mobile Web Console (GET /console).
// Visual control panel for sessions, multi-Mac routing, model/workspace/view selection,
// live /ps progress + /stop cancel, pending git diff approvals, and quick dispatch.
// Zero external dependencies, strict CSP nonce, HttpOnly cookie auth (never exposes BRIDGE_TOKEN).

export const CREATE_CONSOLE_KEYS =
  'CREATE TABLE IF NOT EXISTS console_keys (key_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)';

export const CONSOLE_KEY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const CONSOLE_COOKIE_NAME = 'wx_console';

export function parseCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

export function buildConsoleCookie(key: string, maxAgeSeconds: number): string {
  const safe = encodeURIComponent(key);
  return `${CONSOLE_COOKIE_NAME}=${safe}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`;
}

export function renderConsolePage(options: { authenticated: boolean; setCookieHeader?: string; stripKeyQuery?: boolean }): Response {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const authed = options.authenticated ? 'true' : 'false';
  const stripQuery = options.stripKeyQuery ? 'true' : 'false';

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>Weixin Agent Gateway · 控制台</title>
<style nonce="${nonce}">
:root{
  color-scheme:light dark;
  --bg:#f4f6f9;--card:#ffffff;--text:#0f172a;--muted:#64748b;--border:#e2e8f0;
  --accent:#2563eb;--accent-soft:#eff6ff;--ok:#16a34a;--ok-soft:#dcfce7;
  --warn:#d97706;--warn-soft:#fef3c7;--danger:#dc2626;--danger-soft:#fee2e2;
}
@media(prefers-color-scheme:dark){
  :root{
    --bg:#0b1120;--card:#111827;--text:#f1f5f9;--muted:#94a3b8;--border:#1f2937;
    --accent:#60a5fa;--accent-soft:#172554;--ok:#4ade80;--ok-soft:#052e16;
    --warn:#fbbf24;--warn-soft:#451a03;--danger:#f87171;--danger-soft:#450a0a;
  }
}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--text);font-family:-apple-system,"PingFang SC","Hiragino Sans GB",system-ui,sans-serif;font-size:15px;line-height:1.55}
.wrap{max-width:760px;margin:0 auto;padding:14px 14px 64px}
.head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:14px}
.head h1{margin:0;font-size:19px;display:flex;align-items:center;gap:8px}
.dot{width:9px;height:9px;border-radius:50%;background:var(--muted);display:inline-block}
.dot.on{background:var(--ok);box-shadow:0 0 0 3px var(--ok-soft)}
.head-btns{display:flex;gap:6px}
.btn{border:1px solid var(--border);background:var(--card);color:var(--text);border-radius:10px;padding:6px 11px;font-size:13px;font-weight:600;cursor:pointer}
.btn:active{opacity:.72}
.btn-primary{background:var(--accent);border-color:var(--accent);color:#fff}
.btn-danger{background:var(--danger);border-color:var(--danger);color:#fff}
.card{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:16px;margin-bottom:12px;box-shadow:0 2px 12px rgba(15,23,42,.04)}
.card-title{font-size:13px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.3px;margin:0 0 11px;display:flex;justify-content:space-between;align-items:center}
.banner{border-radius:14px;padding:13px 14px;margin-bottom:12px;border:1px solid var(--border)}
.banner-task{background:var(--accent-soft);border-color:var(--accent)}
.banner-appr{background:var(--warn-soft);border-color:var(--warn)}
.banner-row{display:flex;justify-content:space-between;align-items:center;gap:10px}
.chips{display:flex;flex-wrap:wrap;gap:7px}
.chip{border:1px solid var(--border);background:var(--bg);color:var(--text);border-radius:10px;padding:7px 11px;font-size:13.5px;font-weight:500;cursor:pointer;text-align:left}
.chip.active{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:700}
.chip.unready{opacity:.62}
.chip small{display:block;font-size:11px;opacity:.8;font-weight:400}
.sess-list{display:flex;flex-direction:column;gap:8px}
.sess-item{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 12px;border:1px solid var(--border);border-radius:12px;background:var(--bg)}
.sess-item.active{border-color:var(--accent);background:var(--accent-soft)}
.sess-main{min-width:0;flex:1;cursor:pointer}
.sess-name{font-weight:700;font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sess-sub{font-size:12px;color:var(--muted)}
.sess-ops{display:flex;gap:6px;flex:none}
.row{display:flex;gap:8px}
input[type="text"],input[type="password"]{flex:1;min-width:0;border:1px solid var(--border);background:var(--bg);color:var(--text);border-radius:10px;padding:10px 12px;font:inherit;font-size:14.5px}
.toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:#0f172a;color:#fff;padding:9px 16px;border-radius:999px;font-size:13.5px;z-index:50;box-shadow:0 6px 20px rgba(0,0,0,.24);max-width:90vw;text-align:center}
.muted{color:var(--muted);font-size:13px}
.link-btn{display:inline-block;text-decoration:none;background:var(--warn);color:#fff;font-weight:700;font-size:13px;padding:6px 12px;border-radius:9px}
.auth-box{max-width:440px;margin:48px auto}
.auth-box p{color:var(--muted);font-size:14px;margin:8px 0 14px}
</style>
</head>
<body>
<div class="wrap">
  <div id="authView" class="card auth-box" hidden>
    <h1 style="margin:0 0 8px;font-size:20px">Weixin Agent Gateway 控制台</h1>
    <p>推荐在微信里发送 <strong>/console</strong> 直接点开免密登录（30 天有效）；或在此输入控制台口令 / 令牌解锁：</p>
    <div class="row">
      <input type="password" id="unlockInput" placeholder="输入口令或令牌" autocomplete="off">
      <button type="button" class="btn btn-primary" id="unlockBtn">解锁</button>
    </div>
    <p id="authErr" style="color:var(--danger);margin-top:10px"></p>
  </div>

  <div id="appView" hidden>
    <div class="head">
      <h1><span class="dot" id="connDot"></span>Agent 控制台</h1>
      <div class="head-btns">
        <button type="button" class="btn" id="refreshBtn">刷新</button>
        <button type="button" class="btn" id="logoutBtn">退出</button>
      </div>
    </div>

    <div id="approvalsHost"></div>
    <div id="taskHost"></div>

    <div class="card">
      <div class="card-title"><span>快捷派发任务（结果自动发回微信）</span><span class="muted" id="routeHint"></span></div>
      <div class="row">
        <input type="text" id="dispatchInput" maxlength="2000" placeholder="直接在这里给当前 Agent 发任务…">
        <button type="button" class="btn btn-primary" id="dispatchBtn">发送</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>路由与在线节点</span><span class="muted" id="workerCount"></span></div>
      <div class="chips" id="routeChips"></div>
    </div>

    <div class="card" id="localConfigCard">
      <div class="card-title"><span>模型选择（本地 agy）</span><button type="button" class="btn" id="toggleAllModels" style="padding:3px 9px;font-size:12px">展开全部</button></div>
      <div class="chips" id="modelChips"></div>
      <div class="card-title" style="margin-top:16px"><span>本地工作区</span></div>
      <div class="chips" id="wsChips"></div>
      <div class="card-title" style="margin-top:16px"><span>回复显示模式</span></div>
      <div class="chips" id="viewChips"></div>
    </div>

    <div class="card">
      <div class="card-title"><span>会话管理</span></div>
      <div class="row" style="margin-bottom:12px">
        <input type="text" id="newSessInput" maxlength="64" placeholder="新会话名称（可留空自动命名）">
        <button type="button" class="btn btn-primary" id="newSessBtn">+ 新建</button>
      </div>
      <div class="sess-list" id="sessList"></div>
    </div>
  </div>
</div>
<div class="toast" id="toast" hidden></div>
<script nonce="${nonce}">
'use strict';
let isAuthed = ${authed};
const shouldStripQuery = ${stripQuery};
if (shouldStripQuery && window.history && window.history.replaceState) {
  window.history.replaceState(null, '', '/console');
}

const authView = document.getElementById('authView');
const appView = document.getElementById('appView');
const authErr = document.getElementById('authErr');
const unlockInput = document.getElementById('unlockInput');
const unlockBtn = document.getElementById('unlockBtn');
const toastEl = document.getElementById('toast');
let toastTimer = null;
let showAllModels = false;
let pollTimer = null;
let lastState = null;

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2400);
}

async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (res.status === 401) {
    isAuthed = false;
    renderAuthGate();
    throw new Error('unauthorized');
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

function renderAuthGate() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  authView.hidden = isAuthed;
  appView.hidden = !isAuthed;
}

function clearEl(el) { while (el.firstChild) el.removeChild(el.firstChild); }

function renderState(s) {
  lastState = s;
  const dot = document.getElementById('connDot');
  dot.className = 'dot' + (s.connected ? ' on' : '');

  const active = s.activeSession;
  const effRoute = active.target || s.defaultTargetName || 'grok';
  document.getElementById('routeHint').textContent = '当前：' + effRoute;

  const readyCount = (s.workers || []).filter((w) => w.ready !== false).length;
  document.getElementById('workerCount').textContent = '就绪 ' + readyCount + '/' + (s.workers || []).length + ' 台';

  // Pending approvals
  const apprHost = document.getElementById('approvalsHost');
  clearEl(apprHost);
  for (const ap of s.pendingApprovals || []) {
    const box = document.createElement('div');
    box.className = 'banner banner-appr';
    const row = document.createElement('div');
    row.className = 'banner-row';
    const left = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = '⚠️ 待审批：' + ap.title;
    const sub = document.createElement('div');
    sub.className = 'muted';
    sub.textContent = ap.summary.slice(0, 80);
    left.append(strong, sub);
    const link = document.createElement('a');
    link.className = 'link-btn';
    link.href = '/a/' + encodeURIComponent(ap.token);
    link.textContent = '查看 Diff';
    row.append(left, link);
    box.appendChild(row);
    apprHost.appendChild(box);
  }

  // Active live task progress
  const taskHost = document.getElementById('taskHost');
  clearEl(taskHost);
  if (s.activeTask) {
    const t = s.activeTask;
    const sec = Math.max(0, Math.round((Date.now() - t.startedAt) / 1000));
    const box = document.createElement('div');
    box.className = 'banner banner-task';
    const row = document.createElement('div');
    row.className = 'banner-row';
    const left = document.createElement('div');
    const st = document.createElement('strong');
    st.textContent = '执行中（' + sec + 's）：' + t.currentStep + (t.stepCount ? ' · 第 ' + t.stepCount + ' 步' : '');
    const sub = document.createElement('div');
    sub.className = 'muted';
    sub.textContent = t.workerLabel + (t.workspace ? ' · ' + t.workspace : '') + (t.completedSteps?.length ? ' · 已完成：' + t.completedSteps.slice(-3).join(' → ') : '');
    left.append(st, sub);
    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'btn btn-danger';
    stopBtn.textContent = '中断';
    stopBtn.addEventListener('click', () => runAction('stop', {}));
    row.append(left, stopBtn);
    box.appendChild(row);
    taskHost.appendChild(box);
  }

  // Routes
  const routeChips = document.getElementById('routeChips');
  clearEl(routeChips);
  for (const item of s.routes || []) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (item.active ? ' active' : '') + (item.ready === false ? ' unready' : '');
    b.textContent = item.label;
    if (item.sub) {
      const sm = document.createElement('small');
      sm.textContent = item.sub;
      b.appendChild(sm);
    }
    b.addEventListener('click', () => runAction('route', { target: item.id }));
    routeChips.appendChild(b);
  }

  // Models
  const modelChips = document.getElementById('modelChips');
  clearEl(modelChips);
  const models = showAllModels ? (s.allModels || []) : (s.topModels || []);
  const toggleBtn = document.getElementById('toggleAllModels');
  toggleBtn.hidden = (s.allModels || []).length <= (s.topModels || []).length;
  toggleBtn.textContent = showAllModels ? '收起常用' : '展开全部 (' + (s.allModels || []).length + ')';
  for (const m of models) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (m.id === s.effectiveModel ? ' active' : '');
    b.textContent = m.label;
    b.addEventListener('click', () => runAction('model', { model: m.id }));
    modelChips.appendChild(b);
  }

  // Workspaces
  const wsChips = document.getElementById('wsChips');
  clearEl(wsChips);
  for (const w of s.workspaces || []) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (w.name === s.effectiveWorkspace ? ' active' : '');
    b.textContent = w.name;
    if (w.label && w.label !== w.name) {
      const sm = document.createElement('small');
      sm.textContent = w.label;
      b.appendChild(sm);
    }
    b.addEventListener('click', () => runAction('workspace', { workspace: w.name }));
    wsChips.appendChild(b);
  }

  // View modes
  const viewChips = document.getElementById('viewChips');
  clearEl(viewChips);
  const views = [
    { id: 'auto', label: 'auto 智能', sub: '≤200字文本 · >200字阅览页' },
    { id: 'reader', label: 'reader 阅览页', sub: '始终附带交互 HTML 页' },
    { id: 'text', label: 'text 纯文本', sub: '纯卡片化文本' },
  ];
  const curView = active.viewMode || 'auto';
  for (const v of views) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (v.id === curView ? ' active' : '');
    b.textContent = v.label;
    const sm = document.createElement('small');
    sm.textContent = v.sub;
    b.appendChild(sm);
    b.addEventListener('click', () => runAction('view', { mode: v.id }));
    viewChips.appendChild(b);
  }

  // Sessions
  const sessList = document.getElementById('sessList');
  clearEl(sessList);
  for (const sess of s.sessions || []) {
    const row = document.createElement('div');
    row.className = 'sess-item' + (sess.status === 'active' ? ' active' : '');
    const main = document.createElement('div');
    main.className = 'sess-main';
    const nameEl = document.createElement('div');
    nameEl.className = 'sess-name';
    nameEl.textContent = sess.name;
    const subEl = document.createElement('div');
    subEl.className = 'sess-sub';
    subEl.textContent = (sess.target || s.defaultTargetName || 'grok') + ' · ' + sess.messageCount + ' 条消息' + (sess.workspace ? ' · ' + sess.workspace : '');
    main.append(nameEl, subEl);
    main.addEventListener('click', () => {
      if (sess.status !== 'active') runAction('use', { sessionId: sess.id });
    });

    const ops = document.createElement('div');
    ops.className = 'sess-ops';
    const renBtn = document.createElement('button');
    renBtn.type = 'button';
    renBtn.className = 'btn';
    renBtn.textContent = '改名';
    renBtn.addEventListener('click', () => {
      const next = window.prompt('重命名会话：', sess.name);
      if (next && next.trim()) runAction('rename', { sessionId: sess.id, name: next.trim() });
    });
    ops.appendChild(renBtn);
    row.append(main, ops);
    sessList.appendChild(row);
  }

  // Auto-poll every 4s while a task is actively running
  if (s.activeTask && !pollTimer) {
    pollTimer = setInterval(() => { loadState(true).catch(() => {}); }, 4000);
  } else if (!s.activeTask && pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function loadState(silent = false) {
  try {
    const data = await api('/api/console/state');
    renderState(data);
  } catch (err) {
    if (!silent && err.message !== 'unauthorized') toast('加载失败：' + err.message);
  }
}

async function runAction(action, payload) {
  try {
    const res = await api('/api/console/action', { action, ...payload });
    if (res.message) toast(res.message);
    if (res.state) renderState(res.state);
    else await loadState(true);
  } catch (err) {
    if (err.message !== 'unauthorized') toast('操作失败：' + err.message);
  }
}

unlockBtn.addEventListener('click', async () => {
  const secret = (unlockInput.value || '').trim();
  if (!secret) { authErr.textContent = '请输入口令或令牌'; return; }
  authErr.textContent = '';
  try {
    await api('/api/console/unlock', { key: secret });
    unlockInput.value = '';
    isAuthed = true;
    renderAuthGate();
    await loadState();
  } catch (err) {
    authErr.textContent = '口令无效或已过期，请在微信发送 /console 获取最新入口。';
  }
});

document.getElementById('refreshBtn').addEventListener('click', () => loadState());
document.getElementById('logoutBtn').addEventListener('click', async () => {
  try { await api('/api/console/logout', {}); } catch {}
  isAuthed = false;
  renderAuthGate();
});
document.getElementById('toggleAllModels').addEventListener('click', () => {
  showAllModels = !showAllModels;
  if (lastState) renderState(lastState);
});
document.getElementById('newSessBtn').addEventListener('click', () => {
  const input = document.getElementById('newSessInput');
  const name = (input.value || '').trim();
  input.value = '';
  runAction('new', { name });
});
document.getElementById('dispatchBtn').addEventListener('click', () => {
  const input = document.getElementById('dispatchInput');
  const text = (input.value || '').trim();
  if (!text) { toast('请输入要发送的任务'); return; }
  input.value = '';
  runAction('dispatch', { text });
});

renderAuthGate();
if (isAuthed) loadState();
</script>
</body>
</html>`;

  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  if (options.setCookieHeader) {
    headers.set('Set-Cookie', options.setCookieHeader);
  }
  return new Response(html, { status: 200, headers });
}

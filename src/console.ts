// Fixed Personal Mobile Web Console (GET /console).
// Real-time Gateway Observability & Intervention Control Plane:
// - Live pipeline monitor (in-flight local tasks, pending Grok waits, retrying outbox, error alerts)
// - One-tap operator interventions (force_grok, retry_other_mac, abort_message, kick_worker, flush/clear outbox)
// - Live gateway event timeline (recent 30 events with Beijing timestamps)
// - Visual route/Mac/model/workspace/view/session management & quick dispatch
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
<title>Weixin Agent Gateway · 实时控制台</title>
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
.wrap{max-width:780px;margin:0 auto;padding:18px 16px 76px}
.head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:16px;flex-wrap:wrap}
.head h1{margin:0;font-size:18.5px;display:flex;align-items:center;gap:8px}
.dot{width:9px;height:9px;border-radius:50%;background:var(--muted);display:inline-block;flex:none}
.dot.on{background:var(--ok);box-shadow:0 0 0 3px var(--ok-soft)}
.dot.warn{background:var(--warn)}
.dot.err{background:var(--danger)}
.dot.info{background:var(--accent)}
.head-btns{display:flex;gap:8px;flex-wrap:wrap}
.btn{border:1px solid var(--border);background:var(--card);color:var(--text);border-radius:10px;padding:7px 11px;font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap}
.btn:active{opacity:.72}
.btn-primary{background:var(--accent);border-color:var(--accent);color:#fff}
.btn-warn{background:var(--warn);border-color:var(--warn);color:#fff}
.btn-danger{background:var(--danger);border-color:var(--danger);color:#fff}
.btn-sm{padding:6px 10px;font-size:12px;border-radius:9px}
.card{background:var(--card);border:1px solid var(--border);border-radius:18px;padding:18px 16px;margin-bottom:16px;box-shadow:0 2px 14px rgba(15,23,42,.045)}
.card-title{font-size:13px;font-weight:700;color:var(--muted);letter-spacing:.2px;margin:0 0 12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.sec-block{margin-top:20px;padding-top:18px;border-top:1px solid var(--border)}
.banner{border-radius:14px;padding:14px;margin-bottom:14px;border:1px solid var(--border)}
.banner-task{background:var(--accent-soft);border-color:var(--accent)}
.banner-appr{background:var(--warn-soft);border-color:var(--warn)}
.banner-err{background:var(--danger-soft);border-color:var(--danger)}
.banner-row{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px}
@media(max-width:520px){.metrics{grid-template-columns:repeat(2,1fr)}}
.metric{background:var(--bg);border:1px solid var(--border);border-radius:13px;padding:11px 12px}
.metric .m-val{font-size:18px;font-weight:800;line-height:1.25}
.metric .m-lbl{font-size:12px;color:var(--muted);margin-top:2px}
.pipe-list{display:flex;flex-direction:column;gap:10px}
.pipe-item{border:1px solid var(--border);background:var(--bg);border-radius:14px;padding:13px 14px}
.pipe-item.stuck{border-color:var(--warn);background:var(--warn-soft)}
.pipe-top{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
.badge{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:700;padding:3px 9px;border-radius:999px;background:var(--card);border:1px solid var(--border)}
.badge.ok{color:var(--ok);border-color:var(--ok)}
.badge.warn{color:var(--warn);border-color:var(--warn)}
.badge.err{color:var(--danger);border-color:var(--danger)}
.badge.info{color:var(--accent);border-color:var(--accent)}
.pipe-preview{font-size:14.5px;font-weight:600;margin:4px 0 6px;word-break:break-word}
.pipe-meta{font-size:12px;color:var(--muted);margin-bottom:10px;word-break:break-word}
.pipe-ops{display:flex;flex-wrap:wrap;gap:8px}
.node-list{display:flex;flex-direction:column;gap:9px;margin-top:14px}
.node-item{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:11px 13px;border:1px solid var(--border);border-radius:13px;background:var(--bg)}
.node-main{min-width:0;flex:1}
.node-title{font-weight:700;font-size:13.5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.node-sub{font-size:12px;color:var(--muted);margin-top:2px}
.ev-list{display:flex;flex-direction:column;gap:8px;max-height:280px;overflow-y:auto}
.ev-row{display:flex;align-items:flex-start;gap:8px;font-size:12.5px;padding:8px 10px;border-radius:10px;background:var(--bg);border:1px solid var(--border)}
.ev-ts{font-family:"SF Mono",Menlo,monospace;font-size:11.5px;color:var(--muted);white-space:nowrap;flex:none;margin-top:1px}
.ev-body{flex:1;min-width:0;word-break:break-word}
.chips{display:flex;flex-wrap:wrap;gap:9px}
.chips-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
.chips-grid-3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px}
@media(max-width:420px){.chips-grid-3{grid-template-columns:repeat(1,minmax(0,1fr))}}
.chip{border:1px solid var(--border);background:var(--bg);color:var(--text);border-radius:12px;padding:9px 13px;font-size:13.5px;font-weight:500;cursor:pointer;text-align:left;line-height:1.35}
.chip.active{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:700}
.chip.unready{opacity:.62}
.chip small{display:block;font-size:11px;opacity:.82;font-weight:400;margin-top:3px;line-height:1.3}
.sess-list{display:flex;flex-direction:column;gap:10px}
.sess-item{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 14px;border:1px solid var(--border);border-radius:14px;background:var(--bg)}
.sess-item.active{border-color:var(--accent);background:var(--accent-soft)}
.sess-main{min-width:0;flex:1;cursor:pointer}
.sess-name{font-weight:700;font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sess-sub{font-size:12px;color:var(--muted);margin-top:2px}
.sess-ops{display:flex;gap:8px;flex:none}
.row{display:flex;gap:10px}
input[type="text"],input[type="password"]{flex:1;min-width:0;border:1px solid var(--border);background:var(--bg);color:var(--text);border-radius:12px;padding:11px 13px;font:inherit;font-size:14.5px}
.toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:#0f172a;color:#fff;padding:9px 16px;border-radius:999px;font-size:13.5px;z-index:50;box-shadow:0 6px 20px rgba(0,0,0,.24);max-width:90vw;text-align:center}
.muted{color:var(--muted);font-size:12.5px}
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
      <h1><span class="dot" id="connDot"></span>网关实时控制台</h1>
      <div class="head-btns">
        <button type="button" class="btn" id="liveToggleBtn">实时监控: 开</button>
        <button type="button" class="btn" id="refreshBtn">刷新</button>
        <button type="button" class="btn" id="logoutBtn">退出</button>
      </div>
    </div>

    <div id="approvalsHost"></div>
    <div id="errorHost"></div>

    <div class="card">
      <div class="card-title">
        <span>📡 网关实时进度与人工干预</span>
        <span class="muted" id="pollHint">等待数据…</span>
      </div>
      <div class="metrics" id="metricsHost"></div>
      <div id="outboxOpsRow" class="pipe-ops" style="margin-bottom:10px" hidden>
        <button type="button" class="btn btn-sm btn-primary" id="flushOutboxBtn">↻ 立即重试投递队列</button>
        <button type="button" class="btn btn-sm btn-danger" id="clearOutboxBtn">🗑 清空待投递队列</button>
      </div>
      <div id="stagedBox" class="banner banner-task" style="margin-bottom:10px" hidden>
        <div class="banner-row" style="margin-bottom:6px">
          <strong id="stagedTitle">📎 暂存附件篮</strong>
          <span class="muted" id="stagedMeta"></span>
        </div>
        <div id="stagedList" class="muted" style="margin-bottom:8px;line-height:1.6"></div>
        <div class="row" style="margin-bottom:8px">
          <input type="text" id="stagedInput" maxlength="2000" placeholder="输入处理指令（留空则直接分析）…">
        </div>
        <div class="pipe-ops">
          <button type="button" class="btn btn-sm btn-primary" id="flushStagedBtn">▶ 打包发给当前 Agent</button>
          <button type="button" class="btn btn-sm btn-danger" id="clearStagedBtn">🗑 清空暂存</button>
        </div>
      </div>
      <div class="pipe-list" id="pipelineHost"></div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>🧾 网关实时事件流</span>
        <button type="button" class="btn btn-sm" id="toggleEventsBtn">收起</button>
      </div>
      <div class="ev-list" id="eventsHost"></div>
    </div>

    <div class="card">
      <div class="card-title"><span>快捷派发任务（结果自动发回微信）</span><span class="muted" id="routeHint"></span></div>
      <div class="row">
        <input type="text" id="dispatchInput" maxlength="2000" placeholder="直接在这里给当前 Agent 发任务…">
        <button type="button" class="btn btn-primary" id="dispatchBtn">发送</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>路由与在线节点健康</span><span class="muted" id="workerCount"></span></div>
      <div class="chips" id="routeChips"></div>
      <div class="node-list" id="nodeHealthList"></div>
    </div>

    <div class="card" id="localConfigCard">
      <div id="cloudAgentHint" class="muted" style="margin-bottom:14px" hidden></div>
      <div id="modelSection">
        <div class="card-title"><span id="modelCardTitle">模型选择</span><button type="button" class="btn btn-sm" id="toggleAllModels">展开全部</button></div>
        <div class="chips" id="modelChips"></div>
      </div>
      <div id="effortSection" class="sec-block" hidden>
        <div class="card-title"><span id="effortCardTitle">推理强度（Effort / Thinking）</span></div>
        <div class="chips" id="effortChips"></div>
      </div>
      <div id="wsSection" class="sec-block">
        <div class="card-title"><span>本地工作区</span><button type="button" class="btn btn-sm" id="toggleAllWs" hidden>展开全部</button></div>
        <div class="chips" id="wsChips"></div>
      </div>
      <div class="sec-block">
        <div class="card-title"><span>回复显示模式</span></div>
        <div class="chips-grid-3" id="viewChips"></div>
      </div>
    </div>

    <div class="card" id="gwPolicyCard">
      <div class="card-title">
        <span>⚙️ 网关策略与防抖控制</span>
        <span class="muted" id="gwPolicySummary"></span>
      </div>
      <div style="margin-top:4px">
        <div class="card-title"><span>纯图片/文件暂存模式（解决微信不能图文同发）</span></div>
        <div class="chips-grid-3" id="stagingModeChips"></div>
      </div>
      <div class="sec-block">
        <div class="card-title"><span>消息合并防抖窗口（连发消息/大图上传等待合并）</span></div>
        <div class="chips-grid-2" id="debounceChips"></div>
      </div>
      <div id="stageTtlSection" class="sec-block">
        <div class="card-title"><span>暂存篮有效期</span></div>
        <div class="chips-grid-3" id="stageTtlChips"></div>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>会话管理</span></div>
      <div class="row" style="margin-bottom:16px">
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
let showAllWs = false;
let showEvents = true;
let liveEnabled = true;
let pollTimer = null;
let pollIntervalMs = 0;
let lastState = null;

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2600);
}

function fmtAge(ms) {
  const sec = Math.max(0, Math.round((ms || 0) / 1000));
  if (sec < 60) return sec + '秒';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return s ? m + '分' + s + '秒' : m + '分';
  return Math.floor(m / 60) + '小时' + (m % 60) + '分';
}

function fmtBjTime(ms) {
  const d = new Date((ms || Date.now()) + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds());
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

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; pollIntervalMs = 0; }
}

function syncPolling(busy) {
  if (!isAuthed || !liveEnabled) { stopPolling(); return; }
  const desired = busy ? 3000 : 10000;
  if (pollTimer && pollIntervalMs === desired) return;
  stopPolling();
  pollIntervalMs = desired;
  pollTimer = setInterval(() => { loadState(true).catch(() => {}); }, desired);
}

function renderAuthGate() {
  if (!isAuthed) stopPolling();
  authView.hidden = isAuthed;
  appView.hidden = !isAuthed;
}

let editingSessionId = null;

function clearEl(el) { while (el.firstChild) el.removeChild(el.firstChild); }

function renderPipeline(s) {
  const p = s.pipeline || { inFlight: [], outbox: [], pendingMessages: [], events: [], burstCount: 0 };
  const readyWorkers = (s.workers || []).filter((w) => w.ready !== false);

  // Error alerts banner
  const errHost = document.getElementById('errorHost');
  clearEl(errHost);
  if (p.lastGrokWebhookError || p.lastError) {
    const box = document.createElement('div');
    box.className = 'banner banner-err';
    const title = document.createElement('strong');
    title.textContent = '⚠️ 最近网关告警';
    box.appendChild(title);
    if (p.lastGrokWebhookError) {
      const d = document.createElement('div');
      d.className = 'muted';
      d.textContent = 'Grok Webhook 异常：HTTP ' + (p.lastGrokWebhookError.status || 0) + (p.lastGrokWebhookError.error ? ' · ' + p.lastGrokWebhookError.error : '') + '（' + (p.lastGrokWebhookError.at || '') + '）';
      box.appendChild(d);
    }
    if (p.lastError) {
      const d = document.createElement('div');
      d.className = 'muted';
      d.textContent = '微信轮询异常：' + String(p.lastError.message || p.lastError);
      box.appendChild(d);
    }
    errHost.appendChild(box);
  }

  // Top 4 KPI counters
  const metricsHost = document.getElementById('metricsHost');
  clearEl(metricsHost);
  const kpis = [
    { val: String((p.inFlight || []).length), lbl: '本地执行中' },
    { val: String((p.pendingMessages || []).length), lbl: '等待回复' },
    { val: String((p.outbox || []).length), lbl: '待投递/重试' },
    { val: readyWorkers.length + '/' + (s.workers || []).length, lbl: '就绪 Mac' },
  ];
  for (const k of kpis) {
    const m = document.createElement('div');
    m.className = 'metric';
    const v = document.createElement('div');
    v.className = 'm-val';
    v.textContent = k.val;
    const l = document.createElement('div');
    l.className = 'm-lbl';
    l.textContent = k.lbl;
    m.append(v, l);
    metricsHost.appendChild(m);
  }

  // Poll freshness hint
  const pollHint = document.getElementById('pollHint');
  const stagedList = p.stagedMedia || [];
  const busy = (p.inFlight || []).length > 0 || (p.outbox || []).length > 0 || (p.pendingMessages || []).length > 0 || stagedList.length > 0 || (p.burstCount || 0) > 0 || Boolean(s.activeTask);
  pollHint.textContent = (liveEnabled ? (busy ? '⚡ 3s 实时刷新' : '10s 轮询') : '已暂停刷新') + ' · 更新于 ' + fmtBjTime(p.now || Date.now());
  syncPolling(busy);

  // Staged media basket (Zero-LLM waiting for user instruction)
  const stagedBox = document.getElementById('stagedBox');
  const dispatchInput = document.getElementById('dispatchInput');
  if (stagedList.length > 0) {
    stagedBox.hidden = false;
    let imgCnt = 0;
    let fileCnt = 0;
    const lines = [];
    for (let i = 0; i < stagedList.length; i++) {
      const st = stagedList[i];
      const atts = st.attachments || [];
      for (const a of atts) {
        if (a.kind === 'image') imgCnt++;
        else fileCnt++;
      }
      const desc = atts.map((a) => a.kind === 'image' ? '🖼️ 图片' : ('📄 ' + (a.filename || '文件'))).join('、') || st.preview || '附件';
      lines.push((i + 1) + '. ' + desc + '（' + fmtBjTime(st.createdAt) + '）');
    }
    const maxRem = Math.max(...stagedList.map((x) => x.remainingMs || 0));
    const parts = [];
    if (imgCnt > 0) parts.push(imgCnt + ' 张图片');
    if (fileCnt > 0) parts.push(fileCnt + ' 个文件');
    document.getElementById('stagedTitle').textContent = '📎 暂存附件篮 · ' + (parts.join('、') || (stagedList.length + ' 条'));
    document.getElementById('stagedMeta').textContent = '剩余 ' + fmtAge(maxRem) + ' 过期';
    const listEl = document.getElementById('stagedList');
    clearEl(listEl);
    for (const ln of lines) {
      const div = document.createElement('div');
      div.textContent = ln;
      listEl.appendChild(div);
    }
    dispatchInput.placeholder = '已暂存 ' + stagedList.length + ' 条附件，输入指令将自动打包一起发给 Agent…';
  } else {
    stagedBox.hidden = true;
    dispatchInput.placeholder = '直接在这里给当前 Agent 发任务…';
  }

  // Outbox global controls
  const outboxOps = document.getElementById('outboxOpsRow');
  outboxOps.hidden = (p.outbox || []).length === 0;

  // Unified live queue cards (deduplicated by messageId across inFlight / outbox / pendingMessages)
  const pipeHost = document.getElementById('pipelineHost');
  clearEl(pipeHost);
  const items = [];
  const seen = new Set();

  for (const inf of p.inFlight || []) {
    seen.add(inf.messageId);
    items.push({
      kind: 'in_flight',
      messageId: inf.messageId,
      preview: inf.preview || '(无文字预览)',
      ageMs: inf.ageMs,
      workerId: inf.workerId,
      badgeText: '本地执行中 · ' + inf.workerId,
      badgeCls: inf.ageMs > 120000 ? 'warn' : 'info',
      stuck: inf.ageMs > 120000,
      meta: (inf.currentStep ? '当前步骤：' + inf.currentStep + (inf.stepCount ? '（第 ' + inf.stepCount + ' 步）' : '') + ' · ' : '') + '已耗时 ' + fmtAge(inf.ageMs) + ' · 目标 ' + inf.target,
    });
  }
  for (const ob of p.outbox || []) {
    if (seen.has(ob.messageId)) continue;
    seen.add(ob.messageId);
    items.push({
      kind: 'outbox',
      messageId: ob.messageId,
      preview: ob.preview || '(队列任务)',
      ageMs: ob.ageMs,
      workerId: '',
      badgeText: ob.failed ? '投递失败 (' + ob.attempts + '/' + ob.maxAttempts + ')' : '重试队列中 (' + ob.attempts + '/' + ob.maxAttempts + ')',
      badgeCls: ob.failed ? 'err' : 'warn',
      stuck: true,
      meta: '目标：' + ob.target + ' · 已等待 ' + fmtAge(ob.ageMs),
    });
  }
  for (const pm of p.pendingMessages || []) {
    if (seen.has(pm.messageId)) continue;
    seen.add(pm.messageId);
    const srcLabel =
      pm.routeSource === 'grok'
        ? '等待 Grok 云端回复'
        : pm.routeSource === 'local'
          ? '等待本地节点回复'
          : !pm.routeSource || pm.routeSource === 'unrouted' || pm.routeSource === 'unknown'
            ? '滞留待处理（未派发或已过期）'
            : '等待 ' + pm.routeSource + ' 回复';
    items.push({
      kind: 'pending',
      messageId: pm.messageId,
      preview: pm.preview || '(微信消息)',
      ageMs: pm.ageMs,
      workerId: pm.workerId || '',
      badgeText: srcLabel,
      badgeCls: pm.ageMs > 90000 ? 'warn' : 'info',
      stuck: pm.ageMs > 90000,
      meta: '已等待 ' + fmtAge(pm.ageMs) + (pm.fallbackFrom ? ' · 接管来源：' + pm.fallbackFrom : ''),
    });
  }

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent =
      p.burstCount > 0
        ? p.burstMediaOnly
          ? '已收到图片/文件（' + p.burstCount + ' 条），等待补充文字或更多图（最多 10 秒）…'
          : '正在合并连发消息（' + p.burstCount + ' 条，3 秒内发车）…'
        : '当前无阻塞或运行中任务，网关管道通畅。';
    pipeHost.appendChild(empty);
  } else {
    for (const it of items) {
      const card = document.createElement('div');
      card.className = 'pipe-item' + (it.stuck ? ' stuck' : '');

      const top = document.createElement('div');
      top.className = 'pipe-top';
      const badge = document.createElement('span');
      badge.className = 'badge ' + it.badgeCls;
      badge.textContent = it.badgeText;
      const idEl = document.createElement('span');
      idEl.className = 'muted';
      idEl.textContent = '#' + it.messageId.slice(-8);
      top.append(badge, idEl);

      const prev = document.createElement('div');
      prev.className = 'pipe-preview';
      prev.textContent = it.preview;

      const meta = document.createElement('div');
      meta.className = 'pipe-meta';
      meta.textContent = it.meta;

      const ops = document.createElement('div');
      ops.className = 'pipe-ops';

      const grokBtn = document.createElement('button');
      grokBtn.type = 'button';
      grokBtn.className = 'btn btn-sm btn-warn';
      grokBtn.textContent = '⚡ 立即转 Grok';
      grokBtn.addEventListener('click', () => runAction('force_grok', { messageId: it.messageId }));
      ops.appendChild(grokBtn);

      if (readyWorkers.length > 0) {
        const macBtn = document.createElement('button');
        macBtn.type = 'button';
        macBtn.className = 'btn btn-sm btn-primary';
        macBtn.textContent = it.workerId ? '🔁 换另一台 Mac' : '🔁 改派本地 Mac';
        macBtn.addEventListener('click', () => runAction('retry_other_mac', { messageId: it.messageId, excludeWorkerId: it.workerId }));
        ops.appendChild(macBtn);
      }

      const abortBtn = document.createElement('button');
      abortBtn.type = 'button';
      abortBtn.className = 'btn btn-sm btn-danger';
      abortBtn.textContent = '🛑 强制中止';
      abortBtn.addEventListener('click', () => runAction('abort_message', { messageId: it.messageId }));
      ops.appendChild(abortBtn);

      card.append(top, prev, meta, ops);
      pipeHost.appendChild(card);
    }
  }

  // Live gateway event stream
  const eventsHost = document.getElementById('eventsHost');
  const toggleEventsBtn = document.getElementById('toggleEventsBtn');
  eventsHost.hidden = !showEvents;
  toggleEventsBtn.textContent = showEvents ? '收起' : '展开 (' + (p.events || []).length + ')';
  clearEl(eventsHost);
  if ((p.events || []).length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '暂无近期网关事件，发一条消息即可看到实时流转轨迹。';
    eventsHost.appendChild(empty);
  } else {
    for (const ev of p.events || []) {
      const row = document.createElement('div');
      row.className = 'ev-row';
      const dot = document.createElement('span');
      dot.className = 'dot ' + (ev.level === 'ok' ? 'on' : ev.level === 'warn' ? 'warn' : ev.level === 'error' ? 'err' : 'info');
      dot.style.marginTop = '5px';
      const ts = document.createElement('span');
      ts.className = 'ev-ts';
      ts.textContent = fmtBjTime(ev.ts);
      const body = document.createElement('div');
      body.className = 'ev-body';
      body.textContent = ev.summary + (ev.messageId ? ' [#' + ev.messageId.slice(-6) + ']' : '');
      row.append(dot, ts, body);
      eventsHost.appendChild(row);
    }
  }
}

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

  // Real-time pipeline & event stream
  renderPipeline(s);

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

  // Online Mac health cards with one-tap kick
  const nodeList = document.getElementById('nodeHealthList');
  clearEl(nodeList);
  for (const w of s.workers || []) {
    const row = document.createElement('div');
    row.className = 'node-item';
    const main = document.createElement('div');
    main.className = 'node-main';
    const title = document.createElement('div');
    title.className = 'node-title';
    const d = document.createElement('span');
    d.className = 'dot ' + (w.ready !== false ? 'on' : 'warn');
    const nm = document.createElement('span');
    nm.textContent = (w.label || w.workerId) + '（优先级 ' + w.priority + '）';
    title.append(d, nm);
    const sub = document.createElement('div');
    sub.className = 'node-sub';
    sub.textContent = w.workerId + ' · ' + fmtAge(w.lastSeenAgoMs) + '前心跳' + (w.ready === false ? ' · ⚠️ ' + (w.readyReason || '未就绪') : ' · 就绪');
    main.append(title, sub);
    const kickBtn = document.createElement('button');
    kickBtn.type = 'button';
    kickBtn.className = 'btn btn-sm';
    kickBtn.textContent = '🔌 踢下线';
    kickBtn.addEventListener('click', () => runAction('kick_worker', { workerId: w.workerId }));
    row.append(main, kickBtn);
    nodeList.appendChild(row);
  }

  // Capability-driven adaptive harness controls (Cloud Agent vs Local Harnesses)
  const caps = s.capabilities || { kind: 'local', runtime: s.activeRuntime || 'agy', supportsModel: true, supportsEffort: false, supportsWorkspace: true };
  const cloudHint = document.getElementById('cloudAgentHint');
  if (caps.kind === 'cloud') {
    cloudHint.hidden = false;
    cloudHint.textContent = '☁️ 当前路由为云端 Agent（' + caps.runtime + '），模型 / 推理强度 / 本地工作区由云端托管。';
  } else {
    cloudHint.hidden = true;
  }

  // Models (rendered strictly when harness declares supportsModel)
  const modelSection = document.getElementById('modelSection');
  const modelCardTitle = document.getElementById('modelCardTitle');
  const modelChips = document.getElementById('modelChips');
  clearEl(modelChips);
  const showModelSec = Boolean(caps.supportsModel && (s.allModels || []).length > 0);
  modelSection.hidden = !showModelSec;
  if (showModelSec) {
    modelCardTitle.textContent = '模型选择（' + caps.runtime + '）';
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
  }

  // Reasoning Effort / Thinking Level (rendered strictly when harness declares supportsEffort)
  const effortSection = document.getElementById('effortSection');
  const effortCardTitle = document.getElementById('effortCardTitle');
  const effortChips = document.getElementById('effortChips');
  clearEl(effortChips);
  const showEffortSec = Boolean(caps.supportsEffort && (s.efforts || []).length > 0);
  effortSection.hidden = !showEffortSec;
  if (showEffortSec) {
    effortCardTitle.textContent = '推理强度 · Effort（' + caps.runtime + '）';
    for (const ef of s.efforts || []) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (ef.id === s.effectiveEffort ? ' active' : '');
      b.textContent = ef.label;
      b.addEventListener('click', () => runAction('effort', { effort: ef.id }));
      effortChips.appendChild(b);
    }
  }

  // Workspaces (rendered strictly when harness declares supportsWorkspace; folded to top 4 by default)
  const wsSection = document.getElementById('wsSection');
  const wsChips = document.getElementById('wsChips');
  const toggleWsBtn = document.getElementById('toggleAllWs');
  clearEl(wsChips);
  const allWs = s.workspaces || [];
  const showWsSec = Boolean(caps.supportsWorkspace && allWs.length > 0);
  wsSection.hidden = !showWsSec;
  if (showWsSec) {
    let visibleWs = allWs;
    if (!showAllWs && allWs.length > 4) {
      visibleWs = allWs.slice(0, 4);
      const activeWs = allWs.find((w) => w.name === s.effectiveWorkspace);
      if (activeWs && !visibleWs.some((w) => w.name === activeWs.name)) {
        visibleWs = [...visibleWs.slice(0, 3), activeWs];
      }
    }
    toggleWsBtn.hidden = allWs.length <= 4;
    toggleWsBtn.textContent = showAllWs ? '收起工作区' : '展开全部 (' + allWs.length + ')';
    for (const w of visibleWs) {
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

  // Gateway Policy & Debounce Controls (exposing gateway-level behaviors directly in Console)
  const gw = s.gatewaySettings || { mediaStaging: 'all', debounceMs: 3000, mediaStageTtlMs: 300000 };
  const stagingChips = document.getElementById('stagingModeChips');
  clearEl(stagingChips);
  const stagingOpts = [
    { id: 'all', label: '图片+文件暂存', sub: '推荐 · 0 Token 等指令合并' },
    { id: 'images', label: '仅图片暂存', sub: '文件直发 · 图片等指令' },
    { id: 'off', label: '关闭暂存', sub: '发图后走防抖直接触发' },
  ];
  for (const opt of stagingOpts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (opt.id === gw.mediaStaging ? ' active' : '');
    b.textContent = opt.label;
    const sm = document.createElement('small');
    sm.textContent = opt.sub;
    b.appendChild(sm);
    b.addEventListener('click', () => runAction('gateway_settings', { mediaStaging: opt.id }));
    stagingChips.appendChild(b);
  }

  const debounceChips = document.getElementById('debounceChips');
  clearEl(debounceChips);
  const debounceOpts = [
    { ms: 0, label: '关闭 (0s)', sub: '立即发车' },
    { ms: 3000, label: '标准 (3s)', sub: '默认 · 快速合并' },
    { ms: 5000, label: '从容 (5s)', sub: '大图上传不易错位' },
    { ms: 10000, label: '慢打字 (10s)', sub: '长文本/高清大图' },
  ];
  for (const opt of debounceOpts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (Number(gw.debounceMs) === opt.ms ? ' active' : '');
    b.textContent = opt.label;
    const sm = document.createElement('small');
    sm.textContent = opt.sub;
    b.appendChild(sm);
    b.addEventListener('click', () => runAction('gateway_settings', { debounceMs: opt.ms }));
    debounceChips.appendChild(b);
  }

  const stageTtlSection = document.getElementById('stageTtlSection');
  stageTtlSection.hidden = gw.mediaStaging === 'off';
  const stageTtlChips = document.getElementById('stageTtlChips');
  clearEl(stageTtlChips);
  const ttlOpts = [
    { ms: 180000, label: '3 分钟' },
    { ms: 300000, label: '5 分钟（默认）' },
    { ms: 600000, label: '10 分钟' },
  ];
  for (const opt of ttlOpts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (Number(gw.mediaStageTtlMs) === opt.ms ? ' active' : '');
    b.textContent = opt.label;
    b.addEventListener('click', () => runAction('gateway_settings', { mediaStageTtlMs: opt.ms }));
    stageTtlChips.appendChild(b);
  }

  const gwSummary = document.getElementById('gwPolicySummary');
  const stageLabel = gw.mediaStaging === 'all' ? '图/文件暂存' : gw.mediaStaging === 'images' ? '仅图暂存' : '直发不暂存';
  gwSummary.textContent = stageLabel + ' · 防抖 ' + Math.round((gw.debounceMs || 0) / 1000) + 's';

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
    if (editingSessionId === sess.id) {
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.maxLength = 64;
      inp.value = sess.name;
      inp.style.padding = '5px 8px';
      inp.style.fontSize = '13px';
      inp.style.width = '140px';
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn btn-sm btn-primary';
      saveBtn.textContent = '保存';
      saveBtn.addEventListener('click', () => {
        const next = (inp.value || '').trim();
        editingSessionId = null;
        if (next && next !== sess.name) runAction('rename', { sessionId: sess.id, name: next });
        else if (lastState) renderState(lastState);
      });
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-sm';
      cancelBtn.textContent = '取消';
      cancelBtn.addEventListener('click', () => {
        editingSessionId = null;
        if (lastState) renderState(lastState);
      });
      ops.append(inp, saveBtn, cancelBtn);
    } else {
      const renBtn = document.createElement('button');
      renBtn.type = 'button';
      renBtn.className = 'btn btn-sm';
      renBtn.textContent = '改名';
      renBtn.addEventListener('click', () => {
        editingSessionId = sess.id;
        if (lastState) renderState(lastState);
      });
      ops.appendChild(renBtn);
    }
    row.append(main, ops);
    sessList.appendChild(row);
  }
}

async function loadState(silent = false) {
  if (silent && editingSessionId) return;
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

document.getElementById('liveToggleBtn').addEventListener('click', () => {
  liveEnabled = !liveEnabled;
  document.getElementById('liveToggleBtn').textContent = liveEnabled ? '实时监控: 开' : '实时监控: 暂停';
  if (lastState) renderPipeline(lastState);
  else if (!liveEnabled) stopPolling();
});
document.getElementById('refreshBtn').addEventListener('click', () => loadState());
document.getElementById('logoutBtn').addEventListener('click', async () => {
  try { await api('/api/console/logout', {}); } catch {}
  isAuthed = false;
  renderAuthGate();
});
document.getElementById('toggleEventsBtn').addEventListener('click', () => {
  showEvents = !showEvents;
  if (lastState) renderPipeline(lastState);
});
document.getElementById('flushOutboxBtn').addEventListener('click', () => runAction('flush_outbox', {}));
document.getElementById('clearOutboxBtn').addEventListener('click', () => runAction('clear_outbox', {}));
document.getElementById('flushStagedBtn').addEventListener('click', () => {
  const input = document.getElementById('stagedInput');
  const text = (input.value || '').trim();
  input.value = '';
  runAction('flush_staged', { text });
});
document.getElementById('clearStagedBtn').addEventListener('click', () => runAction('clear_staged', {}));
document.getElementById('toggleAllModels').addEventListener('click', () => {
  showAllModels = !showAllModels;
  if (lastState) renderState(lastState);
});
document.getElementById('toggleAllWs').addEventListener('click', () => {
  showAllWs = !showAllWs;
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

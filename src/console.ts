// Fixed Personal Mobile Web Console (GET /console).
// Real-time Gateway Observability & Intervention Control Plane with 1st/2nd-level navigation:
// - Tab 1 (监控): 实时队列 (KPIs, staged media basket, live tasks, quick dispatch) | 事件流
// - Tab 2 (节点): 路由与节点 (route selector + Mac health) | 引擎配置 (model, effort, foldable workspaces)
// - Tab 3 (策略): 暂存与防抖 (media staging, debounce window, TTL) | 显示与维护 (view mode, outbox ops)
// - Tab 4 (会话): 新建与会话列表 (switch + inline rename)
// Zero external dependencies, zero inline style="" attributes (100% strict CSP nonce), HttpOnly cookie auth.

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
  --nav-bg:rgba(244,246,249,.92);
}
@media(prefers-color-scheme:dark){
  :root{
    --bg:#0b1120;--card:#111827;--text:#f1f5f9;--muted:#94a3b8;--border:#1f2937;
    --accent:#60a5fa;--accent-soft:#172554;--ok:#4ade80;--ok-soft:#052e16;
    --warn:#fbbf24;--warn-soft:#451a03;--danger:#f87171;--danger-soft:#450a0a;
    --nav-bg:rgba(11,17,32,.92);
  }
}
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;overflow-x:hidden;background:var(--bg);color:var(--text);font-family:-apple-system,"PingFang SC","Hiragino Sans GB",system-ui,sans-serif;font-size:15px;line-height:1.55;-webkit-font-smoothing:antialiased}
.wrap{max-width:780px;margin:0 auto;padding:14px 16px 64px}
.head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap}
.head h1{margin:0;font-size:17.5px;font-weight:800;display:flex;align-items:center;gap:8px}
.dot{width:9px;height:9px;border-radius:50%;background:var(--muted);display:inline-block;flex:none}
.dot.on{background:var(--ok);box-shadow:0 0 0 3px var(--ok-soft)}
.dot.warn{background:var(--warn)}
.dot.err{background:var(--danger)}
.dot.info{background:var(--accent)}
.head-btns{display:flex;gap:7px;flex-wrap:wrap}
.btn{border:1px solid var(--border);background:var(--card);color:var(--text);border-radius:10px;padding:7px 11px;font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap}
.btn:active{opacity:.72}
.btn-primary{background:var(--accent);border-color:var(--accent);color:#fff}
.btn-warn{background:var(--warn);border-color:var(--warn);color:#fff}
.btn-danger{background:var(--danger);border-color:var(--danger);color:#fff}
.btn-sm{padding:6px 10px;font-size:12px;border-radius:9px}

/* Sticky 1st-level & 2nd-level Navigation */
.nav-sticky{position:sticky;top:0;z-index:20;background:var(--nav-bg);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);margin:0 -16px 14px;padding:8px 16px 10px;border-bottom:1px solid var(--border)}
.nav-l1{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;background:var(--card);border:1px solid var(--border);border-radius:14px;padding:4px}
.nav-l1-btn{border:none;background:transparent;color:var(--muted);border-radius:10px;padding:8px 4px;font-size:13.5px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:5px;transition:background .15s,color .15s}
.nav-l1-btn.active{background:var(--accent);color:#fff}
.nav-pill{display:inline-flex;align-items:center;justify-content:center;min-width:17px;height:17px;padding:0 5px;border-radius:999px;font-size:10.5px;font-weight:800;background:var(--accent-soft);color:var(--accent)}
.nav-l1-btn.active .nav-pill{background:rgba(255,255,255,.24);color:#fff}
.nav-pill.warn{background:var(--warn-soft);color:var(--warn)}
.nav-l2{display:flex;gap:8px;margin-top:9px}
.nav-l2-btn{flex:1;border:1px solid var(--border);background:var(--card);color:var(--muted);border-radius:10px;padding:7px 10px;font-size:12.5px;font-weight:600;cursor:pointer;text-align:center}
.nav-l2-btn.active{border-color:var(--accent);background:var(--accent-soft);color:var(--accent);font-weight:700}

.card{background:var(--card);border:1px solid var(--border);border-radius:18px;padding:18px 16px;margin-bottom:16px;box-shadow:0 2px 14px rgba(15,23,42,.045)}
.card-title{font-size:13px;font-weight:700;color:var(--muted);letter-spacing:.2px;margin:0 0 12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.sec-block{margin-top:20px;padding-top:18px;border-top:1px solid var(--border)}
.banner{border-radius:14px;padding:14px;margin-bottom:14px;border:1px solid var(--border)}
.banner-task{background:var(--accent-soft);border-color:var(--accent)}
.banner-appr{background:var(--warn-soft);border-color:var(--warn)}
.banner-err{background:var(--danger-soft);border-color:var(--danger)}
.banner-row{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.banner-head{margin-bottom:8px}
.staged-list{margin-bottom:10px;line-height:1.65;font-size:13px;color:var(--text)}
.staged-input-row{margin-bottom:10px}
.cloud-hint{margin-bottom:14px;padding:10px 12px;border-radius:11px;background:var(--bg);border:1px solid var(--border)}
.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px}
@media(max-width:520px){.metrics{grid-template-columns:repeat(2,1fr)}}
.metric{background:var(--bg);border:1px solid var(--border);border-radius:13px;padding:11px 12px}
.metric .m-val{font-size:18px;font-weight:800;line-height:1.25}
.metric .m-lbl{font-size:12px;color:var(--muted);margin-top:2px}
.pipe-list{display:flex;flex-direction:column;gap:12px}
.pipe-item{border:1px solid var(--border);background:var(--bg);border-radius:14px;padding:14px}
.pipe-item.stuck{border-color:var(--warn);background:var(--warn-soft)}
.pipe-top{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
.badge{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:700;padding:3px 9px;border-radius:999px;background:var(--card);border:1px solid var(--border)}
.badge.ok{color:var(--ok);border-color:var(--ok)}
.badge.warn{color:var(--warn);border-color:var(--warn)}
.badge.err{color:var(--danger);border-color:var(--danger)}
.badge.info{color:var(--accent);border-color:var(--accent)}
.pipe-preview{font-size:14.5px;font-weight:600;margin:4px 0 6px;word-break:break-word}
.pipe-meta{font-size:12px;color:var(--muted);margin-bottom:12px;word-break:break-word}
.pipe-ops{display:flex;flex-wrap:wrap;gap:8px}
.outbox-ops{margin-bottom:12px}
.node-list{display:flex;flex-direction:column;gap:10px;margin-top:16px}
.node-item{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 14px;border:1px solid var(--border);border-radius:14px;background:var(--bg)}
.node-main{min-width:0;flex:1}
.node-title{font-weight:700;font-size:13.5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.node-sub{font-size:12px;color:var(--muted);margin-top:3px}
.ev-list{display:flex;flex-direction:column;gap:9px;max-height:62vh;overflow-y:auto}
.ev-row{display:flex;align-items:flex-start;gap:9px;font-size:13px;padding:9px 11px;border-radius:11px;background:var(--bg);border:1px solid var(--border)}
.ev-dot{margin-top:5px}
.ev-ts{font-family:"SF Mono",Menlo,monospace;font-size:11.5px;color:var(--muted);white-space:nowrap;flex:none;margin-top:1px}
.ev-body{flex:1;min-width:0;word-break:break-word}
.chips{display:flex;flex-wrap:wrap;gap:9px}
.chips-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.chips-grid-3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
@media(max-width:420px){.chips-grid-3{grid-template-columns:repeat(1,minmax(0,1fr))}}
.chip{border:1px solid var(--border);background:var(--bg);color:var(--text);border-radius:12px;padding:10px 13px;font-size:13.5px;font-weight:500;cursor:pointer;text-align:left;line-height:1.35}
.chip.active{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:700}
.chip.unready{opacity:.62}
.chip small{display:block;font-size:11px;opacity:.82;font-weight:400;margin-top:3px;line-height:1.3}
.sess-create-bar{margin-bottom:18px;padding-bottom:18px;border-bottom:1px solid var(--border)}
.sess-list{display:flex;flex-direction:column;gap:12px}
.sess-item{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:13px 14px;border:1px solid var(--border);border-radius:14px;background:var(--bg)}
.sess-item.active{border-color:var(--accent);background:var(--accent-soft)}
.sess-main{min-width:0;flex:1;cursor:pointer}
.sess-name{font-weight:700;font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sess-sub{font-size:12px;color:var(--muted);margin-top:3px}
.sess-ops{display:flex;gap:7px;flex:none;align-items:center}
.sess-rename-input{width:136px;padding:6px 9px;font-size:16px;border:1px solid var(--border);background:var(--card);color:var(--text);border-radius:9px}
.row{display:flex;gap:10px;align-items:stretch}
input[type="text"],input[type="password"]{flex:1;min-width:0;border:1px solid var(--border);background:var(--bg);color:var(--text);border-radius:12px;padding:10px 13px;font:inherit;font-size:16px}
.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#0f172a;color:#fff;padding:10px 18px;border-radius:999px;font-size:13.5px;z-index:50;box-shadow:0 6px 20px rgba(0,0,0,.24);max-width:90vw;text-align:center}
body.sheet-peek .toast{bottom:calc(98px + env(safe-area-inset-bottom))}
.muted{color:var(--muted);font-size:12.5px}
.link-btn{display:inline-block;text-decoration:none;background:var(--warn);color:#fff;font-weight:700;font-size:13px;padding:6px 12px;border-radius:9px}
.auth-box{max-width:440px;margin:48px auto}
.auth-title{margin:0 0 8px;font-size:20px}
.auth-box p{color:var(--muted);font-size:14px;margin:8px 0 14px}
.auth-err{color:var(--danger);margin-top:10px}
.summary-box{padding:12px 14px;border-radius:12px;background:var(--bg);border:1px solid var(--border);font-size:13px;line-height:1.6;color:var(--muted)}

/* Bottom Sheet Drawer: iOS 3-Detent Draggable Sheet (92dvh Full <-> 62dvh Mid <-> Peek Dock <-> Dismiss) */
body.sheet-open{overflow:hidden;touch-action:none}
body.sheet-peek .wrap{padding-bottom:112px}
.sheet-backdrop{position:fixed;inset:0;z-index:40;background:rgba(15,23,42,.48);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);transition:opacity .22s ease;animation:fadeIn .18s ease-out}
.sheet-backdrop[hidden]{display:none}
.sheet-backdrop.dragging{transition:none!important;animation:none!important}
.sheet-panel{position:fixed;left:0;right:0;bottom:0;margin:0 auto;z-index:41;width:100%;max-width:760px;height:92vh;height:92dvh;max-height:95dvh;background:var(--card);border-radius:22px 22px 0 0;border-top:1px solid var(--border);box-shadow:0 -12px 36px rgba(15,23,42,.22);display:flex;flex-direction:column;overflow:hidden;will-change:transform,height;transition:transform .28s cubic-bezier(.22,1,.36,1),height .28s cubic-bezier(.22,1,.36,1);animation:slideUp .22s cubic-bezier(.22,1,.36,1)}
.sheet-panel[hidden]{display:none}
.sheet-panel.detent-mid{height:62vh;height:62dvh}
.sheet-panel.detent-peek{height:calc(82px + env(safe-area-inset-bottom));box-shadow:0 -8px 26px rgba(15,23,42,.18);border-top-color:var(--accent)}
.sheet-panel.dragging{transition:none!important;animation:none!important}
.sheet-panel.dragging .sheet-iframe{pointer-events:none}
@keyframes fadeIn{from{opacity:0}to{opacity:1}}
@keyframes slideUp{from{transform:translateY(48px)}to{transform:translateY(0)}}
.sheet-handle-bar{display:flex;justify-content:center;padding:12px 0 6px;cursor:grab;flex:none;touch-action:none}
.sheet-handle{width:44px;height:5px;border-radius:999px;background:var(--border)}
.sheet-panel.detent-peek .sheet-handle{background:var(--accent);opacity:.55}
.sheet-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 16px 12px;border-bottom:1px solid var(--border);flex:none;touch-action:none}
.sheet-head-main{min-width:0;flex:1}
.sheet-push-title-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 16px 10px;border-bottom:1px solid var(--border);flex:none;touch-action:none}
.sheet-push-title-text{min-width:0;flex:1;text-align:center;font-size:13.5px;font-weight:700;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sheet-peek-ops{display:none;align-items:center;gap:6px;flex:none}
.sheet-peek-hint{display:none;font-size:11.5px;color:var(--accent);font-weight:600;margin-top:2px}
.sheet-panel.detent-peek .sheet-peek-ops{display:flex}
.sheet-panel.detent-peek .sheet-peek-hint{display:block}
.sheet-panel.detent-peek .detail-meta{display:none}
.sheet-panel.detent-peek .detail-title{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sheet-panel.detent-peek .sheet-push-title-text{text-align:left;color:var(--text);font-size:15px}
.sheet-panel.detent-peek .sheet-head,.sheet-panel.detent-peek .sheet-push-title-bar{border-bottom-color:transparent;padding-bottom:calc(10px + env(safe-area-inset-bottom));cursor:pointer}
.sheet-view{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden}
.sheet-iframe{flex:1;width:100%;border:0;background:var(--bg)}
.sheet-body{flex:1;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:14px 16px 20px}
.sheet-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px calc(12px + env(safe-area-inset-bottom));border-top:1px solid var(--border);background:var(--card);flex:none;flex-wrap:wrap}
.sheet-foot-group{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.sess-head-right{display:flex;align-items:center;gap:8px}
.detail-title{font-size:16px;font-weight:800;line-height:1.3}
.detail-meta{font-size:12px;color:var(--muted);margin-top:3px}
.detail-ops{display:flex;gap:7px;flex-wrap:wrap}
.detail-summary{margin-bottom:16px;padding:12px 14px;border-radius:13px;background:var(--accent-soft);border:1px solid var(--accent);font-size:13px;line-height:1.6}
.detail-summary-lbl{font-weight:700;font-size:12px;color:var(--accent);margin-bottom:4px}
.detail-more-wrap{text-align:center;margin-bottom:14px}
.turn-list{display:flex;flex-direction:column;gap:12px}
.turn-divider{display:flex;align-items:center;gap:8px;margin-top:6px}
.turn-divider::before,.turn-divider::after{content:"";flex:1;height:1px;background:var(--border)}
.turn-tag{font-size:11.5px;font-weight:700;color:var(--muted);padding:2px 10px;border-radius:999px;background:var(--bg);border:1px solid var(--border)}
.msg-card{border:1px solid var(--border);border-radius:14px;padding:12px 14px;background:var(--bg);transition:box-shadow .25s,border-color .25s}
.msg-card.msg-user{background:var(--accent-soft);border-color:rgba(37,99,235,.28)}
.msg-card.msg-assistant{background:var(--card)}
.msg-card.highlight{border-color:var(--warn);box-shadow:0 0 0 3px var(--warn-soft)}
.msg-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap}
.msg-role{font-size:12px;font-weight:800}
.msg-role.user{color:var(--accent)}
.msg-role.assistant{color:var(--ok)}
.msg-time{font-family:"SF Mono",Menlo,monospace;font-size:11.5px;color:var(--muted)}
.msg-body{font-size:14px;line-height:1.62;white-space:pre-wrap;word-break:break-word}
.msg-link{color:var(--accent);text-decoration:underline;text-underline-offset:2px;word-break:break-all}
a.btn{text-decoration:none;display:inline-flex;align-items:center}
.msg-foot{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;padding-top:8px;border-top:1px dashed var(--border)}
.search-bar{margin-bottom:12px}
.search-hist{margin-bottom:14px;padding:10px 12px;border-radius:12px;background:var(--bg);border:1px solid var(--border)}
.search-hist-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px}
.search-hist-lbl{font-size:12px;font-weight:700;color:var(--muted)}
.search-hist-clear{border:none;background:transparent;color:var(--muted);font-size:12px;font-weight:600;cursor:pointer;padding:2px 4px}
.search-hist-clear:active{opacity:.65}
.search-hist-chips{display:flex;flex-wrap:wrap;gap:7px}
.hist-chip{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--border);background:var(--card);border-radius:999px;padding:4px 6px 4px 11px;font-size:12.5px}
.hist-chip-q{border:none;background:transparent;color:var(--text);font:inherit;font-weight:500;cursor:pointer;padding:0}
.hist-chip-del{border:none;background:transparent;color:var(--muted);font-size:13px;line-height:1;cursor:pointer;padding:0 3px}
.search-filters{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px;padding-bottom:14px;border-bottom:1px solid var(--border)}
.filter-pill{border:1px solid var(--border);background:var(--bg);color:var(--muted);border-radius:999px;padding:5px 12px;font-size:12.5px;font-weight:600;cursor:pointer}
.filter-pill.active{background:var(--accent);border-color:var(--accent);color:#fff}
.search-results{display:flex;flex-direction:column;gap:11px}
.search-hit{border:1px solid var(--border);border-radius:14px;padding:13px 14px;background:var(--bg);cursor:pointer;text-align:left;width:100%;color:var(--text);font:inherit}
.search-hit:active{opacity:.78}
.search-hit-top{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
.search-hit-badges{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.search-hit-snip{font-size:13.5px;line-height:1.58;word-break:break-word;color:var(--text)}
mark.hl{background:var(--warn-soft);color:var(--text);padding:0 3px;border-radius:4px;font-weight:700}
</style>
</head>
<body>
<div class="wrap">
  <div id="authView" class="card auth-box" hidden>
    <h1 class="auth-title">Weixin Agent Gateway 控制台</h1>
    <p>推荐在微信里发送 <strong>/console</strong> 直接点开免密登录（30 天有效）；或在此输入控制台口令 / 令牌解锁：</p>
    <div class="row">
      <input type="password" id="unlockInput" placeholder="输入口令或令牌" autocomplete="off">
      <button type="button" class="btn btn-primary" id="unlockBtn">解锁</button>
    </div>
    <p id="authErr" class="auth-err"></p>
  </div>

  <div id="appView" hidden>
    <div class="head">
      <h1><span class="dot" id="connDot"></span>网关实时控制台</h1>
      <div class="head-btns">
        <button type="button" class="btn" id="liveToggleBtn">实时: 开</button>
        <button type="button" class="btn" id="refreshBtn">刷新</button>
        <button type="button" class="btn" id="logoutBtn">退出</button>
      </div>
    </div>

    <div class="nav-sticky">
      <div class="nav-l1" id="navL1">
        <button type="button" class="nav-l1-btn active" data-tab="monitor"><span>监控</span><span class="nav-pill" id="badgeMonitor" hidden>0</span></button>
        <button type="button" class="nav-l1-btn" data-tab="nodes"><span>节点</span><span class="nav-pill" id="badgeNodes" hidden>0</span></button>
        <button type="button" class="nav-l1-btn" data-tab="policy"><span>策略</span></button>
        <button type="button" class="nav-l1-btn" data-tab="sessions"><span>会话</span><span class="nav-pill" id="badgeSessions" hidden>0</span></button>
      </div>
      <div class="nav-l2" id="navL2"></div>
    </div>

    <div id="approvalsHost"></div>
    <div id="errorHost"></div>

    <!-- TAB 1: 监控 -->
    <section id="panel-monitor-queue" class="tab-panel">
      <div class="card">
        <div class="card-title">
          <span>📡 网关实时进度与人工干预</span>
          <span class="muted" id="pollHint">等待数据…</span>
        </div>
        <div class="metrics" id="metricsHost"></div>
        <div id="outboxOpsRow" class="pipe-ops outbox-ops" hidden>
          <button type="button" class="btn btn-sm btn-primary" id="flushOutboxBtn">↻ 立即重试投递队列</button>
          <button type="button" class="btn btn-sm btn-danger" id="clearOutboxBtn">🗑 清空待投递队列</button>
        </div>
        <div id="stagedBox" class="banner banner-task" hidden>
          <div class="banner-row banner-head">
            <strong id="stagedTitle">📎 暂存附件篮</strong>
            <span class="muted" id="stagedMeta"></span>
          </div>
          <div id="stagedList" class="staged-list"></div>
          <div class="row staged-input-row">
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
        <div class="card-title"><span>⚡ 快捷派发任务（结果自动发回微信）</span><span class="muted" id="routeHint"></span></div>
        <div class="row">
          <input type="text" id="dispatchInput" maxlength="2000" placeholder="直接在这里给当前 Agent 发任务…">
          <button type="button" class="btn btn-primary" id="dispatchBtn">发送</button>
        </div>
      </div>
    </section>

    <section id="panel-monitor-events" class="tab-panel" hidden>
      <div class="card">
        <div class="card-title">
          <span>🧾 网关实时事件流</span>
          <span class="muted" id="eventsCountHint"></span>
        </div>
        <div class="ev-list" id="eventsHost"></div>
      </div>
    </section>

    <!-- TAB 2: 节点 -->
    <section id="panel-nodes-routes" class="tab-panel" hidden>
      <div class="card">
        <div class="card-title"><span>🧭 路由切换与在线节点健康</span><span class="muted" id="workerCount"></span></div>
        <div class="chips" id="routeChips"></div>
        <div class="node-list" id="nodeHealthList"></div>
      </div>
    </section>

    <section id="panel-nodes-engine" class="tab-panel" hidden>
      <div class="card" id="localConfigCard">
        <div id="cloudAgentHint" class="muted cloud-hint" hidden></div>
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
      </div>
    </section>

    <!-- TAB 3: 策略 -->
    <section id="panel-policy-staging" class="tab-panel" hidden>
      <div class="card" id="gwPolicyCard">
        <div class="card-title">
          <span>⚙️ 附件暂存与消息防抖策略</span>
          <span class="muted" id="gwPolicySummary"></span>
        </div>
        <div>
          <div class="card-title"><span>纯图片/文件暂存模式（解决微信不能图文同发）</span></div>
          <div class="chips-grid-3" id="stagingModeChips"></div>
        </div>
        <div class="sec-block">
          <div class="card-title"><span>消息合并防抖窗口（连发消息 / 大图上传等待合并）</span></div>
          <div class="chips-grid-2" id="debounceChips"></div>
        </div>
        <div id="stageTtlSection" class="sec-block">
          <div class="card-title"><span>暂存篮有效期</span></div>
          <div class="chips-grid-3" id="stageTtlChips"></div>
        </div>
        <div class="sec-block">
          <div class="summary-box" id="gwPolicyExplain"></div>
        </div>
      </div>
    </section>

    <section id="panel-policy-display" class="tab-panel" hidden>
      <div class="card">
        <div class="card-title"><span>📖 微信回复显示模式</span></div>
        <div class="chips-grid-3" id="viewChips"></div>
        <div class="sec-block">
          <div class="card-title"><span>🛠️ 队列与暂存快捷维护</span></div>
          <div class="pipe-ops">
            <button type="button" class="btn btn-sm btn-primary" id="policyFlushOutboxBtn">↻ 重试待投递队列</button>
            <button type="button" class="btn btn-sm btn-danger" id="policyClearOutboxBtn">🗑 清空待投递队列</button>
            <button type="button" class="btn btn-sm btn-warn" id="policyClearStagedBtn">🧹 清空暂存附件篮</button>
          </div>
        </div>
      </div>
    </section>

    <!-- TAB 4: 会话（仅 2 个并列二级页：全部会话 | 全局检索；对话详情以底部抽屉弹出） -->
    <section id="panel-sessions-list" class="tab-panel" hidden>
      <div class="card">
        <div class="card-title">
          <span>💬 会话管理</span>
          <div class="sess-head-right">
            <span class="muted" id="sessCountHint"></span>
            <button type="button" class="btn btn-sm" id="sessSortBtn">⇅ 最近活跃</button>
          </div>
        </div>
        <div class="row sess-create-bar">
          <input type="text" id="newSessInput" maxlength="64" placeholder="新会话名称（可留空自动命名）">
          <button type="button" class="btn btn-primary" id="newSessBtn">+ 新建</button>
        </div>
        <div class="sess-list" id="sessList"></div>
      </div>
    </section>

    <section id="panel-sessions-search" class="tab-panel" hidden>
      <div class="card">
        <div class="card-title"><span>🔍 全局对话检索（FTS5 中文全文）</span><span class="muted" id="searchCountHint"></span></div>
        <div class="row search-bar">
          <input type="text" id="searchInput" maxlength="100" placeholder="输入关键词搜索所有历史会话，如：腾讯、水印、像素…">
          <button type="button" class="btn btn-primary" id="searchBtn">搜索</button>
        </div>
        <div id="searchHistoryBox" class="search-hist" hidden>
          <div class="search-hist-head">
            <span class="search-hist-lbl">🕒 历史搜索</span>
            <button type="button" class="search-hist-clear" id="clearSearchHistBtn">🗑 清空历史</button>
          </div>
          <div class="search-hist-chips" id="searchHistoryChips"></div>
        </div>
        <div class="search-filters" id="searchFilters">
          <button type="button" class="filter-pill active" data-role="">全部消息</button>
          <button type="button" class="filter-pill" data-role="user">只看我说</button>
          <button type="button" class="filter-pill" data-role="assistant">只看回复</button>
          <button type="button" class="filter-pill" id="searchScopeBtn">范围：全部会话</button>
        </div>
        <div class="search-results" id="searchResults">
          <div class="muted">输入关键词后点搜索，命中结果会以底部抽屉打开对应会话并精准定位那一轮。</div>
        </div>
      </div>
    </section>
  </div>
</div>

<!-- Bottom Sheet Drawer: Decoupled Backdrop + Bottom-Anchored Multi-Detent Sheet -->
<div id="detailBackdrop" class="sheet-backdrop" hidden></div>
<div id="detailSheet" class="sheet-panel" role="dialog" aria-modal="true" aria-labelledby="detailTitle" hidden>
  <div id="sheetHandleBar" class="sheet-handle-bar" title="拖动调节高度或下滑关闭"><div class="sheet-handle"></div></div>
    <div id="sheetConvoView" class="sheet-view">
      <div class="sheet-head" id="sheetConvoHead">
        <div class="sheet-head-main">
          <div class="detail-title" id="detailTitle">对话详情</div>
          <div class="detail-meta" id="detailMeta"></div>
          <div class="sheet-peek-hint">已暂留 · 上拉恢复 · 下滑关闭</div>
        </div>
        <div class="sheet-peek-ops">
          <button type="button" class="btn btn-sm btn-primary" id="sheetConvoExpandBtn">↑ 展开</button>
          <button type="button" class="btn btn-sm" id="sheetConvoPeekCloseBtn" aria-label="彻底关闭">✕</button>
        </div>
      </div>
      <div id="detailSheetBody" class="sheet-body">
        <div id="detailSummaryBox" class="detail-summary" hidden>
          <div class="detail-summary-lbl">📝 跨端滚动记忆摘要</div>
          <div id="detailSummaryText"></div>
        </div>
        <div id="detailMoreWrap" class="detail-more-wrap" hidden>
          <button type="button" class="btn btn-sm" id="detailLoadMoreBtn">↑ 加载更早消息</button>
        </div>
        <div class="turn-list" id="detailTurnList">
          <div class="muted">正在加载对话记录…</div>
        </div>
      </div>
      <div class="sheet-foot">
        <div class="sheet-foot-group">
          <button type="button" class="btn btn-sm" id="detailSortBtn">⇅ 最新在前</button>
          <button type="button" class="btn btn-sm" id="detailCopyMdBtn">复制 MD</button>
          <button type="button" class="btn btn-sm btn-primary" id="detailActivateBtn" hidden>切为当前</button>
          <button type="button" class="btn btn-sm" id="detailRefreshBtn">刷新</button>
        </div>
        <button type="button" class="btn btn-sm" id="detailCloseBtn" aria-label="关闭">关闭 ✕</button>
      </div>
    </div>
    <div id="sheetReaderView" class="sheet-view" hidden>
      <div class="sheet-push-title-bar" id="sheetPushHead">
        <div class="sheet-head-main">
          <div class="sheet-push-title-text" id="sheetPushTitle">📖 完整阅览页</div>
          <div class="sheet-peek-hint">已暂留 · 上拉恢复 · 下滑关闭</div>
        </div>
        <div class="sheet-peek-ops">
          <button type="button" class="btn btn-sm btn-primary" id="sheetReaderExpandBtn">↑ 展开</button>
          <button type="button" class="btn btn-sm" id="sheetReaderPeekCloseBtn" aria-label="彻底关闭">✕</button>
        </div>
      </div>
      <iframe id="sheetFrame" class="sheet-iframe" title="阅览页"></iframe>
      <div class="sheet-foot">
        <button type="button" class="btn btn-sm btn-primary" id="sheetBackBtn">← 返回对话</button>
        <div class="sheet-foot-group">
          <a class="btn btn-sm" id="sheetExtLink" href="#" target="_blank" rel="noopener noreferrer">↗ 独立页</a>
          <button type="button" class="btn btn-sm" id="sheetReaderCloseBtn" aria-label="关闭">关闭 ✕</button>
        </div>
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

const NAV_SCHEMA = {
  monitor: [
    { id: 'queue', label: '实时队列', panel: 'panel-monitor-queue' },
    { id: 'events', label: '事件流', panel: 'panel-monitor-events' },
  ],
  nodes: [
    { id: 'routes', label: '路由与节点', panel: 'panel-nodes-routes' },
    { id: 'engine', label: '引擎配置', panel: 'panel-nodes-engine' },
  ],
  policy: [
    { id: 'staging', label: '暂存与防抖', panel: 'panel-policy-staging' },
    { id: 'display', label: '显示与维护', panel: 'panel-policy-display' },
  ],
  sessions: [
    { id: 'list', label: '全部会话', panel: 'panel-sessions-list' },
    { id: 'search', label: '全局检索', panel: 'panel-sessions-search' },
  ],
};

let activeTab = 'monitor';
let activeSub = { monitor: 'queue', nodes: 'routes', policy: 'staging', sessions: 'list' };
try {
  const savedTab = sessionStorage.getItem('wx_console_tab');
  if (savedTab && NAV_SCHEMA[savedTab]) activeTab = savedTab;
  const savedSub = JSON.parse(sessionStorage.getItem('wx_console_sub') || '{}');
  if (savedSub && typeof savedSub === 'object') activeSub = { ...activeSub, ...savedSub };
} catch {}

const authView = document.getElementById('authView');
const appView = document.getElementById('appView');
const authErr = document.getElementById('authErr');
const unlockInput = document.getElementById('unlockInput');
const unlockBtn = document.getElementById('unlockBtn');
const toastEl = document.getElementById('toast');
let toastTimer = null;
let showAllModels = false;
let showAllWs = false;
let liveEnabled = true;
let pollTimer = null;
let pollIntervalMs = 0;
let lastState = null;
let editingSessionId = null;
let detailSessionId = '';
let detailData = null;
let detailHighlightId = 0;
let searchRole = '';
let searchCurrentOnly = false;
let lastSearchQuery = '';
let detailOrder = 'desc';
let sessSort = 'recent';
let searchHistory = [];
try {
  const savedOrder = localStorage.getItem('wx_detail_order');
  if (savedOrder === 'asc' || savedOrder === 'desc') detailOrder = savedOrder;
  const savedSessSort = localStorage.getItem('wx_sess_sort');
  if (savedSessSort === 'recent' || savedSessSort === 'messages' || savedSessSort === 'name') sessSort = savedSessSort;
  const savedHist = JSON.parse(localStorage.getItem('wx_search_history') || '[]');
  if (Array.isArray(savedHist)) {
    searchHistory = savedHist.filter((x) => typeof x === 'string' && x.trim()).slice(0, 12);
  }
} catch {}

function saveSearchHistory() {
  try { localStorage.setItem('wx_search_history', JSON.stringify(searchHistory.slice(0, 12))); } catch {}
}

function recordSearchHistory(term) {
  const clean = String(term || '').trim().slice(0, 60);
  if (!clean) return;
  searchHistory = [clean, ...searchHistory.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 12);
  saveSearchHistory();
  renderSearchHistory();
}

function renderSearchHistory() {
  const box = document.getElementById('searchHistoryBox');
  const host = document.getElementById('searchHistoryChips');
  if (!box || !host) return;
  clearEl(host);
  box.hidden = searchHistory.length === 0;
  for (const term of searchHistory) {
    const wrap = document.createElement('span');
    wrap.className = 'hist-chip';
    const qBtn = document.createElement('button');
    qBtn.type = 'button';
    qBtn.className = 'hist-chip-q';
    qBtn.textContent = term;
    qBtn.addEventListener('click', () => {
      document.getElementById('searchInput').value = term;
      runConversationSearch();
    });
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'hist-chip-del';
    delBtn.setAttribute('aria-label', '删除');
    delBtn.textContent = '×';
    delBtn.addEventListener('click', () => {
      searchHistory = searchHistory.filter((x) => x !== term);
      saveSearchHistory();
      renderSearchHistory();
    });
    wrap.append(qBtn, delBtn);
    host.appendChild(wrap);
  }
}

function clearEl(el) { while (el.firstChild) el.removeChild(el.firstChild); }

function renderNav() {
  for (const btn of document.querySelectorAll('#navL1 .nav-l1-btn')) {
    btn.classList.toggle('active', btn.dataset.tab === activeTab);
  }
  const subs = NAV_SCHEMA[activeTab] || [];
  const curSub = subs.some((x) => x.id === activeSub[activeTab]) ? activeSub[activeTab] : subs[0]?.id;
  activeSub[activeTab] = curSub;

  const navL2 = document.getElementById('navL2');
  clearEl(navL2);
  navL2.hidden = subs.length <= 1;
  for (const sub of subs) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nav-l2-btn' + (sub.id === curSub ? ' active' : '');
    b.textContent = sub.label;
    b.addEventListener('click', () => {
      activeSub[activeTab] = sub.id;
      try { sessionStorage.setItem('wx_console_sub', JSON.stringify(activeSub)); } catch {}
      renderNav();
    });
    navL2.appendChild(b);
  }

  const targetPanel = subs.find((x) => x.id === curSub)?.panel || '';
  for (const panel of document.querySelectorAll('.tab-panel')) {
    panel.hidden = panel.id !== targetPanel;
  }
}

for (const btn of document.querySelectorAll('#navL1 .nav-l1-btn')) {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    if (!tab || !NAV_SCHEMA[tab]) return;
    activeTab = tab;
    try { sessionStorage.setItem('wx_console_tab', activeTab); } catch {}
    renderNav();
  });
}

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

function fmtBjDateTime(ms) {
  const d = new Date((ms || Date.now()) + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
}

function appendHighlightedText(parent, text, query) {
  const raw = String(text || '');
  const terms = String(query || '').trim().split(/\\s+/).filter(Boolean).slice(0, 6);
  if (!terms.length) {
    parent.textContent = raw;
    return;
  }
  const metaChars = '.*+?^$|()[]\\\\{}';
  const escaped = terms.map((t) => Array.from(t).map((ch) => (metaChars.includes(ch) ? '\\\\' + ch : ch)).join(''));
  const re = new RegExp('(' + escaped.join('|') + ')', 'gi');
  const parts = raw.split(re);
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg) continue;
    if (i % 2 === 1) {
      const m = document.createElement('mark');
      m.className = 'hl';
      m.textContent = seg;
      parent.appendChild(m);
    } else {
      parent.appendChild(document.createTextNode(seg));
    }
  }
}

function appendRichText(parent, text, query) {
  const raw = String(text || '');
  const urlRe = /(https?:\\/\\/[^\\s<>"'）)】]+)/gi;
  let lastIdx = 0;
  let match;
  while ((match = urlRe.exec(raw)) !== null) {
    if (match.index > lastIdx) {
      const before = raw.slice(lastIdx, match.index);
      if (query) appendHighlightedText(parent, before, query);
      else parent.appendChild(document.createTextNode(before));
    }
    let urlStr = match[0];
    let trailing = '';
    while (urlStr.length > 8 && /[.,;:!?。，；！？]$/.test(urlStr)) {
      trailing = urlStr.slice(-1) + trailing;
      urlStr = urlStr.slice(0, -1);
    }
    const a = document.createElement('a');
    a.className = 'msg-link';
    a.href = urlStr;
    a.rel = 'noopener noreferrer';
    const embedMatch = /^https?:\\/\\/[^/]+(\\/(?:r|a)\\/[A-Za-z0-9_-]{32,64})(?:\\?.*)?$/i.exec(urlStr);
    if (embedMatch && urlStr.startsWith(window.location.origin + '/')) {
      const embedPath = embedMatch[1];
      const embedLabel = embedPath.startsWith('/a/') ? '⚠️ Diff 审批' : '📖 完整阅览页';
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        pushSheetEmbed(embedPath, embedLabel, false);
      });
    } else if (!urlStr.startsWith(window.location.origin + '/')) {
      a.target = '_blank';
    }
    a.textContent = urlStr;
    parent.appendChild(a);
    if (trailing) parent.appendChild(document.createTextNode(trailing));
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < raw.length) {
    const rest = raw.slice(lastIdx);
    if (query) appendHighlightedText(parent, rest, query);
    else parent.appendChild(document.createTextNode(rest));
  }
}

function buildSearchSnippet(content, query) {
  const clean = String(content || '').replace(/\\s+/g, ' ').trim();
  if (clean.length <= 160) return clean;
  const firstTerm = String(query || '').trim().split(/\\s+/).filter(Boolean)[0] || '';
  const idx = firstTerm ? clean.toLowerCase().indexOf(firstTerm.toLowerCase()) : -1;
  if (idx < 0) return clean.slice(0, 160) + '…';
  const start = Math.max(0, idx - 48);
  const end = Math.min(clean.length, start + 160);
  return (start > 0 ? '…' : '') + clean.slice(start, end) + (end < clean.length ? '…' : '');
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      toast('已复制到剪贴板');
      return;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    toast('已复制到剪贴板');
  } catch {
    toast('复制失败，请长按手动选择');
  }
}

function renderSessionDetail() {
  const listEl = document.getElementById('detailTurnList');
  const titleEl = document.getElementById('detailTitle');
  const metaEl = document.getElementById('detailMeta');
  const actBtn = document.getElementById('detailActivateBtn');
  const sumBox = document.getElementById('detailSummaryBox');
  const sumText = document.getElementById('detailSummaryText');
  const moreWrap = document.getElementById('detailMoreWrap');

  clearEl(listEl);
  if (!detailData || !detailData.session) {
    titleEl.textContent = '对话详情';
    metaEl.textContent = '';
    actBtn.hidden = true;
    sumBox.hidden = true;
    moreWrap.hidden = true;
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '请先在「全部会话」里点一个会话的「查看」。';
    listEl.appendChild(empty);
    return;
  }

  const sess = detailData.session;
  titleEl.textContent = sess.name;
  metaEl.textContent = (sess.target || lastState?.defaultTargetName || 'grok') + ' · 共 ' + (detailData.totalTurns || 0) + ' 轮 · ' + (detailData.totalEntries || 0) + ' 条记录';
  actBtn.hidden = Boolean(lastState?.activeSession && lastState.activeSession.id === sess.id);

  if (sess.summary && sess.summary.trim()) {
    sumBox.hidden = false;
    sumText.textContent = sess.summary.trim();
  } else {
    sumBox.hidden = true;
  }
  moreWrap.hidden = !detailData.hasMore;

  const entries = detailData.entries || [];
  const sortBtn = document.getElementById('detailSortBtn');
  if (sortBtn) sortBtn.textContent = detailOrder === 'desc' ? '⇅ 最新在前' : '⇅ 时间正序';
  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '该会话暂无对话记录。';
    listEl.appendChild(empty);
    return;
  }

  // Group entries by turnNumber so within each turn User stays above Assistant even in newest-first order
  const turnGroups = [];
  for (const e of entries) {
    const lastGrp = turnGroups[turnGroups.length - 1];
    if (lastGrp && lastGrp.turnNumber === e.turnNumber) lastGrp.items.push(e);
    else turnGroups.push({ turnNumber: e.turnNumber, items: [e] });
  }
  const orderedGroups = detailOrder === 'desc' ? [...turnGroups].reverse() : turnGroups;

  let targetCard = null;
  for (const grp of orderedGroups) {
    const div = document.createElement('div');
    div.className = 'turn-divider';
    const tag = document.createElement('span');
    tag.className = 'turn-tag';
    tag.textContent = '第 ' + grp.turnNumber + ' 轮';
    div.appendChild(tag);
    listEl.appendChild(div);

    for (const e of grp.items) {
      const card = document.createElement('div');
      card.id = 'entry-' + e.id;
      const isUser = e.role === 'user';
      card.className = 'msg-card ' + (isUser ? 'msg-user' : 'msg-assistant') + (e.id === detailHighlightId ? ' highlight' : '');
      if (e.id === detailHighlightId) targetCard = card;

      const head = document.createElement('div');
      head.className = 'msg-head';
      const roleEl = document.createElement('span');
      roleEl.className = 'msg-role ' + (isUser ? 'user' : 'assistant');
      roleEl.textContent = isUser ? '我' : (e.role === 'assistant' ? 'AI 回复' : '系统');
      const timeEl = document.createElement('span');
      timeEl.className = 'msg-time';
      timeEl.textContent = fmtBjDateTime(e.created_at);
      head.append(roleEl, timeEl);

      const body = document.createElement('div');
      body.className = 'msg-body';
      const fullText = String(e.content || '');
      const isLong = fullText.length > 420 && e.id !== detailHighlightId;
      let expanded = !isLong;
      const renderBodyText = () => {
        clearEl(body);
        const shown = expanded ? fullText : fullText.slice(0, 420) + '…';
        appendRichText(body, shown, e.id === detailHighlightId ? lastSearchQuery : '');
      };
      renderBodyText();

      const foot = document.createElement('div');
      foot.className = 'msg-foot';
      if (isLong) {
        const expBtn = document.createElement('button');
        expBtn.type = 'button';
        expBtn.className = 'btn btn-sm';
        expBtn.textContent = '展开全文 (' + fullText.length + ' 字)';
        expBtn.addEventListener('click', () => {
          expanded = !expanded;
          expBtn.textContent = expanded ? '收起' : '展开全文 (' + fullText.length + ' 字)';
          renderBodyText();
        });
        foot.appendChild(expBtn);
      }
      const readerTok = e.readerToken || ((/\\/r\\/([A-Za-z0-9_-]{32,64})/.exec(fullText) || [])[1] || '');
      if (readerTok) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-sm btn-primary';
        btn.textContent = '📖 完整阅览页';
        btn.addEventListener('click', () => pushSheetEmbed('/r/' + encodeURIComponent(readerTok), '📖 完整阅览页', false));
        foot.appendChild(btn);
      }
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn-sm';
      copyBtn.textContent = '复制';
      copyBtn.addEventListener('click', () => copyTextToClipboard(fullText));
      foot.appendChild(copyBtn);

      card.append(head, body, foot);
      listEl.appendChild(card);
    }
  }

  if (targetCard) {
    setTimeout(() => {
      try { targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch {}
    }, 80);
  } else if (!detailPreserveScroll) {
    setTimeout(() => {
      const bodyEl = document.getElementById('detailSheetBody');
      if (bodyEl) bodyEl.scrollTop = detailOrder === 'desc' ? 0 : bodyEl.scrollHeight;
    }, 40);
  }
}

let detailPreserveScroll = false;

async function loadSessionDetail(sessionId, opts = {}) {
  const sid = sessionId || detailSessionId || lastState?.activeSession?.id || '';
  if (!sid) return;
  detailSessionId = sid;
  detailPreserveScroll = Boolean(opts.prepend);
  if (opts.highlightId !== undefined) detailHighlightId = opts.highlightId;
  const qs = new URLSearchParams({ sessionId: sid, limit: '60' });
  if (opts.beforeId) qs.set('beforeId', String(opts.beforeId));
  if (opts.aroundId) qs.set('aroundId', String(opts.aroundId));
  const data = await api('/api/console/session?' + qs.toString());
  if (opts.prepend && detailData && detailData.session?.id === sid) {
    const existingIds = new Set((detailData.entries || []).map((x) => x.id));
    const older = (data.entries || []).filter((x) => !existingIds.has(x.id));
    detailData = {
      ...data,
      entries: [...older, ...(detailData.entries || [])],
    };
  } else {
    detailData = data;
  }
  renderSessionDetail();
}

let sheetEmbedDirect = false;
let savedConvoScrollTop = 0;

function pushSheetEmbed(embedPath, label, direct = false) {
  sheetEmbedDirect = Boolean(direct);
  const backdrop = document.getElementById('detailBackdrop');
  const sheet = document.getElementById('detailSheet');
  const convoView = document.getElementById('sheetConvoView');
  const readerView = document.getElementById('sheetReaderView');
  const bodyEl = document.getElementById('detailSheetBody');
  if (!direct && bodyEl && !convoView.hidden) {
    savedConvoScrollTop = bodyEl.scrollTop;
  }
  document.getElementById('sheetBackBtn').textContent = direct ? '← 返回控制台' : '← 返回对话';
  document.getElementById('sheetPushTitle').textContent = label || '📖 完整阅览页';
  document.getElementById('sheetExtLink').href = embedPath;
  document.getElementById('sheetFrame').src = embedPath;
  convoView.hidden = true;
  readerView.hidden = false;
  setSheetDetent('full');
  backdrop.hidden = false;
  if (sheet) sheet.hidden = false;
  document.body.classList.add('sheet-open');
}

function popSheetEmbed() {
  const convoView = document.getElementById('sheetConvoView');
  const readerView = document.getElementById('sheetReaderView');
  const frame = document.getElementById('sheetFrame');
  frame.src = 'about:blank';
  if (sheetEmbedDirect) {
    closeDetailSheet();
    loadState(true).catch(() => {});
    return;
  }
  readerView.hidden = true;
  convoView.hidden = false;
  const bodyEl = document.getElementById('detailSheetBody');
  if (bodyEl) bodyEl.scrollTop = savedConvoScrollTop;
}

let sheetDetent = 'full';
let lastExpandedDetent = 'full';
let suppressHandleClickUntil = 0;

function setSheetDetent(detent) {
  sheetDetent = detent === 'peek' ? 'peek' : detent === 'mid' ? 'mid' : 'full';
  if (sheetDetent !== 'peek') lastExpandedDetent = sheetDetent;
  const sheet = document.getElementById('detailSheet');
  const backdrop = document.getElementById('detailBackdrop');
  if (sheet) {
    sheet.classList.toggle('detent-mid', sheetDetent === 'mid');
    sheet.classList.toggle('detent-peek', sheetDetent === 'peek');
    sheet.style.height = '';
    sheet.style.transform = '';
    sheet.hidden = false;
  }
  if (sheetDetent === 'peek') {
    if (backdrop) {
      backdrop.style.opacity = '';
      backdrop.hidden = true;
    }
    document.body.classList.remove('sheet-open');
    document.body.classList.add('sheet-peek');
  } else {
    if (backdrop) {
      backdrop.hidden = false;
      backdrop.style.opacity = '';
    }
    document.body.classList.remove('sheet-peek');
    document.body.classList.add('sheet-open');
  }
}

function closeDetailSheet() {
  const backdrop = document.getElementById('detailBackdrop');
  const sheet = document.getElementById('detailSheet');
  if (sheet) {
    sheet.classList.remove('dragging', 'detent-mid', 'detent-peek');
    sheet.style.height = '';
    sheet.style.transform = '';
    sheet.hidden = true;
  }
  if (backdrop) {
    backdrop.classList.remove('dragging');
    backdrop.style.opacity = '';
    backdrop.hidden = true;
  }
  sheetDetent = 'full';
  lastExpandedDetent = 'full';
  document.getElementById('sheetReaderView').hidden = true;
  document.getElementById('sheetConvoView').hidden = false;
  document.getElementById('sheetFrame').src = 'about:blank';
  document.body.classList.remove('sheet-open', 'sheet-peek');
  if (sheetEmbedDirect) {
    sheetEmbedDirect = false;
    loadState(true).catch(() => {});
  }
}

function setupSheetDragPhysics() {
  const sheet = document.getElementById('detailSheet');
  const backdrop = document.getElementById('detailBackdrop');
  const handle = document.getElementById('sheetHandleBar');
  const convoHead = document.getElementById('sheetConvoHead');
  const pushHead = document.getElementById('sheetPushHead');
  const bodyEl = document.getElementById('detailSheetBody');
  if (!sheet || !backdrop) return;

  let dragging = false;
  let fromBody = false;
  let startDetent = 'full';
  let startY = 0;
  let lastY = 0;
  let prevY = 0;
  let startT = 0;
  let prevT = 0;
  let lastVy = 0;
  let moved = false;
  let startHeightPx = 0;
  let fullPx = 0;
  let midPx = 0;
  let maxPx = 0;
  let peekPx = 86;

  const beginDrag = (clientY, isBody) => {
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    fullPx = Math.round(vh * 0.92);
    midPx = Math.round(vh * 0.62);
    maxPx = Math.round(vh * 0.95);
    startDetent = sheetDetent;
    startHeightPx = Math.round(sheet.getBoundingClientRect().height) || (sheetDetent === 'peek' ? 86 : sheetDetent === 'mid' ? midPx : fullPx);
    peekPx = startDetent === 'peek' ? Math.max(76, startHeightPx) : 92;
    dragging = true;
    fromBody = isBody;
    startY = clientY;
    lastY = clientY;
    prevY = clientY;
    startT = Date.now();
    prevT = startT;
    lastVy = 0;
    moved = false;
  };

  const moveDrag = (clientY, ev) => {
    if (!dragging) return;
    const dy = clientY - startY;
    // When dragging from scrollable body, only engage sheet drag on downward pull while at scrollTop <= 0
    if (fromBody && !moved) {
      if (dy <= 6 || (bodyEl && bodyEl.scrollTop > 0)) {
        dragging = false;
        return;
      }
    }
    if (Math.abs(dy) > 4) moved = true;
    if (!moved) return;
    if (ev && ev.cancelable) ev.preventDefault();

    const now = Date.now();
    const stepDt = now - prevT;
    if (stepDt >= 8) {
      lastVy = (clientY - prevY) / stepDt;
      prevY = clientY;
      prevT = now;
    }
    lastY = clientY;

    sheet.classList.add('dragging');
    backdrop.classList.add('dragging');

    const targetH = startHeightPx - dy;
    if (targetH >= midPx) {
      // Full <-> Mid: bottom stays strictly anchored to viewport bottom; full dimmed backdrop
      const h = targetH <= fullPx ? targetH : Math.min(maxPx, fullPx + (targetH - fullPx) * 0.22);
      sheet.style.height = Math.round(h) + 'px';
      sheet.style.transform = 'translateY(0px)';
      backdrop.hidden = false;
      backdrop.style.opacity = '1';
    } else if (targetH >= peekPx) {
      // Mid <-> Peek: bottom stays strictly anchored; backdrop smoothly cross-fades 1 <-> 0
      sheet.style.height = Math.round(targetH) + 'px';
      sheet.style.transform = 'translateY(0px)';
      const ratio = Math.max(0, Math.min(1, (targetH - peekPx) / Math.max(1, midPx - peekPx)));
      backdrop.hidden = ratio <= 0.02;
      backdrop.style.opacity = String(ratio);
    } else {
      // Below Peek -> Dismiss: lock peek height, slide mini bar off viewport bottom
      const overflow = peekPx - targetH;
      sheet.style.height = peekPx + 'px';
      sheet.style.transform = 'translateY(' + Math.round(overflow) + 'px)';
      backdrop.style.opacity = '0';
      backdrop.hidden = true;
    }
  };

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    sheet.classList.remove('dragging');
    backdrop.classList.remove('dragging');
    if (!moved) return;

    suppressHandleClickUntil = Date.now() + 360;
    void sheet.offsetHeight;

    const dy = lastY - startY;
    const dt = Math.max(16, Date.now() - startT);
    const avgVy = dy / dt;
    const vy = Date.now() - prevT < 120 ? lastVy : avgVy;
    const targetH = startHeightPx - dy;
    const overflow = Math.max(0, peekPx - targetH);

    const dismissSheet = () => {
      sheet.style.transform = 'translateY(100%)';
      backdrop.style.opacity = '0';
      setTimeout(() => closeDetailSheet(), 210);
    };

    if (startDetent === 'peek') {
      if (overflow > 24 || vy > 0.32) {
        dismissSheet();
      } else if (vy < -0.55 || targetH > (fullPx + midPx) / 2) {
        setSheetDetent('full');
      } else if (vy < -0.22 || targetH > peekPx + 48) {
        setSheetDetent('mid');
      } else {
        setSheetDetent('peek');
      }
      return;
    }

    // Started in full or mid
    if (overflow > 32) {
      dismissSheet();
      return;
    }

    if (startDetent === 'mid') {
      if (vy < -0.32 || targetH > (fullPx + midPx) / 2) {
        setSheetDetent('full');
      } else if (vy > 0.35 || targetH < (midPx + peekPx) / 2) {
        setSheetDetent('peek');
      } else {
        setSheetDetent('mid');
      }
      return;
    }

    // Started in full
    if (vy > 0.72 || targetH < (midPx + peekPx) / 2) {
      setSheetDetent('peek');
    } else if (vy > 0.28 || targetH < (fullPx + midPx) / 2) {
      setSheetDetent('mid');
    } else {
      setSheetDetent('full');
    }
  };

  const bindDragZone = (el, isBody) => {
    if (!el) return;
    el.addEventListener('touchstart', (ev) => {
      if (ev.touches.length !== 1) return;
      if (ev.target && ev.target.closest && ev.target.closest('button, a')) return;
      if (isBody && bodyEl && bodyEl.scrollTop > 0) return;
      beginDrag(ev.touches[0].clientY, isBody);
    }, { passive: true });
    el.addEventListener('touchmove', (ev) => {
      if (!dragging || ev.touches.length !== 1) return;
      moveDrag(ev.touches[0].clientY, ev);
    }, { passive: false });
    el.addEventListener('touchend', () => endDrag(), { passive: true });
    el.addEventListener('touchcancel', () => endDrag(), { passive: true });
  };

  bindDragZone(handle, false);
  bindDragZone(convoHead, false);
  bindDragZone(pushHead, false);
  bindDragZone(bodyEl, true);

  // Desktop mouse drag on handle bar & header
  for (const dragEl of [handle, convoHead, pushHead]) {
    if (!dragEl) continue;
    dragEl.addEventListener('mousedown', (ev) => {
      if (ev.target && ev.target.closest && ev.target.closest('button, a')) return;
      beginDrag(ev.clientY, false);
      const onMove = (mEv) => moveDrag(mEv.clientY, mEv);
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        endDrag();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }
}

function openSessionDetailTab(sessionId, highlightId = 0) {
  sheetEmbedDirect = false;
  detailSessionId = sessionId;
  detailHighlightId = highlightId;
  document.getElementById('sheetReaderView').hidden = true;
  document.getElementById('sheetConvoView').hidden = false;
  document.getElementById('sheetFrame').src = 'about:blank';
  const backdrop = document.getElementById('detailBackdrop');
  const sheet = document.getElementById('detailSheet');
  setSheetDetent('full');
  backdrop.hidden = false;
  if (sheet) sheet.hidden = false;
  document.body.classList.add('sheet-open');
  const listEl = document.getElementById('detailTurnList');
  clearEl(listEl);
  const loading = document.createElement('div');
  loading.className = 'muted';
  loading.textContent = '正在加载对话记录…';
  listEl.appendChild(loading);
  loadSessionDetail(sessionId, highlightId ? { aroundId: highlightId, highlightId } : { highlightId: 0 }).catch((err) => {
    if (err.message !== 'unauthorized') toast('加载对话失败：' + err.message);
  });
}

async function runConversationSearch() {
  const input = document.getElementById('searchInput');
  const q = (input.value || '').trim();
  const host = document.getElementById('searchResults');
  const hint = document.getElementById('searchCountHint');
  if (!q) {
    toast('请输入要检索的关键词');
    return;
  }
  lastSearchQuery = q;
  recordSearchHistory(q);
  hint.textContent = '检索中…';
  clearEl(host);
  try {
    const qs = new URLSearchParams({ q, limit: '30' });
    if (searchRole) qs.set('role', searchRole);
    if (searchCurrentOnly && lastState?.activeSession?.id) qs.set('sessionId', lastState.activeSession.id);
    const res = await api('/api/console/search?' + qs.toString());
    const matches = res.matches || [];
    hint.textContent = '命中 ' + matches.length + ' 条';
    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'muted';
      empty.textContent = '没有找到包含「' + q + '」的历史记录，可换个关键词或切换筛选范围。';
      host.appendChild(empty);
      return;
    }
    for (const m of matches) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-hit';

      const top = document.createElement('div');
      top.className = 'search-hit-top';
      const badges = document.createElement('div');
      badges.className = 'search-hit-badges';

      const sessB = document.createElement('span');
      sessB.className = 'badge info';
      sessB.textContent = m.session_name || m.session_id;
      const turnB = document.createElement('span');
      turnB.className = 'badge';
      turnB.textContent = '第 ' + (m.turnNumber || 1) + ' 轮';
      const roleB = document.createElement('span');
      roleB.className = 'badge ' + (m.role === 'user' ? 'warn' : 'ok');
      roleB.textContent = m.role === 'user' ? '我说' : 'AI 回复';
      badges.append(sessB, turnB, roleB);

      const tm = document.createElement('span');
      tm.className = 'msg-time';
      tm.textContent = fmtBjDateTime(m.created_at);
      top.append(badges, tm);

      const snip = document.createElement('div');
      snip.className = 'search-hit-snip';
      appendHighlightedText(snip, buildSearchSnippet(m.content, q), q);

      btn.append(top, snip);
      btn.addEventListener('click', () => openSessionDetailTab(m.session_id, m.id));
      host.appendChild(btn);
    }
  } catch (err) {
    hint.textContent = '';
    if (err.message !== 'unauthorized') toast('检索失败：' + err.message);
  }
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

function renderPipeline(s) {
  const p = s.pipeline || { inFlight: [], outbox: [], pendingMessages: [], stagedMedia: [], events: [], burstCount: 0 };
  const readyWorkers = (s.workers || []).filter((w) => w.ready !== false);
  const stagedList = p.stagedMedia || [];

  // 1st-level tab badges
  const monBadge = document.getElementById('badgeMonitor');
  const monCount = (p.inFlight || []).length + (p.outbox || []).length + (p.pendingMessages || []).length + stagedList.length;
  monBadge.hidden = monCount === 0;
  monBadge.textContent = String(monCount);
  monBadge.className = 'nav-pill' + ((p.outbox || []).length > 0 || (p.pendingMessages || []).length > 0 ? ' warn' : '');

  const nodeBadge = document.getElementById('badgeNodes');
  nodeBadge.hidden = (s.workers || []).length === 0;
  nodeBadge.textContent = readyWorkers.length + '/' + (s.workers || []).length;

  const sessBadge = document.getElementById('badgeSessions');
  sessBadge.hidden = (s.sessions || []).length === 0;
  sessBadge.textContent = String((s.sessions || []).length);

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
    { val: String(stagedList.length), lbl: '已暂存附件' },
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
  const busy = (p.inFlight || []).length > 0 || (p.outbox || []).length > 0 || (p.pendingMessages || []).length > 0 || stagedList.length > 0 || (p.burstCount || 0) > 0 || Boolean(s.activeTask);
  pollHint.textContent = (liveEnabled ? (busy ? '⚡ 3s 刷新' : '10s 轮询') : '已暂停') + ' · ' + fmtBjTime(p.now || Date.now());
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

  // Unified live queue cards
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
          ? '已收到图片/文件（' + p.burstCount + ' 条），等待补充文字或进入暂存篮…'
          : '正在合并连发消息（' + p.burstCount + ' 条）…'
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
  const eventsCountHint = document.getElementById('eventsCountHint');
  const evs = p.events || [];
  eventsCountHint.textContent = '最近 ' + evs.length + ' 条';
  clearEl(eventsHost);
  if (evs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '暂无近期网关事件，发一条消息即可看到实时流转轨迹。';
    eventsHost.appendChild(empty);
  } else {
    for (const ev of evs) {
      const row = document.createElement('div');
      row.className = 'ev-row';
      const dot = document.createElement('span');
      dot.className = 'dot ev-dot ' + (ev.level === 'ok' ? 'on' : ev.level === 'warn' ? 'warn' : ev.level === 'error' ? 'err' : 'info');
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
    const apprPath = '/a/' + encodeURIComponent(ap.token);
    link.href = apprPath;
    link.textContent = '查看 Diff';
    link.addEventListener('click', (ev) => {
      ev.preventDefault();
      pushSheetEmbed(apprPath, '⚠️ ' + ap.title, true);
    });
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

  // Models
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

  // Effort / Thinking Level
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

  // Workspaces (folded to top 4 by default)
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

  // Gateway Policy & Debounce Controls
  const gw = s.gatewaySettings || { mediaStaging: 'all', debounceMs: 3000, mediaStageTtlMs: 300000 };
  const stagingChips = document.getElementById('stagingModeChips');
  clearEl(stagingChips);
  const stagingOpts = [
    { id: 'all', label: '图片+文件暂存', sub: '推荐 · 0 Token 等指令' },
    { id: 'images', label: '仅图片暂存', sub: '文件直发 · 图片等指令' },
    { id: 'off', label: '关闭暂存', sub: '走防抖直接触发模型' },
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
    { ms: 10000, label: '慢打字 (10s)', sub: '长文本 / 高清大图' },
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

  const debSec = Math.round((gw.debounceMs || 0) / 1000);
  const ttlMin = Math.round((gw.mediaStageTtlMs || 300000) / 60000);
  const stageLabel = gw.mediaStaging === 'all' ? '图/文件暂存' : gw.mediaStaging === 'images' ? '仅图暂存' : '直发不暂存';
  document.getElementById('gwPolicySummary').textContent = stageLabel + ' · 防抖 ' + debSec + 's';
  document.getElementById('gwPolicyExplain').textContent =
    gw.mediaStaging === 'off'
      ? '当前策略：关闭暂存，发图或发字后等待 ' + debSec + ' 秒防抖合并，随后直接触发模型。'
      : '当前策略：' + (gw.mediaStaging === 'all' ? '纯图片或纯文件' : '纯图片') + '等待 ' + debSec + ' 秒内若无后续文字，自动收入暂存篮（保留 ' + ttlMin + ' 分钟、0 Token 消耗），收到你的文字指令后一次性合并派发。';

  // Sessions (supports sorting: recent / messages / name)
  const sessList = document.getElementById('sessList');
  const rawSessions = [...(s.sessions || [])];
  if (sessSort === 'messages') {
    rawSessions.sort((a, b) => (b.messageCount || 0) - (a.messageCount || 0));
  } else if (sessSort === 'name') {
    rawSessions.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
  } else {
    rawSessions.sort((a, b) => (a.status === 'active' ? -1 : b.status === 'active' ? 1 : (b.updatedAt || 0) - (a.updatedAt || 0)));
  }
  const sessSortBtn = document.getElementById('sessSortBtn');
  if (sessSortBtn) {
    sessSortBtn.textContent = sessSort === 'messages' ? '⇅ 消息最多' : sessSort === 'name' ? '⇅ 名称排序' : '⇅ 最近活跃';
  }
  const sessions = rawSessions;
  document.getElementById('sessCountHint').textContent = '共 ' + sessions.length + ' 个会话';
  clearEl(sessList);
  for (const sess of sessions) {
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
      inp.className = 'sess-rename-input';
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
      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'btn btn-sm btn-primary';
      viewBtn.textContent = '查看';
      viewBtn.addEventListener('click', () => openSessionDetailTab(sess.id, 0));
      const renBtn = document.createElement('button');
      renBtn.type = 'button';
      renBtn.className = 'btn btn-sm';
      renBtn.textContent = '改名';
      renBtn.addEventListener('click', () => {
        editingSessionId = sess.id;
        if (lastState) renderState(lastState);
      });
      ops.append(viewBtn, renBtn);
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
  document.getElementById('liveToggleBtn').textContent = liveEnabled ? '实时: 开' : '实时: 暂停';
  if (lastState) renderPipeline(lastState);
  else if (!liveEnabled) stopPolling();
});
document.getElementById('refreshBtn').addEventListener('click', () => loadState());
document.getElementById('logoutBtn').addEventListener('click', async () => {
  try { await api('/api/console/logout', {}); } catch {}
  isAuthed = false;
  renderAuthGate();
});
document.getElementById('flushOutboxBtn').addEventListener('click', () => runAction('flush_outbox', {}));
document.getElementById('clearOutboxBtn').addEventListener('click', () => runAction('clear_outbox', {}));
document.getElementById('policyFlushOutboxBtn').addEventListener('click', () => runAction('flush_outbox', {}));
document.getElementById('policyClearOutboxBtn').addEventListener('click', () => runAction('clear_outbox', {}));
document.getElementById('policyClearStagedBtn').addEventListener('click', () => runAction('clear_staged', {}));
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
document.getElementById('detailCloseBtn').addEventListener('click', () => closeDetailSheet());
document.getElementById('sheetReaderCloseBtn').addEventListener('click', () => closeDetailSheet());
document.getElementById('sheetConvoPeekCloseBtn').addEventListener('click', (ev) => {
  ev.stopPropagation();
  closeDetailSheet();
});
document.getElementById('sheetReaderPeekCloseBtn').addEventListener('click', (ev) => {
  ev.stopPropagation();
  closeDetailSheet();
});
document.getElementById('sheetConvoExpandBtn').addEventListener('click', (ev) => {
  ev.stopPropagation();
  setSheetDetent(lastExpandedDetent);
});
document.getElementById('sheetReaderExpandBtn').addEventListener('click', (ev) => {
  ev.stopPropagation();
  setSheetDetent(lastExpandedDetent);
});
document.getElementById('sheetBackBtn').addEventListener('click', () => popSheetEmbed());
document.getElementById('sheetHandleBar').addEventListener('click', () => {
  if (Date.now() < suppressHandleClickUntil) return;
  if (sheetDetent === 'peek') setSheetDetent(lastExpandedDetent);
  else setSheetDetent(sheetDetent === 'full' ? 'mid' : 'full');
});
for (const hdr of [document.getElementById('sheetConvoHead'), document.getElementById('sheetPushHead')]) {
  if (!hdr) continue;
  hdr.addEventListener('click', (ev) => {
    if (Date.now() < suppressHandleClickUntil) return;
    if (ev.target && ev.target.closest && ev.target.closest('button, a')) return;
    if (sheetDetent === 'peek') setSheetDetent(lastExpandedDetent);
  });
}
document.getElementById('detailBackdrop').addEventListener('click', (ev) => {
  if (ev.target === ev.currentTarget) setSheetDetent('peek');
});
document.addEventListener('keydown', (ev) => {
  const sheet = document.getElementById('detailSheet');
  if (ev.key === 'Escape' && sheet && !sheet.hidden) {
    if (!document.getElementById('sheetReaderView').hidden && sheetDetent !== 'peek') popSheetEmbed();
    else if (sheetDetent !== 'peek') setSheetDetent('peek');
    else closeDetailSheet();
  }
});
document.getElementById('detailSortBtn').addEventListener('click', () => {
  detailOrder = detailOrder === 'desc' ? 'asc' : 'desc';
  detailHighlightId = 0;
  detailPreserveScroll = false;
  try { localStorage.setItem('wx_detail_order', detailOrder); } catch {}
  renderSessionDetail();
  toast(detailOrder === 'desc' ? '已切换：最新轮次在前' : '已切换：按时间正序');
});
document.getElementById('sessSortBtn').addEventListener('click', () => {
  sessSort = sessSort === 'recent' ? 'messages' : sessSort === 'messages' ? 'name' : 'recent';
  try { localStorage.setItem('wx_sess_sort', sessSort); } catch {}
  if (lastState) renderState(lastState);
  toast(sessSort === 'messages' ? '会话排序：消息数最多' : sessSort === 'name' ? '会话排序：按名称 A-Z' : '会话排序：最近活跃');
});
document.getElementById('detailActivateBtn').addEventListener('click', () => {
  if (detailSessionId) runAction('use', { sessionId: detailSessionId });
});
document.getElementById('detailRefreshBtn').addEventListener('click', () => {
  loadSessionDetail(detailSessionId, { highlightId: 0 }).catch(() => {});
});
document.getElementById('detailLoadMoreBtn').addEventListener('click', () => {
  if (detailData?.oldestId) {
    loadSessionDetail(detailSessionId, { beforeId: detailData.oldestId, prepend: true }).catch(() => {});
  }
});
document.getElementById('detailCopyMdBtn').addEventListener('click', () => {
  if (!detailData || !detailData.entries?.length) { toast('暂无可复制的记录'); return; }
  const lines = ['# ' + (detailData.session?.name || '会话记录'), ''];
  if (detailData.session?.summary) {
    lines.push('> 摘要：' + detailData.session.summary, '');
  }
  for (const e of detailData.entries) {
    lines.push('### 第 ' + e.turnNumber + ' 轮 · ' + (e.role === 'user' ? '我' : 'AI') + '（' + fmtBjDateTime(e.created_at) + '）');
    lines.push(e.content || '', '');
  }
  copyTextToClipboard(lines.join('\\n'));
});
document.getElementById('searchBtn').addEventListener('click', () => runConversationSearch());
document.getElementById('clearSearchHistBtn').addEventListener('click', () => {
  searchHistory = [];
  saveSearchHistory();
  renderSearchHistory();
  toast('已清空历史搜索');
});
document.getElementById('searchInput').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') runConversationSearch();
});
for (const pill of document.querySelectorAll('#searchFilters [data-role]')) {
  pill.addEventListener('click', () => {
    searchRole = pill.dataset.role || '';
    for (const p of document.querySelectorAll('#searchFilters [data-role]')) {
      p.classList.toggle('active', (p.dataset.role || '') === searchRole);
    }
    if (document.getElementById('searchInput').value.trim()) runConversationSearch();
  });
}
document.getElementById('searchScopeBtn').addEventListener('click', () => {
  searchCurrentOnly = !searchCurrentOnly;
  const btn = document.getElementById('searchScopeBtn');
  btn.classList.toggle('active', searchCurrentOnly);
  btn.textContent = searchCurrentOnly ? '范围：仅当前会话' : '范围：全部会话';
  if (document.getElementById('searchInput').value.trim()) runConversationSearch();
});

renderNav();
renderSearchHistory();
setupSheetDragPhysics();
renderAuthGate();
if (isAuthed) loadState();
</script>
</body>
</html>`;

  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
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

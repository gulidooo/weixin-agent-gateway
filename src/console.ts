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

export function renderConsolePage(options: {
  authenticated: boolean;
  setCookieHeader?: string;
  stripKeyQuery?: boolean;
  bookmarkSetup?: boolean;
  manifestQueryKey?: string;
  activationNotice?: string;
  activationError?: string;
}): Response {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const authed = options.authenticated ? 'true' : 'false';
  const stripQuery = options.stripKeyQuery ? 'true' : 'false';
  const bookmarkSetup = options.bookmarkSetup ? 'true' : 'false';
  const activationNoticeJson = JSON.stringify(options.activationNotice ?? '').replace(/</g, '\\u003c');
  const activationErrorJson = JSON.stringify(options.activationError ?? '').replace(/</g, '\\u003c');
  const manifestHref = options.manifestQueryKey
    ? `/manifest.webmanifest?k=${encodeURIComponent(options.manifestQueryKey)}`
    : '/manifest.webmanifest';

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="apple-mobile-web-app-title" content="Agent控制台">
<meta name="theme-color" content="#2563eb">
<link rel="manifest" href="${manifestHref}">
<link rel="icon" href="/console-icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/console-icon.svg">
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
input[type="text"],input[type="password"],input[type="time"],input[type="number"],input[type="datetime-local"],select,textarea{flex:1;min-width:0;border:1px solid var(--border);background:var(--bg);color:var(--text);border-radius:12px;padding:10px 13px;font:inherit;font-size:16px}
textarea{resize:vertical;min-height:84px;line-height:1.55}
.form-stack{display:flex;flex-direction:column;gap:10px}
.form-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.form-lbl{font-size:12px;font-weight:700;color:var(--muted);margin-bottom:4px;display:block}
.file-input-hidden{display:none}
.att-chips{display:flex;flex-wrap:wrap;gap:7px;margin-top:9px}
.att-chip{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:999px;background:var(--accent-soft);border:1px solid var(--accent);font-size:12px;font-weight:600;color:var(--accent)}
.att-chip-del{border:none;background:transparent;color:var(--accent);font-size:14px;cursor:pointer;padding:0 2px;line-height:1}
.macro-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
@media(max-width:480px){.macro-grid{grid-template-columns:1fr}}
.macro-card{border:1px solid var(--border);background:var(--bg);border-radius:14px;padding:12px 13px;display:flex;flex-direction:column;gap:8px}
.macro-head{display:flex;justify-content:space-between;align-items:center;gap:8px}
.macro-title{font-weight:700;font-size:14px;display:flex;align-items:center;gap:6px;min-width:0}
.macro-preview{font-size:12.5px;color:var(--muted);line-height:1.48;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.macro-ops{display:flex;gap:7px;flex-wrap:wrap;margin-top:auto}
.live-log-list{display:flex;flex-direction:column;gap:8px;margin-top:10px}
.live-log-row{display:flex;gap:9px;align-items:flex-start;padding:9px 11px;border-radius:11px;background:var(--bg);border:1px solid var(--border);font-size:13px}
.live-log-ts{font-family:"SF Mono",Menlo,monospace;font-size:11.5px;color:var(--muted);flex:none;margin-top:1px}
.live-log-txt{flex:1;min-width:0;word-break:break-word}
.pk-tabs{display:flex;gap:8px;margin-bottom:12px}
.pk-tab{flex:1;border:1px solid var(--border);background:var(--bg);color:var(--muted);border-radius:11px;padding:9px 10px;font-size:13px;font-weight:700;cursor:pointer;text-align:center}
.pk-tab.active{background:var(--accent);border-color:var(--accent);color:#fff}
.pk-body{border:1px solid var(--border);border-radius:14px;padding:14px;background:var(--bg);white-space:pre-wrap;word-break:break-word;font-size:14px;line-height:1.65;min-height:120px}
.code-pre{background:var(--bg);border:1px solid var(--border);border-radius:13px;padding:13px;font-family:"SF Mono",Menlo,monospace;font-size:12.5px;line-height:1.55;white-space:pre-wrap;word-break:break-word;overflow-x:auto;margin:0}
.preview-img{max-width:100%;border-radius:12px;border:1px solid var(--border);display:block;margin:0 auto}
.ws-crumb{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12.5px;margin-bottom:10px}
.ws-entry{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:11px 12px;border:1px solid var(--border);border-radius:12px;background:var(--bg);cursor:pointer}
.ws-entry:active{opacity:.75}
.ws-entry-main{min-width:0;flex:1}
.ws-entry-name{font-size:13.5px;font-weight:600;word-break:break-all}
.ws-entry-meta{font-size:11.5px;color:var(--muted);margin-top:2px}
.tele-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin-bottom:12px}
.tele-row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--border);border-radius:12px;background:var(--bg)}
.job-card{border:1px solid var(--border);border-radius:14px;padding:13px 14px;background:var(--bg);display:flex;flex-direction:column;gap:8px}
.job-card.paused{opacity:.68}
.bookmark-banner{background:var(--ok-soft);border:1px solid var(--ok);color:var(--text);border-radius:14px;padding:13px 14px;margin-bottom:14px;font-size:13.5px;line-height:1.55}
.reanswer-row{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;padding-top:8px;border-top:1px dashed var(--border)}
.detail-summary-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap}
.pe-suggest{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}
.pe-chip{border:1px solid var(--accent);background:var(--accent-soft);color:var(--accent);border-radius:999px;padding:5px 11px;font-size:12px;font-weight:600;cursor:pointer}
.pe-chip:active{opacity:.72}
.pe-box{min-height:170px;width:100%}
.steer-bar{display:flex;gap:8px;width:100%}
.passkey-btn{width:100%;padding:12px 16px;font-size:15px;margin-bottom:14px}
.live-pill-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 14px;border-radius:14px;background:var(--accent-soft);border:1px solid var(--accent);margin-bottom:14px;cursor:pointer}
.live-pill-text{font-size:13px;font-weight:700;color:var(--accent);min-width:0;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.compare-inline{padding:12px;border-radius:13px;background:var(--bg);border:1px solid var(--border);margin-top:4px}
.family-chat-list{display:flex;flex-direction:column;gap:11px;min-height:160px;max-height:54vh;overflow-y:auto;padding-bottom:6px}
.guardrail-pill{padding:9px 12px;border-radius:12px;background:var(--ok-soft);border:1px solid var(--ok);font-size:12.5px;margin-bottom:12px;color:var(--text)}
.visa-card{border:1px solid var(--border);border-radius:14px;padding:13px 14px;background:var(--bg);display:flex;flex-direction:column;gap:8px}
.visa-card.paused{opacity:.68}
.check-chips{display:flex;flex-wrap:wrap;gap:7px}
.check-chip{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--border);background:var(--card);border-radius:999px;padding:5px 11px;font-size:12.5px;cursor:pointer}
.check-chip.active{border-color:var(--accent);background:var(--accent-soft);color:var(--accent);font-weight:700}
.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#0f172a;color:#fff;padding:11px 16px;border-radius:14px;font-size:13px;line-height:1.48;z-index:50;box-shadow:0 6px 20px rgba(0,0,0,.24);max-width:88vw;text-align:center}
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
.pair-box{margin-top:12px;padding:14px;border:1px solid var(--border);border-radius:14px;background:var(--bg);text-align:left;display:flex;flex-direction:column;gap:10px}
.pair-code{font-family:"SF Mono",Menlo,Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:4px;text-align:center;color:var(--accent);padding:10px 8px;border-radius:12px;background:var(--card);border:1px dashed var(--accent)}
.pair-hint{font-size:12.5px;line-height:1.55;color:var(--muted)}
.pair-pending-card{border:1px solid var(--accent);background:var(--accent-soft);border-radius:14px;padding:12px 13px;display:flex;flex-direction:column;gap:8px}
.auth-fallback{margin-top:14px;text-align:left}
.auth-fallback summary{font-size:12.5px;color:var(--muted);cursor:pointer;user-select:none}
.auth-fallback .row{margin-top:10px}
</style>
</head>
<body>
<div class="wrap">
  <div id="authView" class="card auth-box" hidden>
    <h1 class="auth-title">Weixin Agent Gateway 控制台</h1>
    <p>网址零密钥设计：已绑定设备直接 <strong>刷脸进入</strong>；新设备（含 Safari / 家人手机）请发起 <strong>安全设备配对</strong>，由主人在微信回复批准即可登录。</p>
    <button type="button" class="btn btn-primary passkey-btn" id="passkeyLoginBtn" hidden>🔓 使用 Face ID / Touch ID 刷脸登录</button>
    <div class="pair-box">
      <div class="row">
        <input type="text" id="pairDeviceInput" maxlength="48" placeholder="设备备注（如：我的 Safari / 老婆的 iPhone）" autocomplete="off">
        <button type="button" class="btn btn-primary" id="startPairBtn">📱 请求登录</button>
      </div>
      <div id="pairActiveBox" class="form-stack" hidden>
        <div class="pair-code" id="pairCodeText">000-000</div>
        <div class="pair-hint" id="pairCountdownText">等待主人批准中（2 分钟内有效）…</div>
        <div class="pair-hint">
          <div>👑 <strong>主人本人</strong>：在微信回复 <strong>批准 <span id="pairCodeOwnerHint"></span></strong></div>
          <div>👨‍👩‍👧 <strong>家人加入</strong>：把排队号告诉主人，主人在微信回复 <strong>批准家人 <span id="pairCodeFamilyHint"></span></strong>（或在控制台一键点批准）</div>
        </div>
        <div class="pipe-ops">
          <button type="button" class="btn btn-sm" id="cancelPairBtn">取消配对</button>
          <button type="button" class="btn btn-sm" id="regenPairBtn">重新生成</button>
        </div>
      </div>
    </div>
    <details class="auth-fallback">
      <summary>高级：使用管理员口令 / Token 解锁</summary>
      <div class="row">
        <input type="password" id="unlockInput" placeholder="输入管理员口令或 Token" autocomplete="off">
        <button type="button" class="btn btn-primary" id="unlockBtn">解锁</button>
      </div>
    </details>
    <p id="authErr" class="auth-err"></p>
  </div>

  <!-- FAMILY ISOLATED VIEW (2 clean tabs: 对话工作台 | 我的会话; zero Owner data or WeChat pollution) -->
  <div id="familyView" hidden>
    <div class="head">
      <h1><span class="dot on"></span><span id="familyHeaderTitle">家庭 AI 助手</span></h1>
      <div class="head-btns">
        <button type="button" class="btn" id="familyPasskeyBtn">🔐 Face ID</button>
        <button type="button" class="btn" id="familyRefreshBtn">刷新</button>
        <button type="button" class="btn" id="familyLogoutBtn">退出</button>
      </div>
    </div>
    <div id="familyActivateBanner" class="bookmark-banner" hidden></div>
    <div id="familyGuardrailBanner" class="guardrail-pill">🛡️ 独立私密空间：你的对话仅本人可见、不发主人微信，已自动开启敏感目录安全围栏。</div>
    <div class="nav-sticky">
      <div class="nav-l2" id="familyNav">
        <button type="button" class="nav-l2-btn active" data-ftab="chat">💬 对话工作台</button>
        <button type="button" class="nav-l2-btn" data-ftab="sessions">🗂️ 我的会话</button>
      </div>
    </div>

    <section id="panel-family-chat" class="ftab-panel">
      <div class="card">
        <div class="card-title">
          <span id="familySessTitle">默认对话</span>
          <button type="button" class="btn btn-sm" id="familyQuickNewBtn">+ 新对话</button>
        </div>
        <div class="card-title"><span>⚡ 动态选择可用 AI 引擎</span><span class="muted" id="familyEngineHint"></span></div>
        <div class="chips" id="familyRouteChips"></div>
        <div class="sec-block">
          <div class="family-chat-list" id="familyChatHost">
            <div class="muted">在下方输入问题或选图，回答将直接显示在这里。</div>
          </div>
        </div>
        <div class="sec-block form-stack">
          <div class="row">
            <input type="text" id="familyInput" maxlength="4000" placeholder="输入你的问题，或输入一句话点「✨ 增强」…">
            <button type="button" class="btn btn-primary" id="familySendBtn">发送</button>
          </div>
          <div class="pipe-ops">
            <input type="file" id="familyFileInput" class="file-input-hidden" multiple accept="image/*,.pdf,.txt,.md,.csv,.json,.docx">
            <button type="button" class="btn btn-sm" id="familyPickFileBtn">📎 选图/文件</button>
            <button type="button" class="btn btn-sm btn-primary" id="familyEnhanceBtn">✨ 增强提示词</button>
          </div>
          <div id="familyFilesChips" class="att-chips" hidden></div>
        </div>
      </div>
    </section>

    <section id="panel-family-sessions" class="ftab-panel" hidden>
      <div class="card">
        <div class="card-title"><span>🗂️ 我的历史会话（完全隔离）</span><span class="muted" id="familySessCount"></span></div>
        <div class="row sess-create-bar">
          <input type="text" id="familyNewSessInput" maxlength="48" placeholder="新对话名称（可留空）">
          <button type="button" class="btn btn-primary" id="familyNewSessBtn">+ 新建</button>
        </div>
        <div class="sess-list" id="familySessList"></div>
      </div>
      <div class="card">
        <div class="card-title"><span>🔍 搜索我的记录</span></div>
        <div class="row search-bar">
          <input type="text" id="familySearchInput" maxlength="80" placeholder="输入关键词搜索自己的历史对话…">
          <button type="button" class="btn btn-primary" id="familySearchBtn">搜索</button>
        </div>
        <div class="search-results" id="familySearchHost"></div>
      </div>
    </section>
  </div>

  <!-- OWNER FULL CONSOLE (Reorganized 4-Tab IA: 工作台 | 会话 | 节点 | 系统) -->
  <div id="appView" hidden>
    <div class="head">
      <h1><span class="dot" id="connDot"></span>网关实时控制台</h1>
      <div class="head-btns">
        <button type="button" class="btn btn-primary" id="visaCenterBtn">🛂 签证</button>
        <span class="badge warn" id="restrictedRoleBadge" hidden>受限会话</span>
        <button type="button" class="btn" id="liveToggleBtn">实时: 开</button>
        <button type="button" class="btn" id="refreshBtn">刷新</button>
        <button type="button" class="btn" id="logoutBtn">退出</button>
      </div>
    </div>

    <div id="bookmarkSetupBanner" class="bookmark-banner" hidden>
      <div class="banner-row">
        <div>
          <strong id="bookmarkBannerTitle">✅ 签证已激活！</strong>
          <div class="muted" id="bookmarkBannerDesc">当前地址已清理为纯净 /console，可放心保存书签或「添加到主屏幕」，并建议在「🛂 签证」里绑定 Face ID。</div>
        </div>
        <button type="button" class="btn btn-sm" id="dismissBookmarkBannerBtn">知道了</button>
      </div>
    </div>

    <div class="nav-sticky">
      <div class="nav-l1" id="navL1">
        <button type="button" class="nav-l1-btn active" data-tab="work"><span>工作台</span><span class="nav-pill" id="badgeWork" hidden>0</span></button>
        <button type="button" class="nav-l1-btn" data-tab="sessions"><span>会话</span><span class="nav-pill" id="badgeSessions" hidden>0</span></button>
        <button type="button" class="nav-l1-btn" data-tab="nodes"><span>节点</span><span class="nav-pill" id="badgeNodes" hidden>0</span></button>
        <button type="button" class="nav-l1-btn" data-tab="system"><span>系统</span><span class="nav-pill" id="badgeMonitor" hidden>0</span></button>
      </div>
      <div class="nav-l2" id="navL2"></div>
    </div>

    <div id="approvalsHost"></div>
    <div id="errorHost"></div>

    <!-- TAB 1: 工作台（派发与宏 | 定时任务） -->
    <section id="panel-work-compose" class="tab-panel">
      <div id="workLivePill" class="live-pill-bar" hidden>
        <span class="live-pill-text" id="workLivePillText">⚡ 本地任务执行中…</span>
        <span class="badge info">📺 看直播</span>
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

      <div class="card">
        <div class="card-title"><span>⚡ 快捷派发任务（支持多图原子同发 · ✨ 增强 · 🔀 多模型对照）</span><span class="muted" id="routeHint"></span></div>
        <div class="form-stack">
          <div class="row">
            <input type="text" id="dispatchInput" maxlength="4000" placeholder="直接发任务，或输入一句话点「✨ 增强」…">
            <button type="button" class="btn btn-primary" id="dispatchBtn">发送</button>
          </div>
          <div class="pipe-ops">
            <input type="file" id="dispatchFileInput" class="file-input-hidden" multiple accept="image/*,.pdf,.txt,.md,.csv,.json,.xlsx,.docx,.zip">
            <button type="button" class="btn btn-sm" id="dispatchPickFileBtn">📎 选图/文件</button>
            <button type="button" class="btn btn-sm btn-primary" id="openPromptEnhanceBtn">✨ 增强提示词</button>
            <button type="button" class="btn btn-sm" id="toggleCompareModeBtn">🔀 多模型对照</button>
          </div>
          <div id="dispatchFilesChips" class="att-chips" hidden></div>
          <div id="inlineCompareBox" class="compare-inline form-stack" hidden>
            <div class="card-title"><span>🔀 多模型并行对照（同题双路并发，在抽屉里左右切换评审）</span><span class="muted" id="pkCountHint"></span></div>
            <div class="form-row">
              <select id="pkTargetA"></select>
              <span class="muted">对照</span>
              <select id="pkTargetB"></select>
            </div>
            <div class="pipe-ops">
              <button type="button" class="btn btn-sm btn-primary" id="startPkBtn">▶ 发起多模型对照</button>
              <button type="button" class="btn btn-sm" id="togglePkHistBtn">历史对照记录</button>
            </div>
            <div class="pipe-list" id="pkHistoryHost" hidden></div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-title">
          <span>🎯 快捷场景宏（一键执行）</span>
          <button type="button" class="btn btn-sm btn-primary" id="newMacroBtn">+ 新建宏</button>
        </div>
        <div id="macroEditorBox" class="form-stack sec-block" hidden>
          <div class="form-row">
            <input type="text" id="macroIconInput" maxlength="8" placeholder="图标如 📈">
            <input type="text" id="macroNameInput" maxlength="48" placeholder="宏名称（如：腾讯收盘分析）">
          </div>
          <textarea id="macroPromptInput" maxlength="6000" placeholder="提示词模板，可用 {{标的}} 或 {{主题}} 作为每次运行时的填空变量…"></textarea>
          <div class="form-row">
            <select id="macroTargetSelect"><option value="">路由：跟随当前会话</option></select>
            <select id="macroWsSelect"><option value="">工作区：跟随当前会话</option></select>
          </div>
          <div class="pipe-ops">
            <button type="button" class="btn btn-sm btn-primary" id="saveMacroBtn">保存快捷宏</button>
            <button type="button" class="btn btn-sm" id="cancelMacroBtn">取消</button>
          </div>
        </div>
        <div class="macro-grid" id="macroListHost"></div>
      </div>
    </section>

    <section id="panel-work-jobs" class="tab-panel" hidden>
      <div class="card">
        <div class="card-title">
          <span>⏰ 定时任务中心（原生 DO Alarm · 北京时间 UTC+8）</span>
          <button type="button" class="btn btn-sm btn-primary" id="toggleJobFormBtn">+ 新建定时任务</button>
        </div>
        <div id="jobFormBox" class="form-stack sec-block" hidden>
          <input type="text" id="jobNameInput" maxlength="64" placeholder="任务名称（如：港股收盘腾讯技术面分析）">
          <textarea id="jobPromptInput" maxlength="6000" placeholder="到点自动发送给 Agent 执行的指令（结果将自动生成报告推送到微信）…"></textarea>
          <div class="form-row">
            <select id="jobKindSelect">
              <option value="weekdays">工作日（周一至周五）</option>
              <option value="daily">每天定时</option>
              <option value="interval">固定间隔（分钟）</option>
              <option value="once">一次性指定时间</option>
            </select>
            <input type="time" id="jobTimeInput" value="16:15">
            <input type="number" id="jobIntervalInput" min="5" max="10080" value="60" placeholder="分钟" hidden>
            <input type="datetime-local" id="jobOnceInput" hidden>
          </div>
          <div class="form-row">
            <select id="jobTargetSelect"><option value="">路由：默认当前路由</option></select>
            <select id="jobWsSelect"><option value="">工作区：默认</option></select>
          </div>
          <div class="pipe-ops">
            <button type="button" class="btn btn-sm btn-primary" id="saveJobBtn">保存并启用</button>
            <button type="button" class="btn btn-sm" id="cancelJobBtn">取消</button>
          </div>
        </div>
        <div class="pipe-list" id="jobsListHost"></div>
      </div>
      <div class="card">
        <div class="card-title"><span>🧾 最近定时执行记录</span><span class="muted" id="jobRunsHint"></span></div>
        <div class="pipe-list" id="jobRunsHost"></div>
      </div>
    </section>

    <!-- TAB 2: 会话（全部会话 | 全局检索；对话详情以三段式底部抽屉弹出） -->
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

    <!-- TAB 3: 节点（路由与引擎合一 | 远程文件与 Git） -->
    <section id="panel-nodes-main" class="tab-panel" hidden>
      <div class="card">
        <div class="card-title"><span>🧭 路由切换与在线节点</span><span class="muted" id="workerCount"></span></div>
        <div class="chips" id="routeChips"></div>
        <div id="localConfigCard" class="sec-block">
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
        <div class="sec-block">
          <div class="card-title"><span>🖥️ 在线节点健康与维护</span></div>
          <div class="node-list" id="nodeHealthList"></div>
        </div>
      </div>
    </section>

    <section id="panel-nodes-files" class="tab-panel" hidden>
      <div class="card">
        <div class="card-title">
          <span>📁 远程 Mac 工作区文件 & Git 浏览器（0 Token 直连）</span>
          <button type="button" class="btn btn-sm" id="wsBrowseRefreshBtn">刷新</button>
        </div>
        <div class="form-stack">
          <div class="form-row">
            <select id="wsBrowseWorkerSel"></select>
            <select id="wsBrowseWsSel"></select>
          </div>
          <div class="pipe-ops">
            <button type="button" class="btn btn-sm btn-primary" id="wsModeFilesBtn">📁 目录文件</button>
            <button type="button" class="btn btn-sm" id="wsModeGitBtn">🌿 Git 状态</button>
          </div>
          <div id="wsBrowseCrumb" class="ws-crumb"></div>
          <div id="wsBrowseHost" class="pipe-list">
            <div class="muted">选择一个在线 Mac 节点与工作区即可浏览文件或 Git 改动。</div>
          </div>
        </div>
      </div>
    </section>

    <!-- TAB 4: 系统（实时监控 | 效能与日志 | 策略与签证） -->
    <section id="panel-system-monitor" class="tab-panel" hidden>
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
        <div class="pipe-list" id="pipelineHost"></div>
      </div>
    </section>

    <section id="panel-system-logs" class="tab-panel" hidden>
      <div class="card">
        <div class="card-title"><span>📊 近 7 天节点效能与耗时统计</span><span class="muted" id="teleSummaryHint"></span></div>
        <div class="tele-grid" id="teleKpisHost"></div>
        <div class="pipe-list" id="teleNodesHost"></div>
      </div>
      <div class="card">
        <div class="card-title">
          <span>🧾 网关实时事件流</span>
          <span class="muted" id="eventsCountHint"></span>
        </div>
        <div class="ev-list" id="eventsHost"></div>
      </div>
    </section>

    <section id="panel-system-policy" class="tab-panel" hidden>
      <div class="card">
        <div class="card-title">
          <span>🛂 多租户签证 & Face ID 安全中心</span>
          <button type="button" class="btn btn-sm btn-primary" id="policyOpenVisaBtn">+ 签发签证 / 绑定 Face ID</button>
        </div>
        <div class="muted" id="visaSummaryHint">支持为自己签发「一次性 Safari 接力 + Face ID 刷脸」，以及为家人签发「独立隔离空间 + 敏感目录围栏」受限签证。</div>
        <div class="pipe-list sec-block" id="visasListHost"></div>
        <div class="pipe-list sec-block" id="bookmarksListHost"></div>
      </div>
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
      <div class="card">
        <div class="card-title"><span>📖 微信回复显示模式与队列维护</span></div>
        <div class="chips-grid-3" id="viewChips"></div>
        <div class="sec-block">
          <div class="pipe-ops">
            <button type="button" class="btn btn-sm btn-primary" id="policyFlushOutboxBtn">↻ 重试待投递队列</button>
            <button type="button" class="btn btn-sm btn-danger" id="policyClearOutboxBtn">🗑 清空待投递队列</button>
            <button type="button" class="btn btn-sm btn-warn" id="policyClearStagedBtn">🧹 清空暂存附件篮</button>
          </div>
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
        <div id="detailSummaryBox" class="detail-summary">
          <div class="detail-summary-head">
            <span class="detail-summary-lbl">📝 跨端滚动记忆摘要</span>
            <div class="pipe-ops">
              <button type="button" class="btn btn-sm" id="detailEditSummaryBtn">✏️ 编辑</button>
              <button type="button" class="btn btn-sm" id="detailCompactBtn">🗜️ 压缩</button>
            </div>
          </div>
          <div id="detailSummaryText"></div>
          <div id="detailSummaryEditor" class="form-stack sec-block" hidden>
            <textarea id="detailSummaryTextarea" maxlength="4000" placeholder="输入或修正跨端共享记忆摘要…"></textarea>
            <div class="pipe-ops">
              <button type="button" class="btn btn-sm btn-primary" id="detailSaveSummaryBtn">保存摘要</button>
              <button type="button" class="btn btn-sm" id="detailCancelSummaryBtn">取消</button>
            </div>
          </div>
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
          <button type="button" class="btn btn-sm" id="detailExportReaderBtn">📄 导出阅览页</button>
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
    <div id="sheetToolView" class="sheet-view" hidden>
      <div class="sheet-head" id="sheetToolHead">
        <div class="sheet-head-main">
          <div class="detail-title" id="sheetToolTitle">工作台</div>
          <div class="detail-meta" id="sheetToolMeta"></div>
          <div class="sheet-peek-hint">已暂留 · 上拉恢复 · 下滑关闭</div>
        </div>
        <div class="sheet-peek-ops">
          <button type="button" class="btn btn-sm btn-primary" id="sheetToolExpandBtn">↑ 展开</button>
          <button type="button" class="btn btn-sm" id="sheetToolPeekCloseBtn" aria-label="彻底关闭">✕</button>
        </div>
      </div>
      <div id="sheetToolBody" class="sheet-body"></div>
      <div id="sheetToolFoot" class="sheet-foot">
        <div class="sheet-foot-group" id="sheetToolFootOps"></div>
        <button type="button" class="btn btn-sm" id="sheetToolCloseBtn" aria-label="关闭">关闭 ✕</button>
      </div>
    </div>
</div>
<div class="toast" id="toast" hidden></div>
<script nonce="${nonce}">
'use strict';
let isAuthed = ${authed};
const shouldStripQuery = ${stripQuery};
const isBookmarkSetup = ${bookmarkSetup};
const activationNotice = ${activationNoticeJson};
const activationError = ${activationErrorJson};
if (shouldStripQuery && window.history && window.history.replaceState) {
  window.history.replaceState(null, '', '/console');
}
if (activationNotice) {
  const bBanner = document.getElementById('bookmarkSetupBanner');
  if (bBanner) {
    document.getElementById('bookmarkBannerTitle').textContent = '✅ 签证已激活（原激活链接已自动焚毁）';
    document.getElementById('bookmarkBannerDesc').textContent = activationNotice;
    bBanner.hidden = false;
  }
} else if (isBookmarkSetup) {
  const bBanner = document.getElementById('bookmarkSetupBanner');
  if (bBanner) bBanner.hidden = false;
}
if (activationError) {
  const errEl = document.getElementById('authErr');
  if (errEl) errEl.textContent = activationError;
}

const NAV_SCHEMA = {
  work: [
    { id: 'compose', label: '派发与宏', panel: 'panel-work-compose' },
    { id: 'jobs', label: '定时任务', panel: 'panel-work-jobs' },
  ],
  sessions: [
    { id: 'list', label: '全部会话', panel: 'panel-sessions-list' },
    { id: 'search', label: '全局检索', panel: 'panel-sessions-search' },
  ],
  nodes: [
    { id: 'main', label: '路由与引擎', panel: 'panel-nodes-main' },
    { id: 'files', label: '文件与 Git', panel: 'panel-nodes-files' },
  ],
  system: [
    { id: 'monitor', label: '实时监控', panel: 'panel-system-monitor' },
    { id: 'logs', label: '效能与日志', panel: 'panel-system-logs' },
    { id: 'policy', label: '策略与签证', panel: 'panel-system-policy' },
  ],
};

let activeTab = 'work';
let activeSub = { work: 'compose', sessions: 'list', nodes: 'main', system: 'monitor' };
try {
  const savedTab = sessionStorage.getItem('wx_console_tab_v2');
  if (savedTab && NAV_SCHEMA[savedTab]) activeTab = savedTab;
  const savedSub = JSON.parse(sessionStorage.getItem('wx_console_sub_v2') || '{}');
  if (savedSub && typeof savedSub === 'object') activeSub = { ...activeSub, ...savedSub };
} catch {}

const authView = document.getElementById('authView');
const appView = document.getElementById('appView');
const familyView = document.getElementById('familyView');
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
      try { sessionStorage.setItem('wx_console_sub_v2', JSON.stringify(activeSub)); } catch {}
      renderNav();
    });
    navL2.appendChild(b);
  }

  const targetPanel = subs.find((x) => x.id === curSub)?.panel || '';
  for (const panel of document.querySelectorAll('.tab-panel')) {
    panel.hidden = panel.id !== targetPanel;
  }
  if (activeTab === 'nodes' && curSub === 'files' && lastState) {
    loadWsBrowser();
  }
}

for (const btn of document.querySelectorAll('#navL1 .nav-l1-btn')) {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    if (!tab || !NAV_SCHEMA[tab]) return;
    activeTab = tab;
    try { sessionStorage.setItem('wx_console_tab_v2', activeTab); } catch {}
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

  const sumEditor = document.getElementById('detailSummaryEditor');
  if (sumEditor) sumEditor.hidden = true;
  sumBox.hidden = false;
  sumText.textContent = sess.summary && sess.summary.trim() ? sess.summary.trim() : '暂无摘要，可点右上角「✏️ 编辑」手动填写或点「🗜️ 压缩」自动归档较早消息。';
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

      // Phase 4: In-sheet Re-answer with another engine + Quote follow-up
      const turnUserText = isUser
        ? fullText
        : (grp.items.find((x) => x.role === 'user')?.content || '');
      let reanswerBox = null;
      if (turnUserText && turnUserText.trim()) {
        const reBtn = document.createElement('button');
        reBtn.type = 'button';
        reBtn.className = 'btn btn-sm';
        reBtn.textContent = '🔁 换引擎重答';
        reBtn.addEventListener('click', () => {
          if (reanswerBox) {
            reanswerBox.hidden = !reanswerBox.hidden;
            return;
          }
          reanswerBox = document.createElement('div');
          reanswerBox.className = 'reanswer-row';
          const routes = lastState?.routes || [];
          for (const rt of routes) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn btn-sm';
            b.textContent = rt.label;
            b.addEventListener('click', () => {
              reanswerBox.hidden = true;
              runAction('reanswer_message', {
                text: String(turnUserText).slice(0, 8000),
                target: rt.id,
                sessionId: sess.id,
              });
            });
            reanswerBox.appendChild(b);
          }
          card.appendChild(reanswerBox);
        });
        foot.appendChild(reBtn);
      }

      if (!isUser && fullText.trim()) {
        const quoteBtn = document.createElement('button');
        quoteBtn.type = 'button';
        quoteBtn.className = 'btn btn-sm';
        quoteBtn.textContent = '📌 引用追问';
        quoteBtn.addEventListener('click', () => {
          const snippet = fullText.replace(/\\s+/g, ' ').trim().slice(0, 180);
          const inp = document.getElementById('dispatchInput');
          if (inp) {
            inp.value = '针对刚才「' + snippet + '…」，请继续深入：';
            inp.focus();
          }
          setSheetDetent('peek');
          activeTab = 'work';
          activeSub.work = 'compose';
          renderNav();
          toast('已填入快捷派发框，补充问题即可发送');
        });
        foot.appendChild(quoteBtn);
      }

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

function hideAllSheetViews() {
  document.getElementById('sheetConvoView').hidden = true;
  document.getElementById('sheetReaderView').hidden = true;
  document.getElementById('sheetToolView').hidden = true;
}

function openToolSheet(title, meta, renderFn, detent = 'full') {
  activeLiveTaskMsgId = '';
  hideAllSheetViews();
  document.getElementById('sheetToolView').hidden = false;
  document.getElementById('sheetToolTitle').textContent = title;
  document.getElementById('sheetToolMeta').textContent = meta || '';
  const body = document.getElementById('sheetToolBody');
  const footOps = document.getElementById('sheetToolFootOps');
  clearEl(body);
  clearEl(footOps);
  if (renderFn) renderFn(body, footOps);
  setSheetDetent(detent);
}

function pushSheetEmbed(embedPath, label, direct = false) {
  sheetEmbedDirect = Boolean(direct);
  activeLiveTaskMsgId = '';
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
  hideAllSheetViews();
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
  activeLiveTaskMsgId = '';
  document.getElementById('sheetReaderView').hidden = true;
  document.getElementById('sheetToolView').hidden = true;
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
  const toolHead = document.getElementById('sheetToolHead');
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
  bindDragZone(toolHead, false);
  bindDragZone(bodyEl, true);

  // Desktop mouse drag on handle bar & header
  for (const dragEl of [handle, convoHead, pushHead, toolHead]) {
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
  activeLiveTaskMsgId = '';
  detailSessionId = sessionId;
  detailHighlightId = highlightId;
  hideAllSheetViews();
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

let isFamilyMode = false;

function renderAuthGate() {
  if (!isAuthed) {
    stopPolling();
    authView.hidden = false;
    appView.hidden = true;
    familyView.hidden = true;
    checkPasskeyAvailability();
    return;
  }
  authView.hidden = true;
  appView.hidden = isFamilyMode;
  familyView.hidden = !isFamilyMode;
}

function renderPipeline(s) {
  const p = s.pipeline || { inFlight: [], outbox: [], pendingMessages: [], stagedMedia: [], events: [], burstCount: 0 };
  const readyWorkers = (s.workers || []).filter((w) => w.ready !== false);
  const stagedList = p.stagedMedia || [];

  // 1st-level tab badges
  const monBadge = document.getElementById('badgeMonitor');
  const monCount = (p.inFlight || []).length + (p.outbox || []).length + (p.pendingMessages || []).length;
  monBadge.hidden = monCount === 0;
  monBadge.textContent = String(monCount);
  monBadge.className = 'nav-pill' + ((p.outbox || []).length > 0 || (p.pendingMessages || []).length > 0 ? ' warn' : '');

  const workBadge = document.getElementById('badgeWork');
  if (workBadge) {
    const wCount = stagedList.length + (p.inFlight || []).length;
    workBadge.hidden = wCount === 0;
    workBadge.textContent = String(wCount);
  }

  // Compact live-task pill at the top of 工作台 so running tasks are visible without switching tabs
  const livePill = document.getElementById('workLivePill');
  const firstInf = (p.inFlight || [])[0];
  if (livePill) {
    if (firstInf) {
      livePill.hidden = false;
      document.getElementById('workLivePillText').textContent =
        '⚡ ' + firstInf.workerId + ' 执行中（' + fmtAge(firstInf.ageMs) + '）：' + (firstInf.currentStep || firstInf.preview || '处理中');
      livePill.onclick = () => openLiveStreamSheet(firstInf.messageId);
    } else {
      livePill.hidden = true;
    }
  }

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
      liveLogs: inf.liveLogs || [],
      currentStep: inf.currentStep || '',
      stepCount: inf.stepCount || 0,
      target: inf.target || '',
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

      if (it.kind === 'in_flight') {
        const liveBtn = document.createElement('button');
        liveBtn.type = 'button';
        liveBtn.className = 'btn btn-sm btn-primary';
        liveBtn.textContent = '📺 直播与纠偏';
        liveBtn.addEventListener('click', () => openLiveStreamSheet(it.messageId));
        ops.appendChild(liveBtn);
      }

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
  if (s && s.auth && s.auth.isFamily) {
    isFamilyMode = true;
    renderAuthGate();
    renderFamilyState(s);
    return;
  }
  isFamilyMode = false;
  renderAuthGate();
  const isMaster = s?.auth?.isMaster !== false;
  const visaBtn = document.getElementById('visaCenterBtn');
  const restrBadge = document.getElementById('restrictedRoleBadge');
  const policyVisaBtn = document.getElementById('policyOpenVisaBtn');
  if (visaBtn) {
    visaBtn.hidden = !isMaster;
    const pCnt = (s.pendingPairings || []).length;
    visaBtn.textContent = pCnt > 0 ? '🛂 签证 (' + pCnt + ')' : '🛂 签证';
  }
  if (restrBadge) restrBadge.hidden = isMaster;
  if (policyVisaBtn) policyVisaBtn.hidden = !isMaster;
  const dot = document.getElementById('connDot');
  dot.className = 'dot' + (s.connected ? ' on' : '');

  const active = s.activeSession;
  const effRoute = active.target || s.defaultTargetName || 'grok';
  document.getElementById('routeHint').textContent = '当前：' + effRoute;

  const readyCount = (s.workers || []).filter((w) => w.ready !== false).length;
  document.getElementById('workerCount').textContent = '就绪 ' + readyCount + '/' + (s.workers || []).length + ' 台';

  // Pending approvals + Live Pattern A Device Pairing Requests (Master only)
  const apprHost = document.getElementById('approvalsHost');
  clearEl(apprHost);
  if (isMaster && Array.isArray(s.pendingPairings) && s.pendingPairings.length > 0) {
    for (const pr of s.pendingPairings) {
      const box = document.createElement('div');
      box.className = 'banner banner-appr';
      const top = document.createElement('div');
      top.className = 'banner-row';
      const left = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = '📱 新设备等待登录批准：' + pr.displayCode + '（' + pr.deviceLabel + '）';
      const sub = document.createElement('div');
      sub.className = 'muted';
      sub.textContent = '确认是本人或家人操作后点击批准，或点「🛂 签证」选择指定家人签证绑定。';
      left.append(strong, sub);
      top.appendChild(left);
      const ops = document.createElement('div');
      ops.className = 'pipe-ops';
      const btnOwn = document.createElement('button');
      btnOwn.type = 'button';
      btnOwn.className = 'btn btn-sm btn-primary';
      btnOwn.textContent = '✅ 批准为主人';
      btnOwn.addEventListener('click', () => runAction('approve_pairing', { code: pr.code, mode: 'owner_master' }));
      const btnFam = document.createElement('button');
      btnFam.type = 'button';
      btnFam.className = 'btn btn-sm';
      btnFam.textContent = '👨‍👩‍👧 绑给家人…';
      btnFam.addEventListener('click', () => openVisaCenterSheet());
      const btnRej = document.createElement('button');
      btnRej.type = 'button';
      btnRej.className = 'btn btn-sm btn-danger';
      btnRej.textContent = '拒绝';
      btnRej.addEventListener('click', () => runAction('reject_pairing', { code: pr.code }));
      ops.append(btnOwn, btnFam, btnRej);
      box.append(top, ops);
      apprHost.appendChild(box);
    }
  }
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

  // Render all extended panels cleanly on state sync
  renderMacrosPanel(s);
  renderPkPanel(s);
  renderTelemetryPanel(s);
  renderScheduledJobsPanel(s);
  renderVisasPanel(s);
  renderBookmarksPanel(s);
  syncWsBrowserSelectors(s);
  if (activeLiveTaskMsgId) refreshActiveLiveStreamView(s);
}

// ===== Hibernation-safe Async Job Poller (Zero HTTP Timeout for Prompt Enhancer, Multi-Compare & Family Chat) =====
async function startAndPollJob(body, onTick) {
  const started = await api('/api/console/job', body);
  if (started.status === 'done') return started.result || {};
  if (started.status === 'error') throw new Error(started.error || '执行失败');
  const jobId = started.jobId;
  if (!jobId) throw new Error('未获取到异步任务 ID');
  const deadline = Date.now() + 170000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1200));
    if (onTick) onTick(started.engine || '');
    const polled = await api('/api/console/job?id=' + encodeURIComponent(jobId));
    if (polled.status === 'done') return polled.result || {};
    if (polled.status === 'error') throw new Error(polled.error || '执行失败');
  }
  throw new Error('等待超时，请稍后重试');
}

// ===== WebAuthn Passkey (Face ID / Touch ID) Helpers =====
function b64uToBuf(b64u) {
  const norm = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
function bufToB64u(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
}

let activePairTimer = null;
let activePairState = null;

function guessDefaultDeviceLabel() {
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone Safari';
  if (/iPad/i.test(ua)) return 'iPad Safari';
  if (/Macintosh/i.test(ua)) return 'Mac Safari';
  if (/Android/i.test(ua)) return 'Android 浏览器';
  return '新设备浏览器';
}

function stopDevicePairingPoll() {
  if (activePairTimer) {
    clearInterval(activePairTimer);
    activePairTimer = null;
  }
  activePairState = null;
  const box = document.getElementById('pairActiveBox');
  if (box) box.hidden = true;
}

async function beginDevicePairing() {
  stopDevicePairingPoll();
  authErr.textContent = '';
  const inp = document.getElementById('pairDeviceInput');
  const deviceLabel = (inp?.value || '').trim() || guessDefaultDeviceLabel();
  if (inp && !inp.value.trim()) inp.value = deviceLabel;
  try {
    const res = await fetch('/api/console/pair/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ deviceLabel }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || '发起配对失败');
    activePairState = { code: data.code, displayCode: data.displayCode, pollSecret: data.pollSecret, expiresAt: data.expiresAt };
    document.getElementById('pairCodeText').textContent = data.displayCode;
    document.getElementById('pairCodeOwnerHint').textContent = data.code;
    document.getElementById('pairCodeFamilyHint').textContent = data.code;
    document.getElementById('pairActiveBox').hidden = false;

    const tick = async () => {
      if (!activePairState) return;
      const leftSec = Math.max(0, Math.ceil((activePairState.expiresAt - Date.now()) / 1000));
      const cdEl = document.getElementById('pairCountdownText');
      if (cdEl) cdEl.textContent = leftSec > 0 ? '等待主人批准中（剩余 ' + leftSec + ' 秒）…' : '配对码已过期，请点「重新生成」';
      if (leftSec <= 0) {
        stopDevicePairingPoll();
        authErr.textContent = '配对码已过期，请重新点击「请求登录」';
        return;
      }
      try {
        const pr = await fetch('/api/console/pair/poll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ code: activePairState.code, pollSecret: activePairState.pollSecret }),
        });
        const pd = await pr.json();
        if (pd.status === 'claimed') {
          stopDevicePairingPoll();
          isAuthed = true;
          await loadState();
          toast('✅ 安全配对成功（' + (pd.label || '已登录') + '）！建议立刻点顶栏「绑定刷脸」');
        } else if (pd.status === 'rejected') {
          stopDevicePairingPoll();
          authErr.textContent = '主人已拒绝本次登录请求';
        } else if (pd.status === 'expired') {
          stopDevicePairingPoll();
          authErr.textContent = '配对码已过期，请重新点击「请求登录」';
        }
      } catch {
        // transient network hiccup; next poll retries
      }
    };
    tick();
    activePairTimer = setInterval(tick, 1500);
  } catch (err) {
    authErr.textContent = err.message || '发起配对失败';
  }
}

async function checkPasskeyAvailability() {
  const btn = document.getElementById('passkeyLoginBtn');
  if (!btn || !window.PublicKeyCredential) return;
  try {
    const res = await fetch('/api/console/passkey/auth-options', { method: 'POST', credentials: 'same-origin' });
    const data = await res.json();
    btn.hidden = !data.available;
  } catch {
    btn.hidden = true;
  }
}

async function performPasskeyLogin() {
  if (!window.PublicKeyCredential) { toast('当前浏览器不支持 Face ID / Passkey'); return; }
  authErr.textContent = '';
  try {
    const optRes = await fetch('/api/console/passkey/auth-options', { method: 'POST', credentials: 'same-origin' });
    const opts = await optRes.json();
    if (!opts.available || !opts.challenge) { authErr.textContent = '尚未绑定任何 Face ID / Passkey'; return; }
    const cred = await navigator.credentials.get({
      publicKey: {
        challenge: b64uToBuf(opts.challenge),
        rpId: opts.rpId,
        timeout: opts.timeout || 60000,
        userVerification: 'preferred',
        allowCredentials: (opts.allowCredentials || []).map((c) => ({ type: 'public-key', id: b64uToBuf(c.id) })),
      },
    });
    if (!cred) throw new Error('已取消认证');
    const verRes = await fetch('/api/console/passkey/auth-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        challenge: opts.challenge,
        credentialId: bufToB64u(cred.rawId),
        authenticatorData: bufToB64u(cred.response.authenticatorData),
        clientDataJSON: bufToB64u(cred.response.clientDataJSON),
        signature: bufToB64u(cred.response.signature),
      }),
    });
    const ver = await verRes.json();
    if (!verRes.ok || !ver.ok) throw new Error(ver.error || '刷脸验证失败');
    isAuthed = true;
    await loadState();
    toast('🔓 刷脸登录成功：' + (ver.label || '欢迎回来'));
  } catch (err) {
    authErr.textContent = 'Face ID 登录失败：' + (err.message || String(err));
  }
}

async function bindDevicePasskey(customLabel) {
  if (!window.PublicKeyCredential) { toast('请在 Safari / Chrome 等支持 Passkey 的浏览器中绑定'); return; }
  try {
    const opts = await api('/api/console/passkey/register-options', { label: customLabel || '' });
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge: b64uToBuf(opts.challenge),
        rp: opts.rp,
        user: {
          id: new TextEncoder().encode(opts.user.id),
          name: opts.user.name,
          displayName: opts.user.displayName,
        },
        pubKeyCredParams: opts.pubKeyCredParams,
        timeout: opts.timeout || 60000,
        attestation: 'none',
        authenticatorSelection: opts.authenticatorSelection,
        excludeCredentials: (opts.excludeCredentials || []).map((c) => ({ type: 'public-key', id: b64uToBuf(c.id) })),
      },
    });
    if (!cred) throw new Error('已取消绑定');
    let spki = '';
    if (cred.response && typeof cred.response.getPublicKey === 'function') {
      const pk = cred.response.getPublicKey();
      if (pk) spki = bufToB64u(pk);
    }
    const ver = await api('/api/console/passkey/register-verify', {
      challenge: opts.challenge,
      attestationObject: bufToB64u(cred.response.attestationObject),
      clientDataJSON: bufToB64u(cred.response.clientDataJSON),
      publicKeySpki: spki,
      label: customLabel || opts.user.name,
    });
    if (ver.ok) {
      toast('✅ Face ID / Touch ID 已绑定！之后存纯净 /console 书签即可刷脸直进');
      await loadState(true);
    }
  } catch (err) {
    toast('绑定 Face ID 失败：' + (err.message || String(err)));
  }
}

// ===== Family Isolated 2-Tab View Controller =====
let familyPendingFiles = [];
let familyActiveTab = 'chat';

function renderFamilyPendingFiles() {
  const host = document.getElementById('familyFilesChips');
  if (!host) return;
  clearEl(host);
  host.hidden = familyPendingFiles.length === 0;
  for (let i = 0; i < familyPendingFiles.length; i++) {
    const f = familyPendingFiles[i];
    const chip = document.createElement('span');
    chip.className = 'att-chip';
    chip.textContent = (f.mimeType.startsWith('image/') ? '🖼️ ' : '📄 ') + f.name;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'att-chip-del';
    del.textContent = '×';
    del.addEventListener('click', () => { familyPendingFiles.splice(i, 1); renderFamilyPendingFiles(); });
    chip.appendChild(del);
    host.appendChild(chip);
  }
}

function switchFamilyTab(tab) {
  familyActiveTab = tab === 'sessions' ? 'sessions' : 'chat';
  for (const b of document.querySelectorAll('#familyNav .nav-l2-btn')) {
    b.classList.toggle('active', b.dataset.ftab === familyActiveTab);
  }
  document.getElementById('panel-family-chat').hidden = familyActiveTab !== 'chat';
  document.getElementById('panel-family-sessions').hidden = familyActiveTab !== 'sessions';
}

function renderFamilyState(s) {
  const auth = s.auth || {};
  const gr = auth.guardrails || {};
  document.getElementById('familyHeaderTitle').textContent = '家庭 AI 助手 · ' + (auth.label || '成员');
  if (activationNotice) {
    const fb = document.getElementById('familyActivateBanner');
    if (fb) { fb.textContent = activationNotice; fb.hidden = false; }
  }
  const blockedTxt = (gr.blockedPaths || []).length > 0 ? ' · 已屏蔽敏感目录（' + gr.blockedPaths.slice(0, 3).join(' / ') + ' 等）' : '';
  document.getElementById('familyGuardrailBanner').textContent = '🛡️ 独立私密空间：对话仅本人可见，不推送主人微信' + blockedTxt;

  document.getElementById('familyPickFileBtn').hidden = gr.allowMediaUpload === false;
  document.getElementById('familyEnhanceBtn').hidden = gr.allowPromptEnhance === false;

  // Dynamic engine selector chips (unconstrained across allowed online engines)
  const rHost = document.getElementById('familyRouteChips');
  clearEl(rHost);
  const routes = s.routes || [];
  document.getElementById('familyEngineHint').textContent = routes.length ? '在线 ' + routes.length + ' 个引擎可随时切换' : '当前暂无在线引擎';
  for (const rt of routes) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (rt.active ? ' active' : '');
    b.textContent = rt.label;
    if (rt.sub) { const sm = document.createElement('small'); sm.textContent = rt.sub; b.appendChild(sm); }
    b.addEventListener('click', () => runAction('family_route', { target: rt.id }));
    rHost.appendChild(b);
  }

  // Active isolated chat transcript
  const sess = s.activeSession || { id: '', name: '默认对话' };
  document.getElementById('familySessTitle').textContent = '💬 ' + sess.name;
  const chatHost = document.getElementById('familyChatHost');
  clearEl(chatHost);
  const entries = (s.activeTranscript && s.activeTranscript.entries) || [];
  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '在下方输入问题，或点「✨ 增强提示词」把一句话变成专业脚本再发送。';
    chatHost.appendChild(empty);
  } else {
    for (const e of entries) {
      const card = document.createElement('div');
      card.className = 'msg-card ' + (e.role === 'user' ? 'msg-user' : 'msg-assistant');
      const head = document.createElement('div');
      head.className = 'msg-head';
      const rl = document.createElement('span');
      rl.className = 'msg-role ' + (e.role === 'user' ? 'user' : 'assistant');
      rl.textContent = e.role === 'user' ? '我' : ('AI 回复' + (e.engine ? ' · ' + e.engine : ''));
      const tm = document.createElement('span');
      tm.className = 'msg-time';
      tm.textContent = fmtBjDateTime(e.created_at);
      head.append(rl, tm);
      const bd = document.createElement('div');
      bd.className = 'msg-body';
      appendRichText(bd, String(e.content || ''), '');
      const ft = document.createElement('div');
      ft.className = 'msg-foot';
      if (e.readerToken) {
        const rb = document.createElement('button');
        rb.type = 'button';
        rb.className = 'btn btn-sm btn-primary';
        rb.textContent = '📖 精排阅览页';
        rb.addEventListener('click', () => pushSheetEmbed('/r/' + encodeURIComponent(e.readerToken), '📖 精排阅览页', true));
        ft.appendChild(rb);
      }
      const cp = document.createElement('button');
      cp.type = 'button';
      cp.className = 'btn btn-sm';
      cp.textContent = '复制';
      cp.addEventListener('click', () => copyTextToClipboard(String(e.content || '')));
      ft.appendChild(cp);
      card.append(head, bd, ft);
      chatHost.appendChild(card);
    }
    chatHost.scrollTop = chatHost.scrollHeight;
  }

  // Family isolated sessions list
  const sHost = document.getElementById('familySessList');
  clearEl(sHost);
  const sList = s.sessions || [];
  document.getElementById('familySessCount').textContent = '共 ' + sList.length + ' 个对话';
  for (const fs of sList) {
    const row = document.createElement('div');
    row.className = 'sess-item' + (fs.status === 'active' ? ' active' : '');
    const main = document.createElement('div');
    main.className = 'sess-main';
    const nm = document.createElement('div');
    nm.className = 'sess-name';
    nm.textContent = fs.name;
    const sub = document.createElement('div');
    sub.className = 'sess-sub';
    sub.textContent = (fs.messageCount || 0) + ' 条消息 · ' + fmtBjDateTime(fs.updatedAt);
    main.append(nm, sub);
    main.addEventListener('click', async () => {
      await runAction('family_use', { sessionId: fs.id });
      switchFamilyTab('chat');
    });
    const renBtn = document.createElement('button');
    renBtn.type = 'button';
    renBtn.className = 'btn btn-sm';
    renBtn.textContent = '改名';
    renBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const next = window.prompt('输入新对话名称：', fs.name);
      if (next && next.trim()) runAction('family_rename', { sessionId: fs.id, name: next.trim() });
    });
    row.append(main, renBtn);
    sHost.appendChild(row);
  }
}

// ===== Extended 5-Phase Interactive Controllers =====
let pendingDispatchFiles = [];
let editingMacroId = '';
let activeLiveTaskMsgId = '';
let wsBrowseMode = 'files';
let wsBrowseSubpath = '';

function fmtBytes(n) {
  const b = Number(n || 0);
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  return (b / (1024 * 1024)).toFixed(2) + ' MB';
}

function renderPendingFilesChips() {
  const host = document.getElementById('dispatchFilesChips');
  if (!host) return;
  clearEl(host);
  host.hidden = pendingDispatchFiles.length === 0;
  for (let i = 0; i < pendingDispatchFiles.length; i++) {
    const f = pendingDispatchFiles[i];
    const chip = document.createElement('span');
    chip.className = 'att-chip';
    chip.textContent = (f.mimeType.startsWith('image/') ? '🖼️ ' : '📄 ') + f.name + ' (' + fmtBytes(f.size) + ')';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'att-chip-del';
    del.textContent = '×';
    del.addEventListener('click', () => {
      pendingDispatchFiles.splice(i, 1);
      renderPendingFilesChips();
    });
    chip.appendChild(del);
    host.appendChild(chip);
  }
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

// --- Multi-Tenant Visa & Passkey Center ---
function renderVisasPanel(s) {
  const host = document.getElementById('visasListHost');
  const hint = document.getElementById('visaSummaryHint');
  if (!host) return;
  clearEl(host);
  if (s?.auth && !s.auth.isMaster) {
    if (hint) hint.textContent = '🔒 当前为受限会话，仅支持在微信发「控制台」或通过主人 Face ID 进入后管理签证与 Passkey。';
    return;
  }
  const visas = s.visas || [];
  const pks = s.passkeys || [];
  if (hint) hint.textContent = '当前有效签证 ' + visas.length + ' 张 · 已绑定 Face ID / Passkey ' + pks.length + ' 台（不限配额，按围栏硬隔离）';
  if (visas.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '暂未签发多租户签证，点右上角「+ 签发签证 / 绑定 Face ID」为自己或家人签发一次性激活链接。';
    host.appendChild(empty);
    return;
  }
  for (const v of visas) {
    const card = document.createElement('div');
    card.className = 'visa-card' + (v.status === 'paused' ? ' paused' : '');
    const top = document.createElement('div');
    top.className = 'pipe-top';
    const b = document.createElement('span');
    b.className = 'badge ' + (v.role === 'family' ? 'ok' : v.role === 'owner_master' ? 'info' : 'warn');
    b.textContent =
      (v.role === 'family' ? '👨‍👩‍👧 家人受限签证' : v.role === 'owner_master' ? '👑 主人高权限签证' : '🔑 主人自用（受限）') +
      (v.status === 'paused' ? ' · 已暂停' : '');
    const tm = document.createElement('span');
    tm.className = 'muted';
    tm.textContent = '到期 ' + fmtBjDateTime(v.expiresAt);
    top.append(b, tm);

    const title = document.createElement('div');
    title.className = 'pipe-preview';
    title.textContent = v.label;

    const meta = document.createElement('div');
    meta.className = 'muted';
    const gr = v.guardrails || {};
    meta.textContent =
      v.role === 'family'
        ? '允许引擎：' + ((gr.allowedEngines || []).length ? gr.allowedEngines.join('、') : '全部在线引擎（可动态切换）') +
          ' · 禁止路径：' + ((gr.blockedPaths || []).join(', ') || '默认敏感目录')
        : '独立加密 Cookie（零 URL 密钥）' + (v.lastUsedAt ? ' · 最近活跃 ' + fmtBjDateTime(v.lastUsedAt) : '');

    const ops = document.createElement('div');
    ops.className = 'pipe-ops';
    const pauseBtn = document.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'btn btn-sm';
    pauseBtn.textContent = v.status === 'paused' ? '▶ 恢复' : '⏸ 暂停';
    pauseBtn.addEventListener('click', () => runAction('update_visa', { id: v.id, status: v.status === 'paused' ? 'active' : 'paused' }));

    const revBtn = document.createElement('button');
    revBtn.type = 'button';
    revBtn.className = 'btn btn-sm btn-danger';
    revBtn.textContent = '吊销';
    revBtn.addEventListener('click', () => runAction('revoke_visa', { id: v.id }));

    ops.append(pauseBtn, revBtn);
    card.append(top, title, meta, ops);
    host.appendChild(card);
  }
}

function renderBookmarksPanel(s) {
  const host = document.getElementById('bookmarksListHost');
  if (!host) return;
  clearEl(host);
  const list = s.bookmarks || [];
  if (list.length === 0) return;
  const lbl = document.createElement('div');
  lbl.className = 'form-lbl';
  lbl.textContent = '历史会话登录凭据（微信 / 旧链接）';
  host.appendChild(lbl);
  for (const bk of list) {
    const row = document.createElement('div');
    row.className = 'node-item';
    const main = document.createElement('div');
    main.className = 'node-main';
    const t = document.createElement('div');
    t.className = 'node-title';
    t.textContent = (bk.kind === 'bookmark' ? '🔑 ' : '💬 ') + bk.label;
    const sub = document.createElement('div');
    sub.className = 'node-sub';
    sub.textContent = '创建于 ' + fmtBjDateTime(bk.createdAt) + ' · 过期 ' + fmtBjDateTime(bk.expiresAt);
    main.append(t, sub);
    if (s?.auth?.isMaster !== false) {
      const revBtn = document.createElement('button');
      revBtn.type = 'button';
      revBtn.className = 'btn btn-sm btn-danger';
      revBtn.textContent = '作废';
      revBtn.addEventListener('click', () => runAction('revoke_bookmark', { id: bk.id }));
      row.append(main, revBtn);
    } else {
      row.append(main);
    }
    host.appendChild(row);
  }
}

function openVisaCenterSheet() {
  openToolSheet('🛂 签证与安全中心', '零密钥设备配对审批 · Face ID 刷脸登录 · 家人隔离沙箱与目录围栏', (body, footOps) => {
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    // Section 0 (Master only): Live Pending Pattern A Device Pairing Requests
    const pendingList = (!isFamilyMode && lastState?.auth?.isMaster !== false && Array.isArray(lastState?.pendingPairings))
      ? lastState.pendingPairings
      : [];
    if (pendingList.length > 0) {
      const pWrap = document.createElement('div');
      pWrap.className = 'form-stack';
      const pTitle = document.createElement('strong');
      pTitle.textContent = '⏳ 待审批设备配对请求（' + pendingList.length + '）';
      pWrap.appendChild(pTitle);
      const familyVisas = (lastState?.visas || []).filter((v) => v.role === 'family' && v.status === 'active');
      for (const pr of pendingList) {
        const card = document.createElement('div');
        card.className = 'pair-pending-card';
        const head = document.createElement('strong');
        head.textContent = '📱 排队号 ' + pr.displayCode + ' · ' + pr.deviceLabel;
        const bindSel = document.createElement('select');
        const optOwner = document.createElement('option');
        optOwner.value = 'owner_master';
        optOwner.textContent = '👑 批准为主人高权限设备（随后可绑主人 Face ID）';
        bindSel.appendChild(optOwner);
        const optNewFam = document.createElement('option');
        optNewFam.value = 'new_family';
        optNewFam.textContent = '👨‍👩‍👧 新建默认家人隔离签证（禁止 inote/personal + Mac 独立沙箱）';
        bindSel.appendChild(optNewFam);
        for (const fv of familyVisas) {
          const o = document.createElement('option');
          o.value = 'visa:' + fv.id;
          o.textContent = '👨‍👩‍👧 绑定到已有家人签证：' + fv.label;
          bindSel.appendChild(o);
        }
        const ops = document.createElement('div');
        ops.className = 'pipe-ops';
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'btn btn-sm btn-primary';
        okBtn.textContent = '✅ 确认批准';
        okBtn.addEventListener('click', async () => {
          const v = bindSel.value;
          const payload = v === 'owner_master'
            ? { code: pr.code, mode: 'owner_master' }
            : v === 'new_family'
              ? { code: pr.code, mode: 'family' }
              : { code: pr.code, visaId: v.slice(5) };
          await runAction('approve_pairing', payload);
          openVisaCenterSheet();
        });
        const noBtn = document.createElement('button');
        noBtn.type = 'button';
        noBtn.className = 'btn btn-sm btn-danger';
        noBtn.textContent = '✕ 拒绝';
        noBtn.addEventListener('click', async () => {
          await runAction('reject_pairing', { code: pr.code });
          openVisaCenterSheet();
        });
        ops.append(okBtn, noBtn);
        card.append(head, bindSel, ops);
        pWrap.appendChild(card);
      }
      wrap.appendChild(pWrap);
    }

    // Section 1: Face ID / Touch ID Passkey binding (auto-detect WeChat WebView which blocks WebAuthn on iOS)
    const isWeChatWebView = /MicroMessenger/i.test(navigator.userAgent || '');
    const pkCard = document.createElement('div');
    pkCard.className = 'summary-box form-stack';
    const pkTitle = document.createElement('strong');
    pkTitle.textContent = '🔐 1. 绑定本机 Face ID / Touch ID（推荐）';
    const pkDesc = document.createElement('div');
    pkDesc.className = 'muted';
    if (isWeChatWebView) {
      const publicUrl = (lastState?.appOrigin || location.origin) + '/console';
      pkDesc.textContent = '苹果 iOS 禁止微信内置浏览器调用 Face ID。请用 Safari 打开公开裸地址（不含任何密钥）→ 点「📱 请求登录」→ 主人在微信回复「批准 6位码」（或回本页点批准）→ 在 Safari 里绑定刷脸，全程零密钥暴露！';
      const copyPubBtn = document.createElement('button');
      copyPubBtn.type = 'button';
      copyPubBtn.className = 'btn btn-primary';
      copyPubBtn.textContent = '📋 复制公开裸地址 /console（零密钥）';
      copyPubBtn.addEventListener('click', () => copyTextToClipboard(publicUrl));
      pkCard.append(pkTitle, pkDesc, copyPubBtn);
    } else {
      pkDesc.textContent = '绑定后，浏览器书签或 iPhone 桌面图标只需存公开裸地址 /console（零泄露风险），随时刷脸 0.3 秒直进！';
      const pkRow = document.createElement('div');
      pkRow.className = 'row';
      const pkLblInp = document.createElement('input');
      pkLblInp.type = 'text';
      pkLblInp.maxLength = 48;
      pkLblInp.value = isFamilyMode ? ((lastState?.auth?.label || '我的') + ' Face ID') : '主人的 iPhone / Mac Face ID';
      const pkBindBtn = document.createElement('button');
      pkBindBtn.type = 'button';
      pkBindBtn.className = 'btn btn-primary';
      pkBindBtn.textContent = '绑定刷脸';
      pkBindBtn.addEventListener('click', () => bindDevicePasskey(pkLblInp.value.trim()));
      pkRow.append(pkLblInp, pkBindBtn);
      pkCard.append(pkTitle, pkDesc, pkRow);
    }

    const pks = lastState?.passkeys || [];
    if (pks.length > 0) {
      const pkList = document.createElement('div');
      pkList.className = 'pipe-list';
      for (const p of pks) {
        const r = document.createElement('div');
        r.className = 'node-item';
        const m = document.createElement('div');
        m.className = 'node-main';
        m.textContent = '🔑 ' + p.label + '（' + (p.role === 'family' ? '家人' : '主人') + '）';
        const d = document.createElement('button');
        d.type = 'button';
        d.className = 'btn btn-sm btn-danger';
        d.textContent = '移除';
        d.addEventListener('click', async () => {
          await runAction('delete_passkey', { credentialId: p.credentialId });
          openVisaCenterSheet();
        });
        r.append(m, d);
        pkList.appendChild(r);
      }
      pkCard.appendChild(pkList);
    }
    wrap.appendChild(pkCard);

    // Section 2: Create Family Visa Rule Card (Zero-URL Pattern A!)
    if (!isFamilyMode && lastState?.auth?.isMaster !== false) {
      const issueWrap = document.createElement('div');
      issueWrap.className = 'form-stack sec-block';
      const itTitle = document.createElement('strong');
      itTitle.textContent = '🛂 2. 预建家人签证规则卡（零链接，配对码审批接入）';

      const roleSel = document.createElement('select');
      for (const opt of [
        { v: 'family', t: '👨‍👩‍👧 家人隔离签证（独立沙箱 + 动态切引擎 + 目录围栏）' },
        { v: 'owner_standard', t: '🔑 主人自用受限签证（可用控制台，不可管理签证）' },
      ]) {
        const o = document.createElement('option');
        o.value = opt.v;
        o.textContent = opt.t;
        roleSel.appendChild(o);
      }

      const nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.maxLength = 48;
      nameInp.placeholder = '持证人备注（如：老婆的 iPhone）';

      const familyCfg = document.createElement('div');
      familyCfg.className = 'form-stack';

      const engLbl = document.createElement('label');
      engLbl.className = 'form-lbl';
      engLbl.textContent = '允许动态选择的引擎（不勾选 = 允许自由切换全部在线引擎）';
      const engHost = document.createElement('div');
      engHost.className = 'check-chips';
      const selectedEngines = new Set();
      for (const w of (lastState?.workers || [])) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'check-chip';
        const rawLbl = w.label || w.workerId;
        chip.textContent = rawLbl.toLowerCase().includes('(' + w.runtime.toLowerCase() + ')') ? rawLbl : rawLbl + ' (' + w.runtime + ')';
        chip.addEventListener('click', () => {
          if (selectedEngines.has(w.workerId)) {
            selectedEngines.delete(w.workerId);
            chip.classList.remove('active');
          } else {
            selectedEngines.add(w.workerId);
            chip.classList.add('active');
          }
        });
        engHost.appendChild(chip);
      }

      const blkLbl = document.createElement('label');
      blkLbl.className = 'form-lbl';
      blkLbl.textContent = '🛡️ 禁止访问目录围栏（Mac 端同步强制独立空沙箱目录运行）';
      const blkInp = document.createElement('input');
      blkInp.type = 'text';
      blkInp.value = 'inote/personal, personal, .env, .ssh';

      const featRow = document.createElement('div');
      featRow.className = 'check-chips';
      const featFlags = { allowPromptEnhance: true, allowMediaUpload: true, allowMacros: true };
      for (const f of [
        { k: 'allowPromptEnhance', l: '✨ 提示词增强' },
        { k: 'allowMediaUpload', l: '📎 上传图/文件' },
        { k: 'allowMacros', l: '🎯 安全快捷宏' },
      ]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'check-chip active';
        b.textContent = f.l;
        b.addEventListener('click', () => {
          featFlags[f.k] = !featFlags[f.k];
          b.classList.toggle('active', featFlags[f.k]);
        });
        featRow.appendChild(b);
      }

      familyCfg.append(engLbl, engHost, blkLbl, blkInp, featRow);
      roleSel.addEventListener('change', () => {
        familyCfg.hidden = roleSel.value !== 'family';
      });

      const mintBtn = document.createElement('button');
      mintBtn.type = 'button';
      mintBtn.className = 'btn btn-primary';
      mintBtn.textContent = '🛡️ 创建签证规则卡';

      const outBox = document.createElement('div');
      outBox.className = 'summary-box form-stack';
      outBox.hidden = true;
      const hintTxt = document.createElement('div');
      hintTxt.className = 'muted';
      const cpPubBtn = document.createElement('button');
      cpPubBtn.type = 'button';
      cpPubBtn.className = 'btn btn-sm btn-primary';
      cpPubBtn.textContent = '📋 复制公开地址 /console 发给家人（不含任何密钥）';
      cpPubBtn.addEventListener('click', () => copyTextToClipboard((lastState?.appOrigin || location.origin) + '/console'));
      outBox.append(hintTxt, cpPubBtn);

      mintBtn.addEventListener('click', async () => {
        mintBtn.disabled = true;
        try {
          const blockedPaths = blkInp.value.split(/[,，;；\\n]+/).map((x) => x.trim()).filter(Boolean);
          const res = await api('/api/console/action', {
            action: 'mint_visa',
            role: roleSel.value,
            label: nameInp.value.trim(),
            guardrails: {
              allowedEngines: Array.from(selectedEngines),
              blockedPaths,
              ...featFlags,
            },
          });
          if (res.state) renderState(res.state);
          hintTxt.textContent = '✅ 已创建「' + (res.visa?.label || '新签证') + '」！让家人在 Safari 打开公开裸地址 /console 点「📱 请求登录」报出 6 位码，然后你在本页顶部（或微信发「批准家人 6位码 ' + (res.visa?.label || '') + '」）批准即可！';
          outBox.hidden = false;
          toast('签证规则卡已创建（零密钥链接）');
        } catch (err) {
          toast('创建失败：' + err.message);
        } finally {
          mintBtn.disabled = false;
        }
      });

      issueWrap.append(itTitle, roleSel, nameInp, familyCfg, mintBtn, outBox);
      wrap.appendChild(issueWrap);

      const revFamBtn = document.createElement('button');
      revFamBtn.type = 'button';
      revFamBtn.className = 'btn btn-sm btn-danger';
      revFamBtn.textContent = '🛑 吊销全部家人签证';
      revFamBtn.addEventListener('click', async () => {
        await runAction('revoke_family_visas', {});
        openVisaCenterSheet();
      });

      let armedNuclear = false;
      const nukeBtn = document.createElement('button');
      nukeBtn.type = 'button';
      nukeBtn.className = 'btn btn-sm btn-danger';
      nukeBtn.textContent = '☢️ 清零全部会话+Face ID';
      nukeBtn.addEventListener('click', async () => {
        if (!armedNuclear) {
          armedNuclear = true;
          nukeBtn.textContent = '⚠️ 再次点击确认清零所有设备';
          toast('再次点击将吊销全部签证、Cookie 及已绑定的 Face ID');
          return;
        }
        await runAction('revoke_all_visas', { includePasskeys: true });
        isAuthed = false;
        renderAuthGate();
      });
      footOps.append(revFamBtn, nukeBtn);
    }

    body.appendChild(wrap);
  }, 'full');
}

// --- Phase 1: Interactive Multi-Turn Prompt Enhancer Workbench ---
function openPromptEnhanceSheet(initialDraft = '') {
  let category = 'auto';
  let currentPrompt = '';
  let version = 0;
  let history = [];
  let suggestions = [];

  openToolSheet('✨ 提示词增强工作台', '一句话 → 专业详尽可执行提示词 · 支持多轮交互微调', (body, footOps) => {
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const catRow = document.createElement('div');
    catRow.className = 'search-filters';
    const cats = [
      { id: 'auto', label: '🤖 自动识别' },
      { id: 'video', label: '🎬 视频分镜' },
      { id: 'code', label: '💻 编程开发' },
      { id: 'finance', label: '📈 投研分析' },
      { id: 'writing', label: '✍️ 文案写作' },
    ];
    for (const c of cats) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'filter-pill' + (c.id === category ? ' active' : '');
      b.textContent = c.label;
      b.addEventListener('click', () => {
        category = c.id;
        for (const p of catRow.querySelectorAll('.filter-pill')) p.classList.remove('active');
        b.classList.add('active');
      });
      catRow.appendChild(b);
    }

    const draftLbl = document.createElement('label');
    draftLbl.className = 'form-lbl';
    draftLbl.textContent = '一句话想法（越简单越好，专业细节交给 AI 补全）';
    const draftInp = document.createElement('textarea');
    draftInp.placeholder = '例如：帮我做一段猫咪把旧快递箱改造成太空舱的无声短视频…';
    draftInp.value = initialDraft || '';

    const genBtn = document.createElement('button');
    genBtn.type = 'button';
    genBtn.className = 'btn btn-primary';
    genBtn.textContent = '✨ 生成专业提示词';

    const resultSection = document.createElement('div');
    resultSection.className = 'form-stack sec-block';
    resultSection.hidden = true;

    const noteBox = document.createElement('div');
    noteBox.className = 'summary-box';

    const resLbl = document.createElement('label');
    resLbl.className = 'form-lbl';
    resLbl.textContent = '增强后提示词（可直接手改，也可在下方继续提修改意见）';
    const resArea = document.createElement('textarea');
    resArea.className = 'pe-box';

    const suggestHost = document.createElement('div');
    suggestHost.className = 'pe-suggest';

    const refineRow = document.createElement('div');
    refineRow.className = 'row';
    const refineInp = document.createElement('input');
    refineInp.type = 'text';
    refineInp.placeholder = '继续提修改意见（如：节奏加快、加个反转结尾、改成 15 秒）…';
    const refineBtn = document.createElement('button');
    refineBtn.type = 'button';
    refineBtn.className = 'btn btn-primary';
    refineBtn.textContent = '迭代修改';
    refineRow.append(refineInp, refineBtn);

    resultSection.append(noteBox, resLbl, resArea, suggestHost, refineRow);
    wrap.append(catRow, draftLbl, draftInp, genBtn, resultSection);
    body.appendChild(wrap);

    const runEnhance = async (isRefine, customRefineText) => {
      const draftText = draftInp.value.trim();
      const refText = (customRefineText !== undefined ? customRefineText : refineInp.value).trim();
      if (!isRefine && !draftText) { toast('请先输入你的想法'); return; }
      if (isRefine && !refText) { toast('请输入修改意见'); return; }

      genBtn.disabled = true;
      refineBtn.disabled = true;
      const prevTxt = isRefine ? refineBtn.textContent : genBtn.textContent;
      if (isRefine) refineBtn.textContent = '迭代中…';
      else genBtn.textContent = 'AI 正在扩展专业维度…';

      try {
        let elapsedTicks = 0;
        const res = await startAndPollJob(
          {
            op: 'prompt_enhance',
            draft: draftText,
            category,
            currentPrompt: isRefine ? (resArea.value.trim() || currentPrompt) : '',
            refinement: isRefine ? refText : '',
            history,
          },
          (eng) => {
            elapsedTicks++;
            const lbl = 'AI 正在扩展专业维度' + (eng ? '（' + eng + '）' : '') + ' · ' + Math.round(elapsedTicks * 1.2) + 's…';
            if (isRefine) refineBtn.textContent = '迭代中 ' + Math.round(elapsedTicks * 1.2) + 's';
            else genBtn.textContent = lbl;
          },
        );
        version++;
        currentPrompt = res.enhancedPrompt || '';
        resArea.value = currentPrompt;
        resultSection.hidden = false;
        noteBox.textContent = '第 ' + version + ' 版（' + (res.engine || 'AI') + '）：' + (res.notes || '已生成');
        history.push({ role: 'user', content: isRefine ? refText : draftText });
        history.push({ role: 'assistant', content: currentPrompt.slice(0, 400) });
        if (isRefine) refineInp.value = '';

        suggestions = res.suggestions || [];
        clearEl(suggestHost);
        for (const sText of suggestions) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'pe-chip';
          chip.textContent = '+ ' + sText;
          chip.addEventListener('click', () => runEnhance(true, sText));
          suggestHost.appendChild(chip);
        }
        toast('已生成第 ' + version + ' 版专业提示词');
      } catch (err) {
        toast('增强失败：' + err.message);
      } finally {
        genBtn.disabled = false;
        refineBtn.disabled = false;
        if (isRefine) refineBtn.textContent = prevTxt;
        else genBtn.textContent = '🔄 重新生成';
      }
    };

    genBtn.addEventListener('click', () => runEnhance(false));
    refineBtn.addEventListener('click', () => runEnhance(true));
    refineInp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') runEnhance(true); });

    // One-handed bottom thumb bar actions
    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'btn btn-sm btn-primary';
    sendBtn.textContent = isFamilyMode ? '🚀 填入并发送' : '🚀 直接派发';
    sendBtn.addEventListener('click', async () => {
      const finalPrompt = (resArea.value || draftInp.value || '').trim();
      if (!finalPrompt) { toast('请先生成或填写提示词'); return; }
      if (isFamilyMode) {
        document.getElementById('familyInput').value = finalPrompt;
        closeDetailSheet();
        document.getElementById('familySendBtn').click();
      } else {
        await runAction('dispatch', { text: finalPrompt });
        closeDetailSheet();
      }
    });

    const saveMacroBtn = document.createElement('button');
    saveMacroBtn.type = 'button';
    saveMacroBtn.className = 'btn btn-sm';
    saveMacroBtn.textContent = '⭐ 存为快捷宏';
    saveMacroBtn.hidden = isFamilyMode;
    saveMacroBtn.addEventListener('click', async () => {
      const finalPrompt = (resArea.value || draftInp.value || '').trim();
      if (!finalPrompt) { toast('暂无可保存的提示词'); return; }
      const defaultName = (draftInp.value.trim() || '自定义提示词').slice(0, 18);
      const name = window.prompt('给这个快捷宏起个名字：', defaultName);
      if (!name || !name.trim()) return;
      await runAction('save_macro', { name: name.trim(), icon: category === 'video' ? '🎬' : category === 'finance' ? '📈' : category === 'code' ? '💻' : '✨', prompt: finalPrompt });
    });

    const fillBtn = document.createElement('button');
    fillBtn.type = 'button';
    fillBtn.className = 'btn btn-sm';
    fillBtn.textContent = '填入输入框';
    fillBtn.addEventListener('click', () => {
      const finalPrompt = (resArea.value || draftInp.value || '').trim();
      if (!finalPrompt) return;
      document.getElementById(isFamilyMode ? 'familyInput' : 'dispatchInput').value = finalPrompt;
      setSheetDetent('peek');
      toast('已填入输入框（可附带选图一起发）');
    });

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-sm';
    copyBtn.textContent = '📋 复制';
    copyBtn.addEventListener('click', () => copyTextToClipboard((resArea.value || draftInp.value || '').trim()));

    footOps.append(sendBtn, saveMacroBtn, fillBtn, copyBtn);
  }, 'full');
}

// --- Phase 1: Quick Macros Panel ---
function populateRouteAndWsSelects(s) {
  const routes = s.routes || [];
  const wss = s.workspaces || [];
  for (const selId of ['macroTargetSelect', 'jobTargetSelect']) {
    const sel = document.getElementById(selId);
    if (!sel) continue;
    const prev = sel.value;
    clearEl(sel);
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = '路由：跟随当前会话';
    sel.appendChild(defOpt);
    for (const r of routes) {
      const o = document.createElement('option');
      o.value = r.id;
      o.textContent = r.label;
      sel.appendChild(o);
    }
    if (prev) sel.value = prev;
  }
  for (const selId of ['macroWsSelect', 'jobWsSelect']) {
    const sel = document.getElementById(selId);
    if (!sel) continue;
    const prev = sel.value;
    clearEl(sel);
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = '工作区：默认';
    sel.appendChild(defOpt);
    for (const w of wss) {
      const o = document.createElement('option');
      o.value = w.name;
      o.textContent = w.label || w.name;
      sel.appendChild(o);
    }
    if (prev) sel.value = prev;
  }
}

function runMacroInteractive(m) {
  let finalPrompt = String(m.prompt || '');
  const vars = [];
  const re = /\\{\\{([^{}]{1,24})\\}\\}/g;
  let match;
  while ((match = re.exec(finalPrompt)) !== null) {
    if (!vars.includes(match[1])) vars.push(match[1]);
  }
  if (vars.length > 0) {
    for (const v of vars) {
      const val = window.prompt('请输入「' + v + '」的值（用于运行「' + m.name + '」）：', '');
      if (val === null) return;
      finalPrompt = finalPrompt.split('{{' + v + '}}').join(val.trim() || v);
    }
  }
  runAction('run_macro', { id: m.id, prompt: finalPrompt });
}

function renderMacrosPanel(s) {
  populateRouteAndWsSelects(s);
  const host = document.getElementById('macroListHost');
  if (!host) return;
  clearEl(host);
  const macros = s.macros || [];
  if (macros.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '暂无快捷宏，点击「+ 新建宏」或从提示词增强一键保存。';
    host.appendChild(empty);
    return;
  }
  for (const m of macros) {
    const card = document.createElement('div');
    card.className = 'macro-card';
    const head = document.createElement('div');
    head.className = 'macro-head';
    const title = document.createElement('div');
    title.className = 'macro-title';
    title.textContent = (m.icon || '⚡') + ' ' + m.name;
    const tag = document.createElement('span');
    tag.className = 'muted';
    tag.textContent = (m.target || '当前路由') + (m.use_count ? ' · ' + m.use_count + '次' : '');
    head.append(title, tag);

    const prev = document.createElement('div');
    prev.className = 'macro-preview';
    prev.textContent = m.prompt;

    const ops = document.createElement('div');
    ops.className = 'macro-ops';
    const runBtn = document.createElement('button');
    runBtn.type = 'button';
    runBtn.className = 'btn btn-sm btn-primary';
    runBtn.textContent = '▶ 运行';
    runBtn.addEventListener('click', () => runMacroInteractive(m));

    const enhBtn = document.createElement('button');
    enhBtn.type = 'button';
    enhBtn.className = 'btn btn-sm';
    enhBtn.textContent = '✨ 微调';
    enhBtn.addEventListener('click', () => openPromptEnhanceSheet(m.prompt));

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-sm';
    editBtn.textContent = '编辑';
    editBtn.addEventListener('click', () => {
      editingMacroId = m.id;
      document.getElementById('macroIconInput').value = m.icon || '⚡';
      document.getElementById('macroNameInput').value = m.name || '';
      document.getElementById('macroPromptInput').value = m.prompt || '';
      document.getElementById('macroTargetSelect').value = m.target || '';
      document.getElementById('macroWsSelect').value = m.workspace || '';
      document.getElementById('macroEditorBox').hidden = false;
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-sm btn-danger';
    delBtn.textContent = '删';
    delBtn.addEventListener('click', () => runAction('delete_macro', { id: m.id }));

    ops.append(runBtn, enhBtn, editBtn, delBtn);
    card.append(head, prev, ops);
    host.appendChild(card);
  }
}

// --- Phase 2: Live Execution Stream + Mid-Run Steer ---
function renderLiveStreamContent(inf, body) {
  clearEl(body);
  if (!inf) {
    const done = document.createElement('div');
    done.className = 'summary-box';
    done.textContent = '✅ 该任务已执行完毕或已中止，结果已回传微信，可在「会话」抽屉查看完整回复。';
    body.appendChild(done);
    return;
  }
  const topBox = document.createElement('div');
  topBox.className = 'summary-box';
  topBox.textContent = '节点：' + inf.workerId + ' · 已耗时 ' + fmtAge(inf.ageMs) + ' · 当前步骤：' + (inf.currentStep || '执行中') + (inf.stepCount ? '（第 ' + inf.stepCount + ' 步）' : '');
  body.appendChild(topBox);

  const logs = inf.liveLogs && inf.liveLogs.length > 0
    ? inf.liveLogs
    : [{ ts: inf.dispatchedAt || Date.now(), text: inf.currentStep || '等待节点推送执行步骤…' }];

  const list = document.createElement('div');
  list.className = 'live-log-list';
  for (const lg of logs) {
    const row = document.createElement('div');
    row.className = 'live-log-row';
    const ts = document.createElement('span');
    ts.className = 'live-log-ts';
    ts.textContent = fmtBjTime(lg.ts);
    const txt = document.createElement('div');
    txt.className = 'live-log-txt';
    txt.textContent = lg.text;
    row.append(ts, txt);
    list.appendChild(row);
  }
  body.appendChild(list);

  // Mid-run Steer box
  const steerWrap = document.createElement('div');
  steerWrap.className = 'form-stack sec-block';
  const lbl = document.createElement('label');
  lbl.className = 'form-lbl';
  lbl.textContent = '💬 中途插话 / 纠偏重派（立刻中止当前跑偏思路并按新指令继续）';
  const row = document.createElement('div');
  row.className = 'steer-bar';
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.placeholder = '输入纠正指令，例如：先别改代码，只给方案…';
  const sendSteer = document.createElement('button');
  sendSteer.type = 'button';
  sendSteer.className = 'btn btn-warn';
  sendSteer.textContent = '⚡ 纠偏重发';
  sendSteer.addEventListener('click', async () => {
    const txt = inp.value.trim();
    if (!txt) { toast('请输入纠偏指令'); return; }
    await runAction('steer_message', { messageId: inf.messageId, text: txt });
    closeDetailSheet();
  });
  row.append(inp, sendSteer);
  steerWrap.append(lbl, row);
  body.appendChild(steerWrap);
}

function openLiveStreamSheet(messageId) {
  const inf = (lastState?.pipeline?.inFlight || []).find((x) => x.messageId === messageId);
  openToolSheet('📺 实时执行直播', inf ? (inf.preview || '运行中任务') : '任务状态', (body, footOps) => {
    activeLiveTaskMsgId = messageId;
    renderLiveStreamContent(inf, body);
    const abortBtn = document.createElement('button');
    abortBtn.type = 'button';
    abortBtn.className = 'btn btn-sm btn-danger';
    abortBtn.textContent = '🛑 强制中止';
    abortBtn.addEventListener('click', async () => {
      await runAction('abort_message', { messageId });
      closeDetailSheet();
    });
    const grokBtn = document.createElement('button');
    grokBtn.type = 'button';
    grokBtn.className = 'btn btn-sm btn-warn';
    grokBtn.textContent = '⚡ 改转 Grok';
    grokBtn.addEventListener('click', async () => {
      await runAction('force_grok', { messageId });
      closeDetailSheet();
    });
    footOps.append(grokBtn, abortBtn);
  }, 'full');
}

function refreshActiveLiveStreamView(s) {
  if (!activeLiveTaskMsgId || document.getElementById('sheetToolView').hidden) return;
  const inf = (s.pipeline?.inFlight || []).find((x) => x.messageId === activeLiveTaskMsgId);
  const body = document.getElementById('sheetToolBody');
  // Avoid clobbering user typing inside the steer input
  if (document.activeElement && body.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  renderLiveStreamContent(inf, body);
}

// --- Phase 3: Scheduled Jobs Panel ---
function formatScheduleDesc(job) {
  if (job.schedule_kind === 'daily') return '每天 ' + job.time_hhmm + ' (北京时间)';
  if (job.schedule_kind === 'weekdays') return '工作日(一至五) ' + job.time_hhmm;
  if (job.schedule_kind === 'interval') return '每隔 ' + job.interval_minutes + ' 分钟';
  if (job.schedule_kind === 'once') return '一次性 ' + (job.run_at ? fmtBjDateTime(job.run_at) : '');
  return job.schedule_kind;
}

function renderScheduledJobsPanel(s) {
  const host = document.getElementById('jobsListHost');
  const runsHost = document.getElementById('jobRunsHost');
  const runsHint = document.getElementById('jobRunsHint');
  if (!host || !runsHost) return;
  clearEl(host);
  const jobs = s.scheduledJobs || [];
  if (jobs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '暂无定时任务。点击右上角「+ 新建定时任务」，例如工作日 16:15 自动推送收盘技术面报告到微信。';
    host.appendChild(empty);
  } else {
    for (const job of jobs) {
      const card = document.createElement('div');
      card.className = 'job-card' + (job.enabled ? '' : ' paused');
      const top = document.createElement('div');
      top.className = 'pipe-top';
      const badge = document.createElement('span');
      badge.className = 'badge ' + (job.enabled ? 'ok' : 'warn');
      badge.textContent = job.enabled ? '已启用 · ' + formatScheduleDesc(job) : '已暂停 · ' + formatScheduleDesc(job);
      const cnt = document.createElement('span');
      cnt.className = 'muted';
      cnt.textContent = '已跑 ' + (job.run_count || 0) + ' 次';
      top.append(badge, cnt);

      const title = document.createElement('div');
      title.className = 'pipe-preview';
      title.textContent = job.name;

      const meta = document.createElement('div');
      meta.className = 'muted';
      meta.textContent =
        (job.next_run_at ? '下次执行：' + fmtBjDateTime(job.next_run_at) : '无后续排期') +
        ' · 路由：' + (job.target || '默认') +
        (job.last_status ? ' · 上次：' + (job.last_status === 'ok' ? '成功' : '失败 ' + job.last_error) : '');

      const promptPrev = document.createElement('div');
      promptPrev.className = 'macro-preview';
      promptPrev.textContent = job.prompt;

      const ops = document.createElement('div');
      ops.className = 'pipe-ops';
      const runNow = document.createElement('button');
      runNow.type = 'button';
      runNow.className = 'btn btn-sm btn-primary';
      runNow.textContent = '▶ 立即试跑';
      runNow.addEventListener('click', () => runAction('run_job_now', { id: job.id }));

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn btn-sm';
      toggleBtn.textContent = job.enabled ? '⏸ 暂停' : '▶ 启用';
      toggleBtn.addEventListener('click', () => runAction('toggle_job', { id: job.id, enabled: !job.enabled }));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-sm btn-danger';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', () => runAction('delete_job', { id: job.id }));

      ops.append(runNow, toggleBtn, delBtn);
      card.append(top, title, meta, promptPrev, ops);
      host.appendChild(card);
    }
  }

  clearEl(runsHost);
  const runs = s.scheduledJobRuns || [];
  if (runsHint) runsHint.textContent = '最近 ' + runs.length + ' 条';
  if (runs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '暂无定时任务执行历史。';
    runsHost.appendChild(empty);
  } else {
    for (const r of runs) {
      const row = document.createElement('div');
      row.className = 'ev-row';
      const dot = document.createElement('span');
      dot.className = 'dot ev-dot ' + (r.status === 'ok' ? 'on' : 'err');
      const ts = document.createElement('span');
      ts.className = 'ev-ts';
      ts.textContent = fmtBjDateTime(r.ts);
      const body = document.createElement('div');
      body.className = 'ev-body';
      body.textContent = r.job_name + ' -> ' + (r.target || '默认') + (r.status === 'ok' ? ' · 已派发' : ' · 失败：' + r.error);
      row.append(dot, ts, body);
      runsHost.appendChild(row);
    }
  }
}

// --- Phase 4: Dual-Engine PK Panel & Comparison Sheet ---
function openPkResultSheet(pk) {
  let activeSide = 'a';
  let metaA = {};
  let metaB = {};
  try { metaA = JSON.parse(pk.meta_a || '{}'); } catch {}
  try { metaB = JSON.parse(pk.meta_b || '{}'); } catch {}

  openToolSheet('🔀 多模型对照评审', pk.target_a + ' vs ' + pk.target_b, (body, footOps) => {
    const qBox = document.createElement('div');
    qBox.className = 'summary-box';
    qBox.textContent = '问题：' + pk.prompt;

    const tabs = document.createElement('div');
    tabs.className = 'pk-tabs sec-block';
    const tabA = document.createElement('button');
    tabA.type = 'button';
    tabA.className = 'pk-tab active';
    tabA.textContent = 'A · ' + (metaA.workerLabel || pk.target_a) + (metaA.latencyMs ? ' (' + fmtAge(metaA.latencyMs) + ')' : '');
    const tabB = document.createElement('button');
    tabB.type = 'button';
    tabB.className = 'pk-tab';
    tabB.textContent = 'B · ' + (metaB.workerLabel || pk.target_b) + (metaB.latencyMs ? ' (' + fmtAge(metaB.latencyMs) + ')' : '');
    tabs.append(tabA, tabB);

    const contentEl = document.createElement('div');
    contentEl.className = 'pk-body';

    const renderSide = () => {
      tabA.classList.toggle('active', activeSide === 'a');
      tabB.classList.toggle('active', activeSide === 'b');
      contentEl.textContent = activeSide === 'a'
        ? (pk.result_a || '(暂无输出)')
        : (pk.result_b || '(暂无输出)');
    };
    tabA.addEventListener('click', () => { activeSide = 'a'; renderSide(); });
    tabB.addEventListener('click', () => { activeSide = 'b'; renderSide(); });
    renderSide();

    body.append(qBox, tabs, contentEl);

    const adoptBtn = document.createElement('button');
    adoptBtn.type = 'button';
    adoptBtn.className = 'btn btn-sm btn-primary';
    adoptBtn.textContent = '📤 采纳当前这版发微信';
    adoptBtn.addEventListener('click', async () => {
      await runAction('adopt_pk', { id: pk.id, side: activeSide, sendWechat: true });
      closeDetailSheet();
    });
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-sm';
    copyBtn.textContent = '复制当前回答';
    copyBtn.addEventListener('click', () => copyTextToClipboard(contentEl.textContent));
    footOps.append(adoptBtn, copyBtn);
  }, 'full');
}

function renderPkPanel(s) {
  const selA = document.getElementById('pkTargetA');
  const selB = document.getElementById('pkTargetB');
  const host = document.getElementById('pkHistoryHost');
  const hint = document.getElementById('pkCountHint');
  if (!selA || !selB || !host) return;

  const readyLocal = (s.workers || []).filter((w) => w.ready !== false);
  const prevA = selA.value;
  const prevB = selB.value;
  clearEl(selA);
  clearEl(selB);
  for (const w of readyLocal) {
    for (const sel of [selA, selB]) {
      const opt = document.createElement('option');
      opt.value = w.workerId;
      opt.textContent = (w.label || w.workerId) + ' (' + w.runtime + ')';
      sel.appendChild(opt);
    }
  }
  if (readyLocal.length === 0) {
    for (const sel of [selA, selB]) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '暂无在线本地节点';
      sel.appendChild(opt);
    }
  } else {
    selA.value = prevA && readyLocal.some((w) => w.workerId === prevA) ? prevA : readyLocal[0].workerId;
    const second = readyLocal.find((w) => w.workerId !== selA.value) || readyLocal[0];
    selB.value = prevB && readyLocal.some((w) => w.workerId === prevB) ? prevB : second.workerId;
  }

  const runs = s.pkRuns || [];
  if (hint) hint.textContent = '共 ' + runs.length + ' 条';
  clearEl(host);
  if (runs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '暂无 PK 记录。选好两个引擎，点上方「⚔️ 开始并行 PK」即可同题对比。';
    host.appendChild(empty);
    return;
  }
  for (const pk of runs) {
    const card = document.createElement('div');
    card.className = 'pipe-item';
    const top = document.createElement('div');
    top.className = 'pipe-top';
    const b = document.createElement('span');
    b.className = 'badge info';
    b.textContent = pk.target_a + ' vs ' + pk.target_b;
    const tm = document.createElement('span');
    tm.className = 'muted';
    tm.textContent = fmtBjDateTime(pk.created_at);
    top.append(b, tm);
    const prev = document.createElement('div');
    prev.className = 'pipe-preview';
    prev.textContent = pk.prompt.slice(0, 90);
    const ops = document.createElement('div');
    ops.className = 'pipe-ops';
    const viewBtn = document.createElement('button');
    viewBtn.type = 'button';
    viewBtn.className = 'btn btn-sm btn-primary';
    viewBtn.textContent = '👀 打开对比抽屉';
    viewBtn.addEventListener('click', () => openPkResultSheet(pk));
    ops.appendChild(viewBtn);
    card.append(top, prev, ops);
    host.appendChild(card);
  }
}

// --- Phase 5: 7-Day Telemetry Dashboard ---
function renderTelemetryPanel(s) {
  const kpiHost = document.getElementById('teleKpisHost');
  const nodesHost = document.getElementById('teleNodesHost');
  const hint = document.getElementById('teleSummaryHint');
  if (!kpiHost || !nodesHost) return;
  const t = s.telemetry || { totalCalls: 0, successRate: 100, avgLatencyMs: 0, failoverCalls: 0, byNode: [] };
  if (hint) hint.textContent = '近 ' + (t.windowDays || 7) + ' 天 · 故障转移 ' + (t.failoverCalls || 0) + ' 次';
  clearEl(kpiHost);
  for (const k of [
    { val: String(t.totalCalls || 0), lbl: '总调用次数' },
    { val: (t.successRate ?? 100) + '%', lbl: '综合成功率' },
    { val: t.avgLatencyMs ? fmtAge(t.avgLatencyMs) : '-', lbl: '平均响应耗时' },
  ]) {
    const m = document.createElement('div');
    m.className = 'metric';
    const v = document.createElement('div');
    v.className = 'm-val';
    v.textContent = k.val;
    const l = document.createElement('div');
    l.className = 'm-lbl';
    l.textContent = k.lbl;
    m.append(v, l);
    kpiHost.appendChild(m);
  }
  clearEl(nodesHost);
  const byNode = t.byNode || [];
  if (byNode.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = '暂无统计样本，后续每次对话完成后将自动记录耗时与稳定性。';
    nodesHost.appendChild(empty);
    return;
  }
  for (const n of byNode) {
    const row = document.createElement('div');
    row.className = 'tele-row';
    const left = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'node-title';
    title.textContent = n.label + ' (' + n.runtime + ')';
    const sub = document.createElement('div');
    sub.className = 'node-sub';
    sub.textContent = '调用 ' + n.total + ' 次 · 成功率 ' + n.successRate + '% · 均耗 ' + (n.avgLatencyMs ? fmtAge(n.avgLatencyMs) : '-') + ' · P95 ' + (n.p95LatencyMs ? fmtAge(n.p95LatencyMs) : '-');
    left.append(title, sub);
    const badge = document.createElement('span');
    badge.className = 'badge ' + (n.successRate >= 90 ? 'ok' : n.successRate >= 70 ? 'warn' : 'err');
    badge.textContent = n.failovers > 0 ? '降级 ' + n.failovers : n.successRate + '%';
    row.append(left, badge);
    nodesHost.appendChild(row);
  }
}

// --- Phase 5: Remote Mac Workspace File & Git Browser (0 Token) ---
function syncWsBrowserSelectors(s) {
  const wSel = document.getElementById('wsBrowseWorkerSel');
  const wsSel = document.getElementById('wsBrowseWsSel');
  if (!wSel || !wsSel) return;
  const ready = (s.workers || []).filter((w) => w.ready !== false && w.supportsWorkspace !== false);
  const prevW = wSel.value;
  clearEl(wSel);
  if (ready.length === 0) {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = '暂无在线 Mac 节点';
    wSel.appendChild(o);
    clearEl(wsSel);
    return;
  }
  for (const w of ready) {
    const o = document.createElement('option');
    o.value = w.workerId;
    o.textContent = w.label || w.workerId;
    wSel.appendChild(o);
  }
  wSel.value = prevW && ready.some((w) => w.workerId === prevW) ? prevW : ready[0].workerId;
  const chosenWorker = ready.find((w) => w.workerId === wSel.value) || ready[0];
  const wsList = chosenWorker.workspaces || s.workspaces || [];
  const prevWs = wsSel.value;
  clearEl(wsSel);
  for (const ws of wsList) {
    const o = document.createElement('option');
    o.value = ws.name;
    o.textContent = ws.label || ws.name;
    wsSel.appendChild(o);
  }
  if (prevWs && wsList.some((x) => x.name === prevWs)) wsSel.value = prevWs;
}

async function openWsFilePreview(workerId, workspace, filePath) {
  openToolSheet('📄 ' + filePath.split('/').pop(), workspace + '/' + filePath, (body, footOps) => {
    const loading = document.createElement('div');
    loading.className = 'muted';
    loading.textContent = '正在 0 Token 直连 Mac 读取文件…';
    body.appendChild(loading);

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'btn btn-sm btn-primary';
    sendBtn.textContent = '📤 0 Token 发回微信';
    sendBtn.addEventListener('click', async () => {
      sendBtn.disabled = true;
      sendBtn.textContent = '回传中…';
      try {
        const res = await api('/api/console/rpc', { op: 'ws_send_wechat', workerId, workspace, subpath: filePath });
        toast(res.message || '已发送到微信');
      } catch (err) {
        toast('发送失败：' + err.message);
      } finally {
        sendBtn.disabled = false;
        sendBtn.textContent = '📤 0 Token 发回微信';
      }
    });
    footOps.appendChild(sendBtn);

    api('/api/console/rpc', { op: 'ws_read', workerId, workspace, subpath: filePath })
      .then((res) => {
        clearEl(body);
        const d = res.data || {};
        const info = document.createElement('div');
        info.className = 'muted';
        info.textContent = (d.mimeType || '') + ' · ' + fmtBytes(d.size) + (d.truncated ? '（仅预览前 48 KB）' : '');
        body.appendChild(info);
        if (d.kind === 'image' && d.dataUrl) {
          const img = document.createElement('img');
          img.className = 'preview-img';
          img.src = d.dataUrl;
          img.alt = d.name || 'image';
          body.appendChild(img);
        } else if (d.kind === 'text') {
          const pre = document.createElement('pre');
          pre.className = 'code-pre';
          pre.textContent = d.content || '';
          body.appendChild(pre);
          const cpBtn = document.createElement('button');
          cpBtn.type = 'button';
          cpBtn.className = 'btn btn-sm';
          cpBtn.textContent = '📋 复制文本';
          cpBtn.addEventListener('click', () => copyTextToClipboard(d.content || ''));
          footOps.appendChild(cpBtn);
        } else {
          const note = document.createElement('div');
          note.className = 'summary-box';
          note.textContent = d.note || '暂不支持在线预览，请点左下角「📤 0 Token 发回微信」查看。';
          body.appendChild(note);
        }
      })
      .catch((err) => {
        clearEl(body);
        const er = document.createElement('div');
        er.className = 'auth-err';
        er.textContent = '读取失败：' + err.message;
        body.appendChild(er);
      });
  }, 'full');
}

async function loadWsBrowser() {
  const workerId = document.getElementById('wsBrowseWorkerSel')?.value || '';
  const workspace = document.getElementById('wsBrowseWsSel')?.value || '';
  const host = document.getElementById('wsBrowseHost');
  const crumb = document.getElementById('wsBrowseCrumb');
  if (!host || !crumb) return;
  if (!workerId || !workspace) {
    clearEl(host);
    const m = document.createElement('div');
    m.className = 'muted';
    m.textContent = '暂无可用的在线 Mac 节点或白名单工作区。';
    host.appendChild(m);
    return;
  }

  document.getElementById('wsModeFilesBtn').classList.toggle('btn-primary', wsBrowseMode === 'files');
  document.getElementById('wsModeGitBtn').classList.toggle('btn-primary', wsBrowseMode === 'git');
  clearEl(host);
  const loading = document.createElement('div');
  loading.className = 'muted';
  loading.textContent = wsBrowseMode === 'git' ? '正在拉取 Git 状态…' : '正在列出目录…';
  host.appendChild(loading);

  try {
    if (wsBrowseMode === 'git') {
      clearEl(crumb);
      const res = await api('/api/console/rpc', { op: 'ws_git', workerId, workspace });
      const d = res.data || {};
      clearEl(host);
      if (!d.isGitRepo) {
        const m = document.createElement('div');
        m.className = 'muted';
        m.textContent = '当前工作区「' + workspace + '」不是 Git 仓库。';
        host.appendChild(m);
        return;
      }
      const head = document.createElement('div');
      head.className = 'summary-box';
      head.textContent = '🌿 当前分支：' + (d.branch || 'HEAD');
      host.appendChild(head);

      const blocks = [
        { title: '变更状态 (git status)', text: d.status || '工作区干净（无未提交变更）' },
        { title: 'Diff 统计 (git diff --stat)', text: d.diffStat || '无未暂存 Diff' },
        { title: '最近 10 次提交', text: d.log || '暂无提交' },
      ];
      for (const blk of blocks) {
        const lbl = document.createElement('div');
        lbl.className = 'form-lbl';
        lbl.textContent = blk.title;
        const pre = document.createElement('pre');
        pre.className = 'code-pre';
        pre.textContent = blk.text;
        host.append(lbl, pre);
      }
      return;
    }

    const res = await api('/api/console/rpc', { op: 'ws_browse', workerId, workspace, subpath: wsBrowseSubpath });
    const d = res.data || {};
    clearEl(crumb);
    const rootBtn = document.createElement('button');
    rootBtn.type = 'button';
    rootBtn.className = 'btn btn-sm';
    rootBtn.textContent = '📁 ' + workspace;
    rootBtn.addEventListener('click', () => { wsBrowseSubpath = ''; loadWsBrowser(); });
    crumb.appendChild(rootBtn);
    if (wsBrowseSubpath) {
      const segs = wsBrowseSubpath.split('/').filter(Boolean);
      let acc = '';
      for (const seg of segs) {
        acc = acc ? acc + '/' + seg : seg;
        const curAcc = acc;
        const sep = document.createElement('span');
        sep.className = 'muted';
        sep.textContent = '/';
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-sm';
        b.textContent = seg;
        b.addEventListener('click', () => { wsBrowseSubpath = curAcc; loadWsBrowser(); });
        crumb.append(sep, b);
      }
    }

    clearEl(host);
    const items = d.items || [];
    if (items.length === 0) {
      const m = document.createElement('div');
      m.className = 'muted';
      m.textContent = '该目录为空。';
      host.appendChild(m);
      return;
    }
    for (const ent of items) {
      const row = document.createElement('div');
      row.className = 'ws-entry';
      const main = document.createElement('div');
      main.className = 'ws-entry-main';
      const nm = document.createElement('div');
      nm.className = 'ws-entry-name';
      nm.textContent = (ent.isDir ? '📁 ' : ent.isImage ? '🖼️ ' : '📄 ') + ent.name;
      const mt = document.createElement('div');
      mt.className = 'ws-entry-meta';
      mt.textContent = (ent.isDir ? '目录' : fmtBytes(ent.size)) + (ent.mtimeMs ? ' · ' + fmtBjDateTime(ent.mtimeMs) : '');
      main.append(nm, mt);
      row.appendChild(main);
      if (ent.isDir) {
        const go = document.createElement('span');
        go.className = 'muted';
        go.textContent = '进入 ›';
        row.appendChild(go);
        row.addEventListener('click', () => { wsBrowseSubpath = ent.path; loadWsBrowser(); });
      } else {
        const preview = document.createElement('button');
        preview.type = 'button';
        preview.className = 'btn btn-sm';
        preview.textContent = '预览 / 发微信';
        preview.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openWsFilePreview(workerId, workspace, ent.path);
        });
        row.appendChild(preview);
        row.addEventListener('click', () => openWsFilePreview(workerId, workspace, ent.path));
      }
      host.appendChild(row);
    }
  } catch (err) {
    clearEl(host);
    const m = document.createElement('div');
    m.className = 'auth-err';
    m.textContent = '加载失败：' + err.message;
    host.appendChild(m);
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
document.getElementById('dispatchBtn').addEventListener('click', async () => {
  const input = document.getElementById('dispatchInput');
  const text = (input.value || '').trim();
  if (!text && pendingDispatchFiles.length === 0) { toast('请输入任务或先选图/文件'); return; }
  input.value = '';
  if (pendingDispatchFiles.length > 0) {
    const filesToSend = pendingDispatchFiles.map((f) => ({ name: f.name, mimeType: f.mimeType, base64: f.base64 }));
    pendingDispatchFiles = [];
    renderPendingFilesChips();
    await runAction('dispatch_media', { text, files: filesToSend, includeStaged: true });
  } else {
    await runAction('dispatch', { text });
  }
});
document.getElementById('dispatchPickFileBtn').addEventListener('click', () => {
  document.getElementById('dispatchFileInput').click();
});
document.getElementById('dispatchFileInput').addEventListener('change', async (ev) => {
  const files = Array.from(ev.target.files || []);
  ev.target.value = '';
  for (const file of files) {
    if (pendingDispatchFiles.length >= 6) { toast('单次最多附带 6 个文件'); break; }
    if (file.size > 2 * 1024 * 1024) { toast('文件「' + file.name + '」超过 2 MB 上限'); continue; }
    try {
      const b64 = await readFileAsBase64(file);
      pendingDispatchFiles.push({ name: file.name, mimeType: file.type || 'application/octet-stream', size: file.size, base64: b64 });
    } catch {
      toast('读取文件失败：' + file.name);
    }
  }
  renderPendingFilesChips();
});
document.getElementById('passkeyLoginBtn').addEventListener('click', () => performPasskeyLogin());
document.getElementById('startPairBtn').addEventListener('click', () => beginDevicePairing());
document.getElementById('regenPairBtn').addEventListener('click', () => beginDevicePairing());
document.getElementById('cancelPairBtn').addEventListener('click', () => stopDevicePairingPoll());
document.getElementById('openPromptEnhanceBtn').addEventListener('click', () => {
  openPromptEnhanceSheet((document.getElementById('dispatchInput').value || '').trim());
});
document.getElementById('toggleCompareModeBtn').addEventListener('click', () => {
  const box = document.getElementById('inlineCompareBox');
  box.hidden = !box.hidden;
  document.getElementById('toggleCompareModeBtn').classList.toggle('btn-primary', !box.hidden);
});
document.getElementById('togglePkHistBtn').addEventListener('click', () => {
  const hist = document.getElementById('pkHistoryHost');
  hist.hidden = !hist.hidden;
});
document.getElementById('visaCenterBtn').addEventListener('click', () => openVisaCenterSheet());
document.getElementById('policyOpenVisaBtn').addEventListener('click', () => openVisaCenterSheet());
document.getElementById('dismissBookmarkBannerBtn').addEventListener('click', () => {
  document.getElementById('bookmarkSetupBanner').hidden = true;
});
// Family View bindings
for (const fb of document.querySelectorAll('#familyNav .nav-l2-btn')) {
  fb.addEventListener('click', () => switchFamilyTab(fb.dataset.ftab));
}
document.getElementById('familyPasskeyBtn').addEventListener('click', () => openVisaCenterSheet());
document.getElementById('familyRefreshBtn').addEventListener('click', () => loadState());
document.getElementById('familyLogoutBtn').addEventListener('click', async () => {
  try { await api('/api/console/logout', {}); } catch {}
  isAuthed = false;
  isFamilyMode = false;
  renderAuthGate();
});
document.getElementById('familyQuickNewBtn').addEventListener('click', () => runAction('family_new', {}));
document.getElementById('familyNewSessBtn').addEventListener('click', () => {
  const inp = document.getElementById('familyNewSessInput');
  const nm = (inp.value || '').trim();
  inp.value = '';
  runAction('family_new', { name: nm });
  switchFamilyTab('chat');
});
document.getElementById('familyEnhanceBtn').addEventListener('click', () => {
  openPromptEnhanceSheet((document.getElementById('familyInput').value || '').trim());
});
document.getElementById('familyPickFileBtn').addEventListener('click', () => {
  document.getElementById('familyFileInput').click();
});
document.getElementById('familyFileInput').addEventListener('change', async (ev) => {
  const files = Array.from(ev.target.files || []);
  ev.target.value = '';
  for (const file of files) {
    if (familyPendingFiles.length >= 6) { toast('单次最多 6 个附件'); break; }
    if (file.size > 2 * 1024 * 1024) { toast('文件超过 2 MB 上限'); continue; }
    try {
      const b64 = await readFileAsBase64(file);
      familyPendingFiles.push({ name: file.name, mimeType: file.type || 'application/octet-stream', size: file.size, base64: b64 });
    } catch {}
  }
  renderFamilyPendingFiles();
});
document.getElementById('familySendBtn').addEventListener('click', async () => {
  const inp = document.getElementById('familyInput');
  const btn = document.getElementById('familySendBtn');
  const text = (inp.value || '').trim();
  if (!text && familyPendingFiles.length === 0) { toast('请输入问题或选图'); return; }
  const files = familyPendingFiles.map((f) => ({ name: f.name, mimeType: f.mimeType, base64: f.base64 }));
  inp.value = '';
  familyPendingFiles = [];
  renderFamilyPendingFiles();
  btn.disabled = true;
  btn.textContent = '思考中…';
  try {
    let ticks = 0;
    await startAndPollJob({ op: 'family_chat', text, files }, () => {
      ticks++;
      btn.textContent = '生成中 ' + Math.round(ticks * 1.2) + 's';
    });
    await loadState(true);
  } catch (err) {
    toast(err.message || '发送失败');
    await loadState(true);
  } finally {
    btn.disabled = false;
    btn.textContent = '发送';
  }
});
document.getElementById('familySearchBtn').addEventListener('click', async () => {
  const q = (document.getElementById('familySearchInput').value || '').trim();
  const host = document.getElementById('familySearchHost');
  if (!q) { toast('请输入关键词'); return; }
  clearEl(host);
  try {
    const res = await api('/api/console/search?q=' + encodeURIComponent(q));
    const matches = res.matches || [];
    if (matches.length === 0) {
      const m = document.createElement('div'); m.className = 'muted'; m.textContent = '未在您的历史记录中找到匹配内容。'; host.appendChild(m); return;
    }
    for (const m of matches) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-hit';
      btn.textContent = '[' + (m.session_name || '对话') + '] ' + String(m.content || '').slice(0, 140);
      btn.addEventListener('click', async () => {
        await runAction('family_use', { sessionId: m.session_id });
        switchFamilyTab('chat');
      });
      host.appendChild(btn);
    }
  } catch (err) {
    toast('检索失败：' + err.message);
  }
});
document.getElementById('newMacroBtn').addEventListener('click', () => {
  editingMacroId = '';
  document.getElementById('macroIconInput').value = '⚡';
  document.getElementById('macroNameInput').value = '';
  document.getElementById('macroPromptInput').value = '';
  document.getElementById('macroTargetSelect').value = '';
  document.getElementById('macroWsSelect').value = '';
  document.getElementById('macroEditorBox').hidden = false;
});
document.getElementById('cancelMacroBtn').addEventListener('click', () => {
  document.getElementById('macroEditorBox').hidden = true;
});
document.getElementById('saveMacroBtn').addEventListener('click', async () => {
  const name = (document.getElementById('macroNameInput').value || '').trim();
  const prompt = (document.getElementById('macroPromptInput').value || '').trim();
  if (!name || !prompt) { toast('请填写宏名称与提示词'); return; }
  await runAction('save_macro', {
    id: editingMacroId || undefined,
    icon: (document.getElementById('macroIconInput').value || '⚡').trim(),
    name,
    prompt,
    target: document.getElementById('macroTargetSelect').value || '',
    workspace: document.getElementById('macroWsSelect').value || '',
  });
  document.getElementById('macroEditorBox').hidden = true;
});
document.getElementById('startPkBtn').addEventListener('click', async () => {
  const prompt = (document.getElementById('dispatchInput').value || '').trim();
  const targetA = document.getElementById('pkTargetA').value || '';
  const targetB = document.getElementById('pkTargetB').value || '';
  if (!prompt) { toast('请先在上方输入框填写要对照的问题'); return; }
  if (!targetA || !targetB || targetA === targetB) { toast('请选择两个不同的在线本地节点'); return; }
  const btn = document.getElementById('startPkBtn');
  btn.disabled = true;
  btn.textContent = '🔀 双路并发中…';
  try {
    let ticks = 0;
    const res = await startAndPollJob({ op: 'multi_compare', prompt, targetA, targetB }, () => {
      ticks++;
      btn.textContent = '🔀 双路并发中 ' + Math.round(ticks * 1.2) + 's…';
    });
    await loadState(true);
    if (res.pk) openPkResultSheet(res.pk);
  } catch (err) {
    toast('多模型对照失败：' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '▶ 发起多模型对照';
  }
});
document.getElementById('toggleJobFormBtn').addEventListener('click', () => {
  const box = document.getElementById('jobFormBox');
  box.hidden = !box.hidden;
});
document.getElementById('cancelJobBtn').addEventListener('click', () => {
  document.getElementById('jobFormBox').hidden = true;
});
document.getElementById('jobKindSelect').addEventListener('change', (ev) => {
  const k = ev.target.value;
  document.getElementById('jobTimeInput').hidden = !(k === 'daily' || k === 'weekdays');
  document.getElementById('jobIntervalInput').hidden = k !== 'interval';
  document.getElementById('jobOnceInput').hidden = k !== 'once';
});
document.getElementById('saveJobBtn').addEventListener('click', async () => {
  const name = (document.getElementById('jobNameInput').value || '').trim();
  const prompt = (document.getElementById('jobPromptInput').value || '').trim();
  const scheduleKind = document.getElementById('jobKindSelect').value;
  if (!name || !prompt) { toast('请填写定时任务名称与指令'); return; }
  let runAt = null;
  if (scheduleKind === 'once') {
    const rawDt = document.getElementById('jobOnceInput').value;
    if (!rawDt) { toast('请选择一次性执行时间'); return; }
    runAt = new Date(rawDt).getTime();
  }
  await runAction('save_job', {
    name,
    prompt,
    scheduleKind,
    timeHhmm: document.getElementById('jobTimeInput').value || '09:00',
    intervalMinutes: Number(document.getElementById('jobIntervalInput').value || 60),
    runAt,
    target: document.getElementById('jobTargetSelect').value || '',
    workspace: document.getElementById('jobWsSelect').value || '',
    enabled: true,
  });
  document.getElementById('jobNameInput').value = '';
  document.getElementById('jobPromptInput').value = '';
  document.getElementById('jobFormBox').hidden = true;
});
document.getElementById('wsBrowseWorkerSel').addEventListener('change', () => {
  if (lastState) syncWsBrowserSelectors(lastState);
  wsBrowseSubpath = '';
  loadWsBrowser();
});
document.getElementById('wsBrowseWsSel').addEventListener('change', () => {
  wsBrowseSubpath = '';
  loadWsBrowser();
});
document.getElementById('wsBrowseRefreshBtn').addEventListener('click', () => loadWsBrowser());
document.getElementById('wsModeFilesBtn').addEventListener('click', () => { wsBrowseMode = 'files'; loadWsBrowser(); });
document.getElementById('wsModeGitBtn').addEventListener('click', () => { wsBrowseMode = 'git'; loadWsBrowser(); });

document.getElementById('detailEditSummaryBtn').addEventListener('click', () => {
  document.getElementById('detailSummaryTextarea').value = detailData?.session?.summary || '';
  document.getElementById('detailSummaryEditor').hidden = false;
});
document.getElementById('detailCancelSummaryBtn').addEventListener('click', () => {
  document.getElementById('detailSummaryEditor').hidden = true;
});
document.getElementById('detailSaveSummaryBtn').addEventListener('click', async () => {
  if (!detailSessionId) return;
  const summary = document.getElementById('detailSummaryTextarea').value.trim();
  await runAction('edit_summary', { sessionId: detailSessionId, summary });
  document.getElementById('detailSummaryEditor').hidden = true;
  await loadSessionDetail(detailSessionId, { highlightId: 0 });
});
document.getElementById('detailCompactBtn').addEventListener('click', async () => {
  if (!detailSessionId) return;
  await runAction('compact_session', { sessionId: detailSessionId, keepRecent: 12 });
  await loadSessionDetail(detailSessionId, { highlightId: 0 });
});
document.getElementById('detailExportReaderBtn').addEventListener('click', async () => {
  if (!detailSessionId) return;
  try {
    const res = await api('/api/console/rpc', { op: 'export_session_reader', sessionId: detailSessionId });
    if (res.path) {
      pushSheetEmbed(res.path, '📄 会话完整阅览页', false);
      toast('已打包整段会话为可分享阅览页');
    }
  } catch (err) {
    toast('导出失败：' + err.message);
  }
});

document.getElementById('detailCloseBtn').addEventListener('click', () => closeDetailSheet());
document.getElementById('sheetReaderCloseBtn').addEventListener('click', () => closeDetailSheet());
document.getElementById('sheetToolCloseBtn').addEventListener('click', () => closeDetailSheet());
document.getElementById('sheetConvoPeekCloseBtn').addEventListener('click', (ev) => {
  ev.stopPropagation();
  closeDetailSheet();
});
document.getElementById('sheetReaderPeekCloseBtn').addEventListener('click', (ev) => {
  ev.stopPropagation();
  closeDetailSheet();
});
document.getElementById('sheetToolPeekCloseBtn').addEventListener('click', (ev) => {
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
document.getElementById('sheetToolExpandBtn').addEventListener('click', (ev) => {
  ev.stopPropagation();
  setSheetDetent(lastExpandedDetent);
});
document.getElementById('sheetBackBtn').addEventListener('click', () => popSheetEmbed());
document.getElementById('sheetHandleBar').addEventListener('click', () => {
  if (Date.now() < suppressHandleClickUntil) return;
  if (sheetDetent === 'peek') setSheetDetent(lastExpandedDetent);
  else setSheetDetent(sheetDetent === 'full' ? 'mid' : 'full');
});
for (const hdr of [document.getElementById('sheetConvoHead'), document.getElementById('sheetPushHead'), document.getElementById('sheetToolHead')]) {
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
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' data:; manifest-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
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

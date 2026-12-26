// Token-gated interactive Markdown reader page served at GET /r/<token>.
// Zero external scripts/fonts, strict CSP nonce, dark/light theme, A-/A+ font sizing,
// collapsible TOC, sortable tables with one-click UTF-8 CSV export, code copy, and session timeline.
import { escapeHtml, renderMarkdownToHtml } from './markdown-render';

export interface ReaderDocMeta {
  sessionId?: string;
  sessionName?: string;
  workerLabel?: string;
  model?: string;
  workspace?: string;
  readOnly?: boolean;
  tenantId?: string;
}

export interface ReaderTimelineItem {
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: number;
}

export interface ReaderDocRecord {
  token: string;
  title: string;
  markdown: string;
  meta: ReaderDocMeta;
  createdAt: number;
  expiresAt: number;
  timeline?: ReaderTimelineItem[];
}

export const CREATE_READER_DOCS =
  "CREATE TABLE IF NOT EXISTS reader_docs (token TEXT PRIMARY KEY, title TEXT NOT NULL, markdown TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)";

export const DEFAULT_READER_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_READER_MARKDOWN_BYTES = 64 * 1024;
export const MAX_READER_DOCS = 200;

export function generateReaderToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function formatBeijingTime(ms: number): string {
  const d = new Date(ms + 8 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function renderReaderNotFoundPage(): Response {
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>文档不存在或已过期</title>
<style>:root{color-scheme:light dark;font-family:-apple-system,"PingFang SC",system-ui,sans-serif}body{max-width:520px;margin:72px auto;padding:0 24px;text-align:center;line-height:1.7}h1{font-size:20px;margin-bottom:8px}p{opacity:.72;font-size:15px}</style>
</head><body><h1>文档不存在或已过期</h1><p>该阅览链接已失效（默认保留 7 天）或地址有误。如需重新查看，请在微信中重新请求生成。</p></body></html>`;
  return new Response(html, {
    status: 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

function renderTimelineHtml(items: readonly ReaderTimelineItem[] | undefined): string {
  if (!items || items.length === 0) {
    return '<p class="empty-tip">当前会话暂无更多历史记录。</p>';
  }
  return items
    .map((item) => {
      const isUser = item.role === 'user';
      const roleLabel = isUser ? '我' : item.role === 'assistant' ? 'AI' : '系统';
      const roleCls = isUser ? 'tl-user' : 'tl-assistant';
      const rendered = isUser
        ? `<p>${escapeHtml(item.content).replace(/\n/g, '<br>')}</p>`
        : renderMarkdownToHtml(item.content);
      return `<section class="tl-item ${roleCls}"><div class="tl-head"><span class="tl-role">${roleLabel}</span><span class="tl-time">${escapeHtml(formatBeijingTime(item.createdAt))}</span></div><div class="tl-body content">${rendered}</div></section>`;
    })
    .join('\n');
}

export function renderReaderHtmlPage(doc: ReaderDocRecord): Response {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const bodyHtml = renderMarkdownToHtml(doc.markdown);
  const safeTitle = escapeHtml(doc.title || doc.meta.sessionName || '阅读视图');
  const pills = [
    doc.meta.sessionName,
    doc.meta.workerLabel,
    doc.meta.model,
    doc.meta.workspace,
    formatBeijingTime(doc.createdAt),
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => `<span class="pill">${escapeHtml(v)}</span>`)
    .join('');

  const timelineItems = (doc.timeline ?? []).filter((t) => t.role === 'user' || t.role === 'assistant');
  const hasTimeline = timelineItems.length > 0;
  const timelineHtml = hasTimeline ? renderTimelineHtml(timelineItems) : '';
  const isReadOnly = Boolean(doc.meta.readOnly || (doc.meta.tenantId && doc.meta.tenantId !== 'owner'));

  // Safely embed raw Markdown in a non-executable JSON script tag for one-click "复制全文".
  const safeRawJson = JSON.stringify(doc.markdown).replace(/</g, '\\u003c');
  const safeTokenJson = JSON.stringify(doc.token);

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>${safeTitle} · Weixin Agent Gateway</title>
<style nonce="${nonce}">
:root{
  color-scheme:light dark;
  --font-size:16.5px;
  --bg:#f4f6f9;--card:#ffffff;--text:#1e293b;--muted:#64748b;--border:#e2e8f0;
  --accent:#2563eb;--accent-soft:#eff6ff;--code-bg:#0f172a;--code-text:#e2e8f0;
  --inline-code-bg:#f1f5f9;--inline-code-text:#0f172a;--table-head:#f8fafc;--table-zebra:#fafcff;
  --user-bg:#ecfdf5;--user-border:#a7f3d0;
}
html[data-theme="dark"]{
  --bg:#0b1120;--card:#111827;--text:#e5e7eb;--muted:#94a3b8;--border:#1f2937;
  --accent:#60a5fa;--accent-soft:#172554;--code-bg:#020617;--code-text:#e2e8f0;
  --inline-code-bg:#1e293b;--inline-code-text:#f8fafc;--table-head:#1e293b;--table-zebra:#0f172a;
  --user-bg:#064e3b;--user-border:#065f46;
}
@media(prefers-color-scheme:dark){
  html:not([data-theme="light"]){
    --bg:#0b1120;--card:#111827;--text:#e5e7eb;--muted:#94a3b8;--border:#1f2937;
    --accent:#60a5fa;--accent-soft:#172554;--code-bg:#020617;--code-text:#e2e8f0;
    --inline-code-bg:#1e293b;--inline-code-text:#f8fafc;--table-head:#1e293b;--table-zebra:#0f172a;
    --user-bg:#064e3b;--user-border:#065f46;
  }
}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--text);font-family:-apple-system,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif;line-height:1.8;font-size:var(--font-size);-webkit-font-smoothing:antialiased}
.wrap{max-width:780px;margin:0 auto;padding:12px 14px 56px}
.topbar{position:sticky;top:0;z-index:20;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 0;margin-bottom:10px;background:var(--bg);backdrop-filter:blur(8px)}
.tabs{display:flex;gap:4px;background:var(--card);border:1px solid var(--border);border-radius:11px;padding:3px}
.tab{border:none;background:transparent;color:var(--muted);border-radius:8px;padding:5px 11px;font-size:13px;font-weight:600;cursor:pointer}
.tab.active{background:var(--accent);color:#ffffff}
.actions{display:flex;gap:6px;flex-wrap:wrap}
.btn{border:1px solid var(--border);background:var(--card);color:var(--text);border-radius:9px;padding:5px 10px;font-size:12.5px;font-weight:500;cursor:pointer}
.btn:active{opacity:.72}
article{background:var(--card);border:1px solid var(--border);border-radius:18px;padding:24px 20px;box-shadow:0 4px 20px rgba(15,23,42,.05)}
header{border-bottom:1px solid var(--border);padding-bottom:16px;margin-bottom:20px}
header h1{margin:0 0 10px;font-size:1.32em;line-height:1.38;letter-spacing:-.2px}
.meta{display:flex;flex-wrap:wrap;gap:6px}
.pill{font-size:12px;color:var(--muted);background:var(--bg);border:1px solid var(--border);border-radius:999px;padding:2px 10px}
.toc{margin:0 0 18px;padding:10px 14px;border:1px solid var(--border);border-radius:12px;background:var(--bg)}
.toc summary{font-size:13.5px;font-weight:600;color:var(--muted);cursor:pointer;user-select:none}
.toc ul{margin:8px 0 2px;padding-left:18px}
.toc li{margin:4px 0;font-size:14px}
.toc a{color:var(--accent);text-decoration:none}
.content h1,.content h2{font-size:1.15em;line-height:1.4;margin:26px 0 10px;padding-left:11px;border-left:4px solid var(--accent);scroll-margin-top:64px}
.content h3{font-size:1.05em;margin:20px 0 8px;scroll-margin-top:64px}
.content h4{font-size:.98em;margin:14px 0 6px;color:var(--muted)}
.content p{margin:11px 0}
.content strong{font-weight:700}
.content a{color:var(--accent);text-decoration:none;word-break:break-all}
.content ul,.content ol{margin:10px 0;padding-left:22px}
.content li{margin:6px 0}
.content blockquote{margin:14px 0;padding:11px 14px;background:var(--accent-soft);border-left:4px solid var(--accent);border-radius:0 10px 10px 0;font-size:.95em}
.content hr{border:none;border-top:1px solid var(--border);margin:22px 0}
.content code{font-family:"SF Mono",Menlo,Consolas,monospace;font-size:.84em;background:var(--inline-code-bg);color:var(--inline-code-text);padding:2px 6px;border-radius:6px;word-break:break-word}
.code-block{margin:14px 0;border-radius:12px;overflow:hidden;background:var(--code-bg);border:1px solid var(--border)}
.code-head{display:flex;justify-content:space-between;align-items:center;padding:8px 12px;background:rgba(255,255,255,.05);border-bottom:1px solid rgba(255,255,255,.08)}
.code-lang{font-size:12px;color:#94a3b8;font-family:"SF Mono",Menlo,monospace}
.copy-code-btn{border:1px solid rgba(255,255,255,.18);background:transparent;color:#e2e8f0;border-radius:7px;padding:3px 10px;font-size:12px;cursor:pointer}
.code-block pre{margin:0;padding:14px;overflow-x:auto;-webkit-overflow-scrolling:touch}
.code-block code{background:transparent;color:var(--code-text);padding:0;font-size:13.5px;line-height:1.6;white-space:pre}
.table-tools{display:flex;justify-content:space-between;align-items:center;padding:7px 12px;background:var(--table-head);border-bottom:1px solid var(--border);font-size:12px;color:var(--muted)}
.csv-btn{border:1px solid var(--border);background:var(--card);color:var(--text);border-radius:7px;padding:2px 9px;font-size:12px;cursor:pointer}
.table-wrap{margin:14px 0;overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--border);border-radius:12px}
table{width:100%;border-collapse:collapse;font-size:14.5px;font-variant-numeric:tabular-nums;min-width:360px}
th,td{padding:10px 12px;border-bottom:1px solid var(--border);vertical-align:top}
th{background:var(--table-head);font-weight:600;white-space:nowrap;cursor:pointer;user-select:none}
th .sort-ind{margin-left:4px;opacity:.55;font-size:11px}
tbody tr:nth-child(even){background:var(--table-zebra)}
tbody tr:last-child td{border-bottom:none}
.tl-item{border:1px solid var(--border);border-radius:14px;padding:14px 16px;margin-bottom:14px;background:var(--card)}
.tl-user{background:var(--user-bg);border-color:var(--user-border)}
.tl-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:12.5px;color:var(--muted)}
.tl-role{font-weight:700;color:var(--text)}
.tl-body>*:first-child{margin-top:0}
.tl-body>*:last-child{margin-bottom:0}
.empty-tip{text-align:center;color:var(--muted);padding:24px 0}
.quick-panel{margin-top:24px;padding-top:18px;border-top:1px dashed var(--border)}
.quick-title{font-size:13px;font-weight:700;color:var(--muted);margin-bottom:10px}
.quick-btns{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}
.qbtn{border:1px solid var(--border);background:var(--bg);color:var(--text);border-radius:10px;padding:8px 13px;font-size:13.5px;font-weight:600;cursor:pointer}
.qbtn:disabled{opacity:.55;cursor:wait}
.followup-row{display:flex;gap:8px}
.followup-input{flex:1;min-width:0;border:1px solid var(--border);background:var(--bg);color:var(--text);border-radius:10px;padding:9px 12px;font:inherit;font-size:14px}
.qbtn-primary{background:var(--accent);color:#ffffff;border-color:var(--accent)}
.quick-msg{margin-top:8px;font-size:13px;color:var(--accent);min-height:20px}
footer{margin-top:18px;text-align:center;font-size:12px;color:var(--muted)}
</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    ${
      hasTimeline
        ? `<div class="tabs" role="tablist"><button type="button" class="tab active" id="tabCurrent">本次回复</button><button type="button" class="tab" id="tabTimeline">会话记录 (${timelineItems.length})</button></div>`
        : `<span class="pill">加密阅览</span>`
    }
    <div class="actions">
      <button type="button" class="btn" id="fontDec" aria-label="缩小字号">A-</button>
      <button type="button" class="btn" id="fontInc" aria-label="放大字号">A+</button>
      <button type="button" class="btn" id="copyAll">复制全文</button>
      <button type="button" class="btn" id="toggleTheme">主题</button>
    </div>
  </div>
  <article id="viewCurrent">
    <header>
      <h1>${safeTitle}</h1>
      <div class="meta">${pills}</div>
    </header>
    <details class="toc" id="tocBox" hidden><summary>目录导航</summary><ul id="tocList"></ul></details>
    <div class="content" id="docContent">${bodyHtml}</div>
    ${
      isReadOnly
        ? ''
        : `<section class="quick-panel" aria-label="快捷后续动作">
      <div class="quick-title">快捷回调动作（后台派发执行，结果自动发回微信）</div>
      <div class="quick-btns">
        <button type="button" class="qbtn" id="actInote">沉淀到 iNote</button>
        <button type="button" class="qbtn" id="actExcel">生成 Excel 发微信</button>
      </div>
      <div class="followup-row">
        <input type="text" class="followup-input" id="followupInput" maxlength="500" placeholder="针对这篇报告继续追问（发给当前 Agent）…">
        <button type="button" class="qbtn qbtn-primary" id="actFollowup">发送</button>
      </div>
      <div class="quick-msg" id="quickMsg" role="status" aria-live="polite"></div>
    </section>`
    }
  </article>
  ${hasTimeline ? `<div id="viewTimeline" hidden>${timelineHtml}</div>` : ''}
  <footer>有效期至 ${escapeHtml(formatBeijingTime(doc.expiresAt))}（北京时间）· 256-bit 随机令牌保护</footer>
</div>
<script id="raw-md" type="application/json" nonce="${nonce}">${safeRawJson}</script>
<script nonce="${nonce}">
'use strict';
async function copyText(str, btn, origLabel) {
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(str);
      ok = true;
    }
  } catch {}
  if (!ok) {
    try {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch {}
  }
  btn.textContent = ok ? '已复制 ✓' : '长按复制';
  setTimeout(() => { btn.textContent = origLabel; }, 1600);
}

// 1. Copy full markdown & code blocks
const rawMd = JSON.parse(document.getElementById('raw-md').textContent || '""');
const copyAllBtn = document.getElementById('copyAll');
copyAllBtn.addEventListener('click', () => copyText(rawMd, copyAllBtn, '复制全文'));
for (const btn of document.querySelectorAll('.copy-code-btn')) {
  btn.addEventListener('click', () => {
    const code = btn.closest('.code-block')?.querySelector('pre code')?.textContent || '';
    copyText(code, btn, '复制代码');
  });
}

// 2. Font size A- / A+
let fontSize = 16.5;
try {
  const saved = Number(localStorage.getItem('wx_reader_fs'));
  if (Number.isFinite(saved) && saved >= 14 && saved <= 22) fontSize = saved;
} catch {}
const applyFont = () => {
  document.documentElement.style.setProperty('--font-size', fontSize + 'px');
  try { localStorage.setItem('wx_reader_fs', String(fontSize)); } catch {}
};
applyFont();
document.getElementById('fontDec').addEventListener('click', () => { fontSize = Math.max(14, fontSize - 1.5); applyFont(); });
document.getElementById('fontInc').addEventListener('click', () => { fontSize = Math.min(22, fontSize + 1.5); applyFont(); });

// 3. Theme toggle
document.getElementById('toggleTheme').addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme');
  const dark = cur ? cur === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.setAttribute('data-theme', dark ? 'light' : 'dark');
});

// 4. Collapsible Table of Contents
const headings = Array.from(document.querySelectorAll('#docContent h1, #docContent h2, #docContent h3'));
if (headings.length >= 2) {
  const tocBox = document.getElementById('tocBox');
  const tocList = document.getElementById('tocList');
  headings.forEach((h, idx) => {
    const id = 'sec-' + (idx + 1);
    h.id = id;
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = '#' + id;
    a.textContent = h.textContent || '';
    li.appendChild(a);
    tocList.appendChild(li);
  });
  tocBox.hidden = false;
}

// 5. Interactive tables: click header to sort + copy table (TSV for Excel/Numbers) + UTF-8 BOM CSV export
function parseSortKey(raw) {
  const s = (raw || '').trim();
  const num = Number(s.replace(/[¥$€£,%+,\\s]/g, '').replace(/元|股|万|亿/g, ''));
  if (s && Number.isFinite(num) && /[0-9]/.test(s) && !/^[^0-9.-]*[a-zA-Z\\u4e00-\\u9fff]{3,}/.test(s)) {
    return { isNum: true, val: num, str: s };
  }
  return { isNum: false, val: 0, str: s };
}
for (const wrap of document.querySelectorAll('.table-wrap')) {
  const table = wrap.querySelector('table');
  if (!table) continue;
  const bar = document.createElement('div');
  bar.className = 'table-tools';
  const hint = document.createElement('span');
  hint.textContent = '点表头可排序 · 左右滑动';
  const btnGroup = document.createElement('div');
  btnGroup.className = 'actions';
  const copyTblBtn = document.createElement('button');
  copyTblBtn.type = 'button';
  copyTblBtn.className = 'csv-btn';
  copyTblBtn.textContent = '复制表格';
  copyTblBtn.addEventListener('click', () => {
    const tsv = Array.from(table.querySelectorAll('tr'))
      .map((tr) =>
        Array.from(tr.querySelectorAll('th,td'))
          .map((cell) => (cell.textContent || '').replace(/[↑↓]/g, '').replace(/[\\r\\n\\t]+/g, ' ').trim())
          .join('\\t'),
      )
      .join('\\n');
    copyText(tsv, copyTblBtn, '复制表格');
  });
  const csvBtn = document.createElement('button');
  csvBtn.type = 'button';
  csvBtn.className = 'csv-btn';
  csvBtn.textContent = '导出 CSV';
  csvBtn.addEventListener('click', () => {
    const rows = Array.from(table.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.querySelectorAll('th,td'))
        .map((cell) => '"' + (cell.textContent || '').replace(/[↑↓]/g, '').trim().replace(/"/g, '""') + '"')
        .join(','),
    );
    const csvText = '\\uFEFF' + rows.join('\\n');
    try {
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'table.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    } catch {
      copyText(csvText, csvBtn, '导出 CSV');
    }
  });
  btnGroup.append(copyTblBtn, csvBtn);
  bar.append(hint, btnGroup);
  wrap.insertBefore(bar, table);

  const ths = Array.from(table.querySelectorAll('thead th'));
  let sortCol = -1;
  let sortAsc = true;
  ths.forEach((th, colIdx) => {
    const ind = document.createElement('span');
    ind.className = 'sort-ind';
    th.appendChild(ind);
    th.addEventListener('click', () => {
      const tbody = table.querySelector('tbody');
      if (!tbody) return;
      sortAsc = sortCol === colIdx ? !sortAsc : true;
      sortCol = colIdx;
      ths.forEach((other, i) => {
        const span = other.querySelector('.sort-ind');
        if (span) span.textContent = i === colIdx ? (sortAsc ? '↑' : '↓') : '';
      });
      const rows = Array.from(tbody.querySelectorAll('tr'));
      rows.sort((ra, rb) => {
        const ka = parseSortKey(ra.children[colIdx]?.textContent || '');
        const kb = parseSortKey(rb.children[colIdx]?.textContent || '');
        const cmp = ka.isNum && kb.isNum ? ka.val - kb.val : ka.str.localeCompare(kb.str, 'zh-CN');
        return sortAsc ? cmp : -cmp;
      });
      for (const r of rows) tbody.appendChild(r);
    });
  });
}

// 6. Session timeline tab switcher
const tabCurrent = document.getElementById('tabCurrent');
const tabTimeline = document.getElementById('tabTimeline');
const viewCurrent = document.getElementById('viewCurrent');
const viewTimeline = document.getElementById('viewTimeline');
if (tabCurrent && tabTimeline && viewCurrent && viewTimeline) {
  tabCurrent.addEventListener('click', () => {
    tabCurrent.classList.add('active');
    tabTimeline.classList.remove('active');
    viewCurrent.hidden = false;
    viewTimeline.hidden = true;
  });
  tabTimeline.addEventListener('click', () => {
    tabTimeline.classList.add('active');
    tabCurrent.classList.remove('active');
    viewTimeline.hidden = false;
    viewCurrent.hidden = true;
  });
}

// 7. In-page quick actions -> POST /api/r/:token/action (dispatches to Mac agy or cloud Grok)
const docToken = ${safeTokenJson};
const quickMsg = document.getElementById('quickMsg');
const actInote = document.getElementById('actInote');
const actExcel = document.getElementById('actExcel');
const actFollowup = document.getElementById('actFollowup');
const followupInput = document.getElementById('followupInput');

async function triggerAction(action, btn, origLabel, promptText) {
  if (btn) {
    btn.disabled = true;
    btn.textContent = '派发中…';
  }
  if (quickMsg) quickMsg.textContent = '正在下发任务给 Agent…';
  try {
    const res = await fetch('/api/r/' + encodeURIComponent(docToken) + '/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...(promptText ? { prompt: promptText } : {}) }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (quickMsg) quickMsg.textContent = data.error || ('派发失败（HTTP ' + res.status + '）');
      if (btn) { btn.disabled = false; btn.textContent = origLabel; }
      return;
    }
    if (quickMsg) quickMsg.textContent = data.message || '已派发，处理结果将自动发回微信！';
    if (btn) {
      btn.textContent = '已派发 ✓';
      setTimeout(() => { btn.disabled = false; btn.textContent = origLabel; }, 3500);
    }
    if (action === 'followup' && followupInput) followupInput.value = '';
  } catch {
    if (quickMsg) quickMsg.textContent = '网络请求失败，请稍后重试。';
    if (btn) { btn.disabled = false; btn.textContent = origLabel; }
  }
}
if (actInote) actInote.addEventListener('click', () => triggerAction('save_inote', actInote, '沉淀到 iNote', ''));
if (actExcel) actExcel.addEventListener('click', () => triggerAction('export_excel', actExcel, '生成 Excel 发微信', ''));
if (actFollowup) {
  const sendFollowup = () => {
    const q = (followupInput?.value || '').trim();
    if (!q) { if (quickMsg) quickMsg.textContent = '请先输入要追问的内容。'; return; }
    triggerAction('followup', actFollowup, '发送', q);
  };
  actFollowup.addEventListener('click', sendFollowup);
  if (followupInput) {
    followupInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); sendFollowup(); }
    });
  }
}
</script>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'self'; form-action 'none'`,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    },
  });
}

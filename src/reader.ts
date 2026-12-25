// Token-gated encrypted Markdown reader page served at GET /r/<token>.
// Zero external scripts/fonts, strict CSP nonce, dark/light theme, code copy & horizontal-scroll tables.
import { escapeHtml, renderMarkdownToHtml } from './markdown-render';

export interface ReaderDocMeta {
  sessionName?: string;
  workerLabel?: string;
  model?: string;
  workspace?: string;
}

export interface ReaderDocRecord {
  token: string;
  title: string;
  markdown: string;
  meta: ReaderDocMeta;
  createdAt: number;
  expiresAt: number;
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

  // Safely embed raw Markdown in a non-executable JSON script tag for one-click "复制全文".
  const safeRawJson = JSON.stringify(doc.markdown).replace(/</g, '\\u003c');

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
  --bg:#f4f6f9;--card:#ffffff;--text:#1e293b;--muted:#64748b;--border:#e2e8f0;
  --accent:#2563eb;--accent-soft:#eff6ff;--code-bg:#0f172a;--code-text:#e2e8f0;
  --inline-code-bg:#f1f5f9;--inline-code-text:#0f172a;--table-head:#f8fafc;--table-zebra:#fafcff;
}
html[data-theme="dark"]{
  --bg:#0b1120;--card:#111827;--text:#e5e7eb;--muted:#94a3b8;--border:#1f2937;
  --accent:#60a5fa;--accent-soft:#172554;--code-bg:#020617;--code-text:#e2e8f0;
  --inline-code-bg:#1e293b;--inline-code-text:#f8fafc;--table-head:#1e293b;--table-zebra:#0f172a;
}
@media(prefers-color-scheme:dark){
  html:not([data-theme="light"]){
    --bg:#0b1120;--card:#111827;--text:#e5e7eb;--muted:#94a3b8;--border:#1f2937;
    --accent:#60a5fa;--accent-soft:#172554;--code-bg:#020617;--code-text:#e2e8f0;
    --inline-code-bg:#1e293b;--inline-code-text:#f8fafc;--table-head:#1e293b;--table-zebra:#0f172a;
  }
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:-apple-system,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif;line-height:1.75;font-size:16px;-webkit-font-smoothing:antialiased}
.wrap{max-width:780px;margin:0 auto;padding:16px 14px 48px}
.topbar{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px}
.brand{font-size:13px;color:var(--muted);font-weight:600;letter-spacing:.2px}
.actions{display:flex;gap:8px}
.btn{border:1px solid var(--border);background:var(--card);color:var(--text);border-radius:10px;padding:6px 12px;font-size:13px;font-weight:500;cursor:pointer}
.btn:active{opacity:.75}
article{background:var(--card);border:1px solid var(--border);border-radius:18px;padding:24px 20px;box-shadow:0 4px 20px rgba(15,23,42,.05)}
header{border-bottom:1px solid var(--border);padding-bottom:16px;margin-bottom:20px}
header h1{margin:0 0 10px;font-size:21px;line-height:1.38;letter-spacing:-.2px}
.meta{display:flex;flex-wrap:wrap;gap:6px}
.pill{font-size:12px;color:var(--muted);background:var(--bg);border:1px solid var(--border);border-radius:999px;padding:2px 10px}
.content h1,.content h2{font-size:18px;line-height:1.4;margin:24px 0 10px;padding-left:11px;border-left:4px solid var(--accent)}
.content h3{font-size:16.5px;margin:18px 0 8px}
.content h4{font-size:15.5px;margin:14px 0 6px;color:var(--muted)}
.content p{margin:10px 0}
.content strong{font-weight:700}
.content a{color:var(--accent);text-decoration:none;word-break:break-all}
.content ul,.content ol{margin:10px 0;padding-left:22px}
.content li{margin:5px 0}
.content blockquote{margin:14px 0;padding:10px 14px;background:var(--accent-soft);border-left:4px solid var(--accent);border-radius:0 10px 10px 0;font-size:15px}
.content hr{border:none;border-top:1px solid var(--border);margin:20px 0}
.content code{font-family:"SF Mono",Menlo,Consolas,monospace;font-size:13.5px;background:var(--inline-code-bg);color:var(--inline-code-text);padding:2px 6px;border-radius:6px;word-break:break-word}
.code-block{margin:14px 0;border-radius:12px;overflow:hidden;background:var(--code-bg);border:1px solid var(--border)}
.code-head{display:flex;justify-content:space-between;align-items:center;padding:8px 12px;background:rgba(255,255,255,.05);border-bottom:1px solid rgba(255,255,255,.08)}
.code-lang{font-size:12px;color:#94a3b8;font-family:"SF Mono",Menlo,monospace}
.copy-code-btn{border:1px solid rgba(255,255,255,.18);background:transparent;color:#e2e8f0;border-radius:7px;padding:3px 10px;font-size:12px;cursor:pointer}
.code-block pre{margin:0;padding:14px;overflow-x:auto;-webkit-overflow-scrolling:touch}
.code-block code{background:transparent;color:var(--code-text);padding:0;font-size:13px;line-height:1.6;white-space:pre}
.table-wrap{margin:14px 0;overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--border);border-radius:12px}
table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums;min-width:360px}
th,td{padding:10px 12px;border-bottom:1px solid var(--border);vertical-align:top}
th{background:var(--table-head);font-weight:600;white-space:nowrap}
tbody tr:nth-child(even){background:var(--table-zebra)}
tbody tr:last-child td{border-bottom:none}
footer{margin-top:18px;text-align:center;font-size:12px;color:var(--muted)}
</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    <span class="brand">Weixin Agent Gateway · 加密阅览</span>
    <div class="actions">
      <button type="button" class="btn" id="copyAll">复制全文</button>
      <button type="button" class="btn" id="toggleTheme">切换主题</button>
    </div>
  </div>
  <article>
    <header>
      <h1>${safeTitle}</h1>
      <div class="meta">${pills}</div>
    </header>
    <div class="content">${bodyHtml}</div>
  </article>
  <footer>有效期至 ${escapeHtml(formatBeijingTime(doc.expiresAt))}（北京时间）· 256-bit 随机令牌保护</footer>
</div>
<script id="raw-md" type="application/json" nonce="${nonce}">${safeRawJson}</script>
<script nonce="${nonce}">
'use strict';
async function copyText(str, btn, origLabel) {
  try {
    await navigator.clipboard.writeText(str);
    btn.textContent = '已复制 ✓';
    setTimeout(() => { btn.textContent = origLabel; }, 1600);
  } catch {
    btn.textContent = '长按手动复制';
    setTimeout(() => { btn.textContent = origLabel; }, 1800);
  }
}
const rawMd = JSON.parse(document.getElementById('raw-md').textContent || '""');
const copyAllBtn = document.getElementById('copyAll');
copyAllBtn.addEventListener('click', () => copyText(rawMd, copyAllBtn, '复制全文'));
for (const btn of document.querySelectorAll('.copy-code-btn')) {
  btn.addEventListener('click', () => {
    const code = btn.closest('.code-block')?.querySelector('pre code')?.textContent || '';
    copyText(code, btn, '复制代码');
  });
}
document.getElementById('toggleTheme').addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme');
  const dark = cur ? cur === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.setAttribute('data-theme', dark ? 'light' : 'dark');
});
</script>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    },
  });
}

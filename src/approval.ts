// Colored unified git diff renderer & one-click Human-in-the-Loop approval card (GET /a/:token).
// Zero external dependencies, strict CSP nonce, dark/light theme, single-use decision state.
import { escapeHtml } from './markdown-render';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export interface ApprovalRecord {
  token: string;
  title: string;
  summary: string;
  diff: string;
  command: string;
  sessionId: string;
  workerId: string;
  autoResume: boolean;
  status: ApprovalStatus;
  decisionNote: string;
  createdAt: number;
  expiresAt: number;
  decidedAt: number | null;
}

export const CREATE_APPROVALS =
  "CREATE TABLE IF NOT EXISTS approvals (token TEXT PRIMARY KEY, title TEXT NOT NULL, summary TEXT NOT NULL, diff TEXT NOT NULL DEFAULT '', command TEXT NOT NULL DEFAULT '', session_id TEXT NOT NULL DEFAULT 'default', worker_id TEXT NOT NULL DEFAULT '', auto_resume INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'pending', decision_note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, decided_at INTEGER)";

export const DEFAULT_APPROVAL_TTL_MS = 30 * 60 * 1000;
export const MAX_APPROVAL_DIFF_BYTES = 128 * 1024;
export const MAX_APPROVALS_STORED = 100;

function formatBeijingTime(ms: number): string {
  const d = new Date(ms + 8 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** Renders unified git diff text into colorized HTML lines with added/removed stats. */
export function renderUnifiedDiffHtml(diff: string): { html: string; additions: number; deletions: number } {
  const raw = String(diff ?? '').replace(/\r\n/g, '\n').trim();
  if (!raw) return { html: '', additions: 0, deletions: 0 };

  let additions = 0;
  let deletions = 0;
  const lines = raw.split('\n');
  const rows: string[] = [];

  for (const line of lines) {
    const safe = escapeHtml(line || ' ');
    if (line.startsWith('diff --git ') || line.startsWith('index ')) {
      rows.push(`<div class="d-line d-file">${safe}</div>`);
    } else if (line.startsWith('+++ ') || line.startsWith('--- ')) {
      rows.push(`<div class="d-line d-meta">${safe}</div>`);
    } else if (line.startsWith('@@')) {
      rows.push(`<div class="d-line d-hunk">${safe}</div>`);
    } else if (line.startsWith('+')) {
      additions++;
      rows.push(`<div class="d-line d-add">${safe}</div>`);
    } else if (line.startsWith('-')) {
      deletions++;
      rows.push(`<div class="d-line d-del">${safe}</div>`);
    } else {
      rows.push(`<div class="d-line d-ctx">${safe}</div>`);
    }
  }

  return {
    html: `<div class="diff-box"><div class="diff-head"><span>变更详情 (Git Diff)</span><span class="diff-stat"><em class="st-add">+${additions}</em> <em class="st-del">-${deletions}</em></span></div><div class="diff-scroll">${rows.join('')}</div></div>`,
    additions,
    deletions,
  };
}

export function renderApprovalNotFoundPage(): Response {
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>审批单不存在</title>
<style>:root{color-scheme:light dark;font-family:-apple-system,"PingFang SC",system-ui,sans-serif}body{max-width:520px;margin:72px auto;padding:0 24px;text-align:center;line-height:1.7}h1{font-size:20px;margin-bottom:8px}p{opacity:.72;font-size:15px}</style>
</head><body><h1>审批单不存在或已清理</h1><p>该审批链接无效或已过期。</p></body></html>`;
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

export function renderApprovalHtmlPage(record: ApprovalRecord, now = Date.now()): Response {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const effectiveStatus: ApprovalStatus =
    record.status === 'pending' && record.expiresAt <= now ? 'expired' : record.status;
  const isPending = effectiveStatus === 'pending';
  const diffRes = renderUnifiedDiffHtml(record.diff);

  const badgeText =
    effectiveStatus === 'approved'
      ? '已批准执行'
      : effectiveStatus === 'rejected'
        ? '已拒绝'
        : effectiveStatus === 'expired'
          ? '已过期'
          : '等待你的确认';
  const badgeCls =
    effectiveStatus === 'approved'
      ? 'badge-ok'
      : effectiveStatus === 'rejected'
        ? 'badge-no'
        : effectiveStatus === 'expired'
          ? 'badge-exp'
          : 'badge-wait';

  const safeTokenJson = JSON.stringify(record.token);

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>操作审批 · ${escapeHtml(record.title)}</title>
<style nonce="${nonce}">
:root{
  color-scheme:light dark;
  --bg:#f4f6f9;--card:#ffffff;--text:#1e293b;--muted:#64748b;--border:#e2e8f0;
  --add-bg:#dcfce7;--add-text:#14532d;--del-bg:#fee2e2;--del-text:#7f1d1d;
  --hunk-bg:#eff6ff;--hunk-text:#1d4ed8;--file-bg:#f1f5f9;--code-bg:#0f172a;--code-text:#e2e8f0;
}
@media(prefers-color-scheme:dark){
  :root{
    --bg:#0b1120;--card:#111827;--text:#e5e7eb;--muted:#94a3b8;--border:#1f2937;
    --add-bg:#052e16;--add-text:#86efac;--del-bg:#450a0a;--del-text:#fca5a5;
    --hunk-bg:#172554;--hunk-text:#93c5fd;--file-bg:#1e293b;--code-bg:#020617;--code-text:#e2e8f0;
  }
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:-apple-system,"PingFang SC","Hiragino Sans GB",system-ui,sans-serif;line-height:1.65;font-size:15.5px}
.wrap{max-width:820px;margin:0 auto;padding:16px 14px 56px}
.card{background:var(--card);border:1px solid var(--border);border-radius:18px;padding:22px 18px;box-shadow:0 4px 20px rgba(15,23,42,.06)}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;border-bottom:1px solid var(--border);padding-bottom:14px;margin-bottom:16px}
.head h1{margin:0;font-size:19px;line-height:1.38}
.badge{font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;white-space:nowrap}
.badge-wait{background:#fef3c7;color:#92400e}
.badge-ok{background:#dcfce7;color:#166534}
.badge-no{background:#fee2e2;color:#991b1b}
.badge-exp{background:#e2e8f0;color:#475569}
.meta{font-size:12.5px;color:var(--muted);margin-bottom:14px;display:flex;flex-wrap:wrap;gap:8px}
.summary{background:var(--file-bg);border-radius:12px;padding:12px 14px;margin-bottom:16px;white-space:pre-wrap;word-break:break-word}
.cmd-box{background:var(--code-bg);color:var(--code-text);border-radius:12px;padding:12px 14px;margin-bottom:16px;font-family:"SF Mono",Menlo,monospace;font-size:13px;overflow-x:auto;white-space:pre-wrap;word-break:break-all}
.cmd-label{font-size:11.5px;color:#94a3b8;margin-bottom:4px;font-family:-apple-system,sans-serif}
.diff-box{border:1px solid var(--border);border-radius:12px;overflow:hidden;margin-bottom:18px}
.diff-head{display:flex;justify-content:space-between;align-items:center;padding:8px 12px;background:var(--file-bg);border-bottom:1px solid var(--border);font-size:12.5px;font-weight:600}
.diff-stat em{font-style:normal;font-family:"SF Mono",Menlo,monospace;margin-left:6px}
.st-add{color:#16a34a}.st-del{color:#dc2626}
.diff-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch;font-family:"SF Mono",Menlo,Consolas,monospace;font-size:12.5px;line-height:1.55}
.d-line{padding:1px 12px;white-space:pre;min-width:max-content}
.d-file{background:var(--file-bg);font-weight:700;padding-top:6px;padding-bottom:4px;border-top:1px solid var(--border)}
.d-meta{background:var(--file-bg);color:var(--muted)}
.d-hunk{background:var(--hunk-bg);color:var(--hunk-text);font-weight:600}
.d-add{background:var(--add-bg);color:var(--add-text)}
.d-del{background:var(--del-bg);color:var(--del-text)}
.note-input{width:100%;border:1px solid var(--border);background:var(--bg);color:var(--text);border-radius:10px;padding:10px 12px;font:inherit;font-size:14px;margin-bottom:12px}
.btn-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
button{border:none;border-radius:12px;padding:13px 16px;font-size:15.5px;font-weight:700;cursor:pointer}
button:disabled{opacity:.5;cursor:not-allowed}
.btn-approve{background:#16a34a;color:#ffffff}
.btn-reject{background:#dc2626;color:#ffffff}
.result-box{margin-top:14px;padding:12px 14px;border-radius:12px;background:var(--file-bg);font-size:14px;text-align:center}
footer{margin-top:16px;text-align:center;font-size:12px;color:var(--muted)}
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <div class="head">
      <h1>${escapeHtml(record.title)}</h1>
      <span class="badge ${badgeCls}" id="statusBadge">${badgeText}</span>
    </div>
    <div class="meta">
      <span>创建：${escapeHtml(formatBeijingTime(record.createdAt))}</span>
      <span>截止：${escapeHtml(formatBeijingTime(record.expiresAt))}</span>
      ${record.workerId ? `<span>节点：${escapeHtml(record.workerId)}</span>` : ''}
    </div>
    <div class="summary">${escapeHtml(record.summary)}</div>
    ${record.command ? `<div class="cmd-box"><div class="cmd-label">待执行命令</div>${escapeHtml(record.command)}</div>` : ''}
    ${diffRes.html}
    ${
      isPending
        ? `<div id="decisionPanel">
      <input class="note-input" id="noteInput" type="text" maxlength="200" placeholder="可选备注（如：先只改测试文件 / 原因说明）">
      <div class="btn-row">
        <button type="button" class="btn-approve" id="btnApprove">批准执行</button>
        <button type="button" class="btn-reject" id="btnReject">拒绝</button>
      </div>
    </div>`
        : `<div class="result-box">${
            effectiveStatus === 'approved'
              ? '已批准该操作' + (record.decidedAt ? '（' + escapeHtml(formatBeijingTime(record.decidedAt)) + '）' : '')
              : effectiveStatus === 'rejected'
                ? '已拒绝该操作' + (record.decisionNote ? '：' + escapeHtml(record.decisionNote) : '')
                : '该审批单已超过有效期，未执行任何操作。'
          }</div>`
    }
    <div class="result-box" id="feedback" style="display:none"></div>
  </div>
  <footer>Weixin Agent Gateway · 一次性 256-bit 审批令牌</footer>
</div>
<script nonce="${nonce}">
'use strict';
const approvalToken = ${safeTokenJson};
const btnApprove = document.getElementById('btnApprove');
const btnReject = document.getElementById('btnReject');
const noteInput = document.getElementById('noteInput');
const feedback = document.getElementById('feedback');
const badge = document.getElementById('statusBadge');
const panel = document.getElementById('decisionPanel');

async function submitDecision(decision) {
  if (!btnApprove || !btnReject) return;
  btnApprove.disabled = true;
  btnReject.disabled = true;
  feedback.style.display = 'block';
  feedback.textContent = decision === 'approve' ? '正在下发批准指令…' : '正在提交拒绝…';
  try {
    const res = await fetch('/api/a/' + encodeURIComponent(approvalToken) + '/decide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, note: (noteInput?.value || '').trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      feedback.textContent = data.error || ('操作失败（HTTP ' + res.status + '）');
      btnApprove.disabled = false;
      btnReject.disabled = false;
      return;
    }
    if (panel) panel.style.display = 'none';
    if (decision === 'approve') {
      badge.className = 'badge badge-ok';
      badge.textContent = '已批准执行';
      feedback.textContent = data.message || '已批准！已通知节点继续执行，结果将回传微信。';
    } else {
      badge.className = 'badge badge-no';
      badge.textContent = '已拒绝';
      feedback.textContent = data.message || '已拒绝该操作，不会执行。';
    }
  } catch {
    feedback.textContent = '网络请求失败，请刷新页面查看状态。';
    btnApprove.disabled = false;
    btnReject.disabled = false;
  }
}
if (btnApprove) btnApprove.addEventListener('click', () => submitDecision('approve'));
if (btnReject) btnReject.addEventListener('click', () => submitDecision('reject'));
</script>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'`,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    },
  });
}

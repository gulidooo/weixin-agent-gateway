// Zero-dependency Markdown -> Retina HD Card PNG renderer for WeChat (Node 22+ & Chrome Headless CDP).
// Renders crisp 1080px-wide mobile editorial cards (540 CSS px @ 2x DPR) with smart vertical slicing
// so WeChat never compresses ultra-tall images into blurry strips, and always respects the 4 MiB limit.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_CHROME_CANDIDATES = [
  process.env.CHROME_BIN || '',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
].filter(Boolean);

const CARD_CSS_WIDTH = 540;
const CARD_DPR = 2;
const MAX_SLICE_CSS_HEIGHT = 2200;
const MAX_CARD_SLICES = 3;
const MAX_WECHAT_IMAGE_BYTES = 3_600_000;

export function findChromeBinary() {
  for (const candidate of DEFAULT_CHROME_CANDIDATES) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return '';
}

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInline(raw) {
  const codeSpans = [];
  let text = escapeHtml(raw).replace(/`([^`\n]+)`/g, (_m, code) => {
    const idx = codeSpans.length;
    codeSpans.push(`<code>${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label) => `<span class="link">${label}</span>`);
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  text = text.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  return text.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx) => codeSpans[Number(idx)] ?? '');
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function isTableSeparator(line) {
  const t = line.trim();
  return t.includes('-') && /^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(t);
}

function parseTableAligns(line) {
  return splitTableRow(line).map((cell) => {
    if (cell.startsWith(':') && cell.endsWith(':')) return 'center';
    if (cell.endsWith(':')) return 'right';
    return 'left';
  });
}

export function renderCardMarkdownBody(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    const fence = /^```([a-zA-Z0-9_+#.-]*)\s*$/.exec(trimmed);
    if (fence) {
      const lang = fence[1] ? escapeHtml(fence[1]) : 'code';
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push(
        `<div class="code-box"><div class="code-tag">${lang}</div><pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre></div>`,
      );
      continue;
    }

    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      out.push('<hr>');
      i++;
      continue;
    }

    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(trimmed);
    if (heading) {
      const level = Math.min(4, heading[1].length);
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const aligns = parseTableAligns(lines[i + 1]);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead =
        '<thead><tr>' +
        headers.map((h, idx) => `<th style="text-align:${aligns[idx] || 'left'}">${renderInline(h)}</th>`).join('') +
        '</tr></thead>';
      const tbody =
        '<tbody>' +
        bodyRows
          .map(
            (row) =>
              '<tr>' +
              headers
                .map((_h, idx) => `<td style="text-align:${aligns[idx] || 'left'}">${renderInline(row[idx] ?? '')}</td>`)
                .join('') +
              '</tr>',
          )
          .join('') +
        '</tbody>';
      out.push(`<div class="tbl-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      out.push(`<blockquote>${quoteLines.map((q) => renderInline(q)).join('<br>')}</blockquote>`);
      continue;
    }

    if (/^[-*+•]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+•]\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].trim().replace(/^[-*+•]\s+/, ''))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].trim().replace(/^\d+[.)]\s+/, ''))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    const paraLines = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        /^```/.test(curTrim) ||
        /^#{1,6}\s+/.test(curTrim) ||
        /^(?:[-*_]\s*){3,}$/.test(curTrim) ||
        /^>\s?/.test(curTrim) ||
        /^[-*+•]\s+/.test(curTrim) ||
        /^\d+[.)]\s+/.test(curTrim) ||
        (curTrim.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(renderInline(curTrim));
      i++;
    }
    if (paraLines.length) out.push(`<p>${paraLines.join('<br>')}</p>`);
  }

  return out.join('\n');
}

function formatNowBeijing() {
  const d = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function buildCardHtml(markdown, meta = {}) {
  const title = escapeHtml(meta.title || meta.sessionName || 'AI 分析卡片');
  const badgeParts = [meta.model, meta.workspace].filter(Boolean).map((s) => escapeHtml(s));
  const footerParts = [meta.workerLabel, meta.model, meta.workspace, formatNowBeijing()]
    .filter(Boolean)
    .map((s) => escapeHtml(s));
  const bodyHtml = renderCardMarkdownBody(markdown);

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
*{box-sizing:border-box}
html,body{margin:0;padding:0;width:${CARD_CSS_WIDTH}px;background:#eef2f7;color:#1e293b;font-family:-apple-system,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
#card-shell{padding:18px 16px 22px;width:${CARD_CSS_WIDTH}px}
.card{background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;box-shadow:0 8px 24px rgba(15,23,42,.06);overflow:hidden}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:15px 20px;background:linear-gradient(135deg,#f8fafc 0%,#eff6ff 100%);border-bottom:1px solid #e2e8f0}
.head-left{display:flex;align-items:center;gap:9px;min-width:0}
.dot{width:9px;height:9px;border-radius:50%;background:#2563eb;flex:none;box-shadow:0 0 0 3px rgba(37,99,235,.15)}
.title{font-size:15.5px;font-weight:700;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.badge{font-size:11.5px;color:#475569;background:#ffffff;border:1px solid #dbe4f0;border-radius:999px;padding:2px 9px;white-space:nowrap;flex:none}
.card-body{padding:18px 20px 20px;font-size:15.5px;line-height:1.72;word-break:break-word}
.card-body>*:first-child{margin-top:0}
.card-body>*:last-child{margin-bottom:0}
h1,h2{font-size:17px;line-height:1.4;color:#0f172a;margin:20px 0 9px;padding-left:10px;border-left:4px solid #2563eb}
h3{font-size:15.5px;font-weight:700;color:#0f172a;margin:16px 0 7px}
h4{font-size:14.5px;font-weight:600;color:#475569;margin:12px 0 5px}
p{margin:9px 0}
strong{color:#0f172a;font-weight:700}
.link{color:#2563eb;text-decoration:underline;text-underline-offset:2px}
ul,ol{margin:8px 0;padding-left:20px}
li{margin:4px 0}
li::marker{color:#2563eb}
blockquote{margin:12px 0;padding:10px 13px;background:#eff6ff;border-left:3.5px solid #3b82f6;border-radius:0 10px 10px 0;font-size:14.5px;color:#1e3a8a}
hr{border:none;border-top:1px solid #e2e8f0;margin:16px 0}
code{font-family:"SF Mono",Menlo,Consolas,monospace;font-size:13px;background:#f1f5f9;color:#0f172a;padding:1.5px 5px;border-radius:5px}
.code-box{margin:12px 0;border-radius:11px;overflow:hidden;background:#0f172a;color:#e2e8f0}
.code-tag{font-family:"SF Mono",Menlo,Consolas,monospace;font-size:11px;color:#94a3b8;padding:6px 12px;background:rgba(255,255,255,.05);border-bottom:1px solid rgba(255,255,255,.08)}
.code-box pre{margin:0;padding:12px;white-space:pre-wrap;word-break:break-word}
.code-box code{background:transparent;color:#e2e8f0;padding:0;font-size:12.5px;line-height:1.55}
.tbl-wrap{margin:12px 0;border:1px solid #e2e8f0;border-radius:11px;overflow:hidden}
table{width:100%;border-collapse:collapse;font-size:13px;line-height:1.48;font-variant-numeric:tabular-nums;table-layout:auto}
th,td{padding:8px 9px;border-bottom:1px solid #e2e8f0;vertical-align:top;word-break:break-word}
th{background:#f1f5f9;color:#0f172a;font-weight:700}
tbody tr:nth-child(even){background:#f8fafc}
tbody tr:last-child td{border-bottom:none}
.card-foot{padding:10px 20px 13px;border-top:1px solid #f1f5f9;font-size:11.5px;color:#94a3b8;display:flex;justify-content:space-between;align-items:center}
</style>
</head>
<body>
<div id="card-shell">
  <div class="card">
    <div class="card-head">
      <div class="head-left"><span class="dot"></span><span class="title">${title}</span></div>
      ${badgeParts.length ? `<span class="badge">${badgeParts.join(' · ')}</span>` : ''}
    </div>
    <div class="card-body">${bodyHtml}</div>
    <div class="card-foot"><span>${footerParts.join(' · ')}</span></div>
  </div>
</div>
</body>
</html>`;
}

function connectCdp(wsUrl, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const listeners = new Map();

    const timer = setTimeout(() => {
      try { ws.close(); } catch { /* ignore */ }
      reject(new Error('CDP connect timeout'));
    }, timeoutMs);

    ws.addEventListener('open', () => {
      clearTimeout(timer);
      const send = (method, params = {}) =>
        new Promise((res, rej) => {
          const id = nextId++;
          const t = setTimeout(() => {
            pending.delete(id);
            rej(new Error(`CDP timeout: ${method}`));
          }, timeoutMs);
          pending.set(id, {
            resolve: (v) => { clearTimeout(t); res(v); },
            reject: (e) => { clearTimeout(t); rej(e); },
          });
          ws.send(JSON.stringify({ id, method, params }));
        });
      const onceEvent = (eventName) =>
        new Promise((res, rej) => {
          const t = setTimeout(() => {
            listeners.delete(eventName);
            rej(new Error(`CDP event timeout: ${eventName}`));
          }, timeoutMs);
          listeners.set(eventName, (params) => {
            clearTimeout(t);
            listeners.delete(eventName);
            res(params);
          });
        });
      resolve({ send, onceEvent, close: () => { try { ws.close(); } catch { /* ignore */ } } });
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
      if (msg.id && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'));
        else entry.resolve(msg.result);
      } else if (msg.method && listeners.has(msg.method)) {
        listeners.get(msg.method)(msg.params);
      }
    });

    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('CDP WebSocket error'));
    });
  });
}

/**
 * Renders Markdown into 1..3 Retina HD PNG/JPEG images (base64) via local Chrome Headless CDP.
 */
export async function renderMarkdownToCards(markdown, meta = {}, opts = {}) {
  const chromeBin = opts.chromeBin || findChromeBinary();
  if (!chromeBin) {
    throw new Error('Chrome binary not found');
  }
  const timeoutMs = opts.timeoutMs || 20_000;
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'wx-card-'));
  const htmlPath = path.join(tmpDir, 'card.html');
  const profileDir = path.join(tmpDir, 'profile');
  writeFileSync(htmlPath, buildCardHtml(markdown, meta), 'utf8');

  let chrome;
  let cdp;
  try {
    chrome = spawn(
      chromeBin,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-default-apps',
        '--disable-sync',
        '--disable-extensions',
        '--disable-background-networking',
        '--hide-scrollbars',
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );

    const debugPort = await new Promise((resolve, reject) => {
      let stderr = '';
      const t = setTimeout(() => reject(new Error('Chrome headless start timeout')), timeoutMs);
      chrome.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
        const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderr);
        if (m) {
          clearTimeout(t);
          resolve(Number(m[1]));
        }
      });
      chrome.on('error', (err) => { clearTimeout(t); reject(err); });
      chrome.on('exit', (code) => { clearTimeout(t); reject(new Error(`Chrome exited early (${code})`)); });
    });

    const targetsRes = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('No Chrome page target found');
    }

    cdp = await connectCdp(pageTarget.webSocketDebuggerUrl, timeoutMs);
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: CARD_CSS_WIDTH,
      height: 1000,
      deviceScaleFactor: CARD_DPR,
      mobile: true,
    });

    const loaded = cdp.onceEvent('Page.loadEventFired');
    await cdp.send('Page.navigate', { url: `file://${htmlPath}` });
    await loaded;

    const measured = await cdp.send('Runtime.evaluate', {
      expression: 'Math.ceil(document.getElementById("card-shell").getBoundingClientRect().height)',
      returnByValue: true,
    });
    const totalHeight = Math.max(200, Math.min(20_000, Number(measured?.result?.value) || 800));

    const maxCoveredHeight = MAX_SLICE_CSS_HEIGHT * MAX_CARD_SLICES;
    const truncated = totalHeight > maxCoveredHeight;
    const effectiveHeight = Math.min(totalHeight, maxCoveredHeight);
    const sliceCount = Math.max(1, Math.min(MAX_CARD_SLICES, Math.ceil(effectiveHeight / MAX_SLICE_CSS_HEIGHT)));
    const sliceHeight = Math.ceil(effectiveHeight / sliceCount);

    const images = [];
    for (let s = 0; s < sliceCount; s++) {
      const y = s * sliceHeight;
      const h = Math.min(sliceHeight, effectiveHeight - y);
      if (h <= 0) break;

      let cap = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
        clip: { x: 0, y, width: CARD_CSS_WIDTH, height: h, scale: 1 },
      });
      let base64 = cap.data;
      let mimeType = 'image/png';
      // Fall back to high-quality JPEG if PNG approaches WeChat's 4 MiB cap
      if (Buffer.byteLength(base64, 'base64') > MAX_WECHAT_IMAGE_BYTES) {
        cap = await cdp.send('Page.captureScreenshot', {
          format: 'jpeg',
          quality: 90,
          captureBeyondViewport: true,
          clip: { x: 0, y, width: CARD_CSS_WIDTH, height: h, scale: 1 },
        });
        base64 = cap.data;
        mimeType = 'image/jpeg';
      }
      images.push({ base64, mimeType, width: CARD_CSS_WIDTH * CARD_DPR, height: h * CARD_DPR });
    }

    return { images, totalHeight, truncated };
  } finally {
    try { cdp?.close(); } catch { /* ignore */ }
    if (chrome && chrome.exitCode === null) {
      try { chrome.kill('SIGTERM'); } catch { /* ignore */ }
      setTimeout(() => { try { chrome.kill('SIGKILL'); } catch { /* ignore */ } }, 1000).unref();
    }
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

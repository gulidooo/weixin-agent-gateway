# weixin-agent-gateway

**English** | [简体中文](README.zh-CN.md)

Turn WeChat into a **multi-harness, multi-Mac AI Agent control plane** on Cloudflare Workers — connecting local CLI agents (**Antigravity `agy`**, **OpenAI `codex`**, **`pi`**, **`orca`**) and cloud agents (**Grok**) with **Reverse-WebSocket multi-Mac failover**, a **Mobile Web Console**, **Interactive HTML Reader**, **Zero-LLM Media Staging**, **FTS5 Conversation Search**, and **Bidirectional MCP**.

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE) ![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020) ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6) ![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933) ![WeChat](https://img.shields.io/badge/WeChat-07C160)

---

## Architecture Overview

```mermaid
flowchart LR
    WX["WeChat App<br/>ClawBot"]
    UI["Mobile Web Console<br/>/console · /r/:token · /a/:token"]

    subgraph CF["Cloudflare Workers + Durable Object (WeixinAccount SQLite)"]
        POLL["iLink getupdates<br/>Owner Filter & Dedupe"]
        CMD["Zero-LLM Command Router<br/>/new /list /route /model /effort /ws /clear /console"]
        STAGE["Burst Debounce & Media Staging Basket<br/>SQLite: grok_burst + staged_media"]
        SESS["Session & Context Store<br/>SQLite: sessions + context_entries + FTS5"]
        POOL["Reverse-WS Worker Pool & Failover<br/>in_flight_dispatches + grok_outbox"]
        MCP["Bidirectional MCP Server<br/>/mcp (reply, image, file, ctx, approval)"]
    end

    subgraph MACS["Local Mac Daemons (Zero Tunnel · launchd)"]
        AGY["Mac A / B · agy CLI"]
        CODEX["Mac A · codex CLI"]
        PI["Mac A · pi CLI"]
        ORCA["Orca CLI"]
    end

    GROK["Cloud Grok Fallback"]

    WX --> POLL
    POLL -->|"Slash / CN Command"| CMD
    CMD <--> SESS
    CMD -->|"0-LLM Reply"| WX
    POLL -->|"Normal / Media"| STAGE
    STAGE <--> SESS
    STAGE --> POOL
    POOL <-->|"wss:// /ws/agent"| AGY & CODEX & PI & ORCA
    POOL -->|"Offline / Manual Failover"| GROK
    AGY & CODEX & PI & ORCA & GROK -->|"MCP Tools"| MCP
    MCP --> WX
    UI <-->|"HttpOnly Cookie + CSP"| CF
```

---

## Highlights & Capabilities

### 1. Multi-Harness Local & Cloud Runtime Pool (IoC Adapter Registry)
- **Zero-Tunnel Multi-Mac Failover**: Intermittently online Macs connect outbound via Reverse WebSocket (`wss://<worker>/ws/agent`) — no public ports, Cloudflare Tunnel, or Tailscale Funnel needed.
- **Pluggable CLI Harnesses**: Native adapters for **`agy`** (Antigravity CLI), **`codex`** (OpenAI Codex CLI), **`pi`** (Pi Coding Agent), and **`orca`**, plus automatic cloud fallback to **`grok`**.
- **Sleep & DarkWake Resilience**: 15s heartbeats, macOS `IOPMrootDomain` DarkWake detection, zombie half-open socket recovery, and instant failover to backup Mac or cloud Grok if a lid closes mid-turn.
- **Native Session Resume + Cross-Device Memory**: Preserves per-harness conversation/thread IDs (`--conversation`, `codex exec resume`, `pi --session-id`) and automatically injects a compact cross-device context snapshot when switching Macs or handing off from Grok.

### 2. Mobile Web Console (`/console`)
A zero-dependency, strict-CSP mobile control plane with **sticky 1st-level (`监控` / `节点` / `策略` / `会话`) + 2nd-level navigation**:
- **Live Pipeline & Operator Interventions**: Monitor in-flight local tasks, real-time execution steps, retry queues, and live 30-event timelines; intervene in one tap (`⚡ 立即转 Grok`, `🔁 换另一台 Mac`, `🛑 强制中止`, `🔌 踢下线`).
- **Capability-Driven Harness Controls**: Dynamically renders Model selection, Reasoning Effort / Thinking level (`codex` / `pi`), and foldable Local Workspaces based on each harness's declared capabilities.
- **Gateway Policy Controls**: Live-toggle pure-media staging (`all` / `images` / `off`), message debounce window (`0s` / `3s` / `5s` / `10s`), staging TTL (`3m` / `5m` / `10m`), and reply display mode (`auto` / `reader` / `text`).
- **Conversation Detail Bottom Sheet & FTS5 Global Search**: Search across all active and archived sessions in Chinese/English with role/scope filters, `<mark>` keyword highlighting, exact 1-based turn numbers (`第 N 轮`), and a bottom-sheet drawer that jumps straight to the matched turn with Markdown export and direct links to `/r/<token>` reader pages.

### 3. Universal Multimodal Pipeline (Images & Files)
- **Zero-LLM Media Staging Basket**: Solves WeChat's inability to send images and text together — pure photos/files hold safely in `staged_media` (0 tokens wasted) and merge automatically with your follow-up instruction text into **one** multimodal turn, or trigger directly from `/console`.
- **Native Multimodal Input for Every Harness**: The local daemon pre-downloads decrypted attachments to a private `0700` inbox and passes them natively (`codex -i --add-dir`, `pi @file`, `agy` local path).
- **Sandboxed Outbound Media Directives**: Any harness can save an edited image, chart, or file and emit `[[SEND_IMAGE: /abs/path]]` or `[[SEND_FILE: /abs/path]]`; the daemon validates resolved `realpath` containment (blocking `~/.ssh`, `.env`, credentials, etc.) and delivers natively to WeChat.

### 4. Interactive HTML Reader (`/r/:token`) & Diff Approval Cards (`/a/:token`)
- **Unified Interactive Reader**: Replies over 200 chars (or containing tables/code blocks) deliver a crisp mobile conclusion summary plus an interactive HTML page featuring sortable CSV tables, one-tap code copy, A-/A+ font sizing, dark/light mode, sticky collapsible TOC, and quick callbacks (`save_inote`, `export_excel`, `followup`).
- **Colored Git Diff Approval Cards**: Agents can request owner sign-off via `wechat_request_approval` before irreversible actions (`git push`, deletes, deploys); tapping **Approve** on mobile automatically resumes the local agent.

---

## Zero-LLM Command Reference

Pure text commands (without attachments) execute directly in the Durable Object at the edge with zero LLM tokens. Numbered commands also support omitting the leading `/` (e.g. `route 2`, `use 1`, `model 3`, `effort 2`, `ws 2`):

| Command | Aliases | Behavior |
| --- | --- | --- |
| `/console [revoke]` | `/panel`, `/ui`, `控制台`, `面板` | Mints a 30-day HttpOnly cookie entry link to the mobile Web Console (or revokes old links) |
| `/new [name]` | `新对话`, `新会话` | Archives the active session, clears staged media, and opens a new session inheriting route/model/effort/workspace |
| `/list` | `会话列表`, `查看会话` | Lists numbered active and recent sessions with bound route and message count |
| `/use <index\|name>` | `/switch`, `切换`, `use 2` | Switches active session by index, exact ID, name, or unique prefix |
| `/rename [idx] <name>` | `改名`, `重命名` | Renames the active (or indexed) session; new sessions also auto-name after the first topic turn |
| `/nodes` | `/workers`, `/status`, `节点` | Shows online Macs, priority, readiness, and offline fallback strategy |
| `/route [idx\|target]` | `/adapter`, `路由`, `route 1` | Switches between cloud `grok`, runtime pools (`agy`/`codex`/`pi`), or a specific Mac node |
| `/model [idx\|all]` | `模型`, `model 1` | Lists curated Top 8 or all models reported by the active harness and switches model |
| `/effort [idx\|level]` | `/thinking`, `推理`, `effort 2` | Switches reasoning effort / thinking level (`codex` / `pi`) |
| `/ws [idx\|name]` | `/workspace`, `工作区`, `ws 2` | Switches the whitelisted local workspace directory on Mac |
| `/view [1\|2\|3]` | `视图`, `显示模式` | Switches reply presentation (`auto` / `reader` / `text`) |
| `/clear` | `/清空`, `清空暂存` | Clears the staged media attachment basket |
| `/ps` | `/progress`, `进度` | Shows current live local execution step and elapsed time without interrupting |
| `/stop` | `/cancel`, `停止`, `取消` | Immediately aborts the running local task |
| `/help` | `/commands`, `帮助` | Displays the command reference and current session status |

---

## Bidirectional MCP Tools

In addition to all 8 core `wechat_*` tools (`wechat_receive`, `wechat_reply`, `wechat_reply_image`, `wechat_reply_file`, `wechat_get_attachment`, `wechat_push`, `wechat_status`, `wechat_disconnect`), the gateway exposes:

| MCP Tool | Purpose |
| --- | --- |
| `ctx_get` / `ctx_append` | Read or append session entries in DO SQLite (deduplicated on `session_id + role + message_id`) |
| `ctx_search` | Full-text FTS5 + CJK substring search across all active, paused, and archived sessions |
| `ctx_compact` / `ctx_rename` | Persist rolling conversation summaries and update session titles |
| `wechat_request_approval` / `wechat_check_approval` | Send a colored diff approval card to WeChat and wait for / read the owner's decision |

---

## Quick Start & Configuration

### 1. Cloudflare Worker Secrets
```bash
wrangler secret put BRIDGE_TOKEN         # Owner admin & daemon bearer secret (>=32 chars)
wrangler secret put AGENT_TOKEN          # Optional scoped agent bearer secret (no disconnect)
wrangler secret put GROK_WEBHOOK_URL     # Optional cloud Grok fallback webhook URL
wrangler secret put GROK_WEBHOOK_SECRET  # Signing secret for Grok webhook
```

Optional multi-target HTTP webhooks (`WEBHOOK_TARGETS_JSON`) and single-target overrides (`WEBHOOK_ADAPTER` / `WEBHOOK_URL` / `WEBHOOK_SECRET`) are supported via the Strategy registry in [src/webhook-adapter.ts](src/webhook-adapter.ts).

### 2. Optional Plain Variables (`wrangler.jsonc`)
- `APP_ORIGIN`: Public HTTPS origin of your Worker (e.g. `https://your-worker.workers.dev`).
- `GROK_DEBOUNCE_MS` / `GROK_MAX_DEBOUNCE_MS`: Default text burst debounce (`3000` / `10000` ms; also editable live in `/console`).
- `WS_OFFLINE_FALLBACK`: `auto` (default, falls back to `grok`), `<targetName>`, or `queue`.
- `INSTANT_ACK_MODE`: `typing` (default, silent native WeChat typing indicator) or `text`.

### 3. Local Mac Daemons (`agy` / `codex` / `pi`)
Zero external dependencies (Node.js >= 22) with built-in macOS `launchd` installers:
```bash
./clients/local-daemon/install-launchd.sh        # agy daemon
./clients/local-daemon/install-launchd.sh codex  # codex daemon
./clients/local-daemon/install-launchd.sh pi     # pi daemon
```
See [clients/local-daemon/README.md](clients/local-daemon/README.md), [DEPLOY_GROKBOT.md](DEPLOY_GROKBOT.md), and [docs/SECURITY.md](docs/SECURITY.md) for detailed setup and security architecture.

---

## Development & Testing

```bash
npm install
npm run typecheck   # tsc --noEmit
npm test            # node --import tsx --test test/*.test.ts
npm run check       # typecheck + full test suite
npm run build       # wrangler deploy --dry-run
```

---

## Appendix: License & Upstream Attributions

- **License**: This repository is licensed under [MITNC-1.0](LICENSE) (MIT + NO CLAUDE License, Source-Available) — see [LICENSE](LICENSE).
- **Upstream Attributions**: Evolved independently from [pjcoding/weixin-grokbot-bridge](https://github.com/pjcoding/weixin-grokbot-bridge) (MIT), which built upon [devinqiu888/weixin-agent-bridge](https://github.com/devinqiu888/weixin-agent-bridge) (MIT). Full upstream MIT notices and third-party attributions are preserved in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

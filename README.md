# weixin-agent-gateway

Universal **Weixin ClawBot Agent Gateway** on Cloudflare Workers — turning WeChat into a multi-session, multi-runtime Agent entry point with **Strategy-based Webhooks** (`grok` / `agy` / `orca` / `generic`), **Durable Object SQLite Session State Machine**, **Zero-LLM Command Router**, and **Bidirectional MCP**.

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE) ![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020) ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6) ![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933) ![WeChat](https://img.shields.io/badge/WeChat-07C160)

> **Upstream Attribution**: Evolved independently from [pjcoding/weixin-grokbot-bridge](https://github.com/pjcoding/weixin-grokbot-bridge) (MIT), which built upon [devinqiu888/weixin-agent-bridge](https://github.com/devinqiu888/weixin-agent-bridge) (MIT). Full upstream MIT notices and third-party attributions are preserved in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); this repository's work is licensed under [MITNC-1.0](LICENSE) (MIT + NO CLAUDE License).

---

## Architecture Overview

```mermaid
flowchart LR
    WX["WeChat App<br/>ClawBot"]

    subgraph CF["Cloudflare Workers + Durable Object (WeixinAccount SQLite)"]
        POLL["iLink getupdates<br/>Owner Filter & Dedupe"]
        CMD["Zero-LLM Command Router<br/>/new /list /use /route /help"]
        SESS["Session State Machine<br/>SQLite: sessions + session_meta"]
        BURST["Instant Ack + 3s Burst Debounce<br/>SQLite: grok_burst + grok_outbox"]
        STRAT["Webhook Strategy Adapter<br/>grok | agy | orca | generic"]
        MCP["Bidirectional MCP Server<br/>/mcp (reply, image, file, push)"]
    end

    GROK["Grok Bot"]
    AGY["Antigravity (Agy)"]
    ORCA["Orca"]
    GEN["Generic Agent"]

    WX --> POLL
    POLL -->|"Command (no attachments)"| CMD
    CMD <--> SESS
    CMD -->|"Direct WeChat reply (0 LLM)"| WX
    POLL -->|"Normal message"| BURST
    BURST <--> SESS
    BURST --> STRAT
    STRAT -->|"X-Grok-Signature"| GROK
    STRAT -->|"X-Agy-Signature"| AGY
    STRAT -->|"X-Orca-Signature"| ORCA
    STRAT -->|"X-Webhook-Signature"| GEN
    GROK & AGY & ORCA & GEN -->|"MCP Tool Calls"| MCP
    MCP --> WX
```

### Key Capabilities

- **Zero Server, Cloudflare Workers Free Tier**: Powered by SQLite-backed Durable Objects (`WeixinAccount`, `OAuthState`) with no external DB, KV, R2, or Queue required.
- **Strategy Pattern Webhook Adapters**: Clean `WebhookStrategy` interface + extensible registry supporting `grok`, `agy`, `orca`, and `generic` simultaneously, with 100% backward compatibility for `GROK_WEBHOOK_URL` / `GROK_WEBHOOK_SECRET`.
- **Durable Object SQLite Multi-Session State Machine**: Persists `active` / `paused` / `archived` sessions and per-session upstream target bindings, attaching `sessionId` and `sessionName` to every outbound event.
- **Zero-LLM Command Router**: Intercepts `/new`, `/list`, `/use`, `/route`, and `/help` (plus Chinese aliases) directly at the Cloudflare edge before instant-ack, debounce, or webhook dispatch — zero latency, zero LLM tokens.
- **Instant Ack & 3s Burst Debounce**: Replies immediately with `收到，正在处理。` once per burst, merges rapid follow-up messages into a single webhook with `mergedMessageIds`, and passes through images and binary/zip attachments via MCP.

---

## Strategy Pattern Webhook Adapters

| Adapter | Strategy Class | Signature Header | Payload Envelope |
| --- | --- | --- | --- |
| `grok` | `GrokWebhookStrategy` | `X-Grok-Signature: t=<ts>,v1=<hmac>` | Backward-compatible flat JSON (+ `sessionId`, `sessionName`) |
| `agy` | `AgyWebhookStrategy` | `X-Agy-Signature: sha256=<hmac>` (optional secret) | `{ protocol, runtime: "agy", event, session, message }` |
| `orca` | `OrcaWebhookStrategy` | `X-Orca-Signature: t=<ts>,v1=<hmac>` (optional secret) | `{ protocol, runtime: "orca", event, session, payload }` |
| `generic` | `GenericWebhookStrategy` | `X-Webhook-Signature: sha256=<hmac>` (optional secret) | `{ source: "weixin", event, session, message }` |

Custom adapters can be registered at runtime via `registerWebhookStrategy(strategy)` in `src/webhook-adapter.ts`.

---

## Zero-LLM Command Reference

Pure text commands (without attachments) are executed directly in the Durable Object and replied via WeChat without triggering an instant ack or upstream webhook:

| Command | Chinese Aliases | Behavior |
| --- | --- | --- |
| `/new [name]` | `新对话`, `新会话`, `开启新对话` | Archives the active session and creates + activates a new session |
| `/list` | `会话列表`, `查看会话` | Lists active and recent sessions with status, bound target, and message count |
| `/use <name-or-id>` | `/switch <target>`, `切换 <target>` | Switches active session by exact ID, case-insensitive name, or unique prefix |
| `/route [target]` | `/adapter [target]`, `路由 [target]` | Shows configured targets & online local nodes, or binds current session to `grok` / `agy` / `orca` / `<workerId>` / `default` |
| `/nodes` | `/workers`, `/status`, `节点`, `在线状态` | Lists online local Mac nodes (priority & heartbeat freshness) and offline fallback policy |
| `/help` | `/commands`, `帮助` | Prints gateway command help in plain text |

---

## Context MCP Tools & FTS5 Search

All 8 original `wechat_*` MCP tools remain 100% intact, alongside 4 standard Context MCP tools backed by DO SQLite (`context_entries` + FTS5 `context_fts` with CJK-friendly substring fallback):

| MCP Tool | Arguments | Purpose |
| --- | --- | --- |
| `ctx_get` | `{ session_id?, limit? }` | Read active (or specified) session metadata, rolling `summary`, and recent non-compacted entries (default 20) |
| `ctx_append` | `{ role, content, session_id?, message_id? }` | Append an entry to a session and index it in FTS5 (deduplicates on `session_id + role + message_id`) |
| `ctx_search` | `{ query, session_id?, limit? }` | Full-text search across all sessions (including archived & compacted entries), supporting Chinese (1–2 char & 3+ char) and English queries |
| `ctx_compact` | `{ summary, session_id?, keep_recent? }` | Persist a rolling summary on the session and mark entries older than `keep_recent` (default 12) as compacted while keeping them searchable |

Inbound owner messages and outbound `wechat_reply` / `wechat_push` text replies are automatically captured into the active session's `context_entries` and indexed in FTS5.

---

## Configuration Guide

### 1. Backward-Compatible Grok Bot Mode (Default)
```bash
wrangler secret put BRIDGE_TOKEN
wrangler secret put GROK_WEBHOOK_URL
wrangler secret put GROK_WEBHOOK_SECRET
```

### 2. Single-Target Adapter Override
```bash
wrangler secret put WEBHOOK_ADAPTER   # grok | agy | orca | generic
wrangler secret put WEBHOOK_URL       # https://your-agent-bridge.example.com/webhook
wrangler secret put WEBHOOK_SECRET    # optional for agy/orca/generic
```

### 3. Simultaneous Multi-Runtime Routing (`WEBHOOK_TARGETS_JSON`)
Configure multiple upstream runtimes at once and switch per session with `/route <target>`:

```json
[
  {
    "name": "grok",
    "adapter": "grok",
    "url": "https://your-grok-webhook.example.com/hook",
    "secret": "your-grok-signing-secret",
    "default": true
  },
  {
    "name": "agy",
    "adapter": "agy",
    "url": "https://your-agy-bridge.example.com/webhook",
    "secret": "your-agy-signing-secret"
  },
  {
    "name": "orca",
    "adapter": "orca",
    "url": "https://your-orca-bridge.example.com/webhook",
    "secret": "your-orca-signing-secret"
  }
]
```

### Optional Plain Variables
- `APP_ORIGIN`: Your deployed Worker HTTPS origin (e.g. `https://your-worker.your-subdomain.workers.dev`, no trailing slash or `/mcp`).
- `GROK_DEBOUNCE_MS`: Quiet window in ms before flushing a burst (default `3000`).
- `GROK_MAX_DEBOUNCE_MS`: Maximum burst window cap in ms (default `10000`).
- `WS_OFFLINE_FALLBACK`: Behavior when all reverse-WebSocket local nodes (`agy` / `orca`) are offline: `auto` (default, falls back to `grok` / default HTTP webhook), `<targetName>`, or `queue` / `none` (holds in outbox and flushes immediately when a Mac reconnects).

### 4. Reverse WebSocket Local Mac Nodes (`agy` / `orca`, Zero Tunnel)
Connect one or more intermittently online Macs directly to `wss://<your-worker>/ws/agent` (owner `Authorization: Bearer <BRIDGE_TOKEN>`):
- Sub-second liveness detection via 25s heartbeats + sleep/wake recovery.
- Priority-based multi-Mac routing & automatic failover if the primary Mac sleeps or fails to ack.
- Zero public ports, zero Tailscale Funnel / Cloudflare Tunnel required.
- Ready-to-run zero-dependency daemon & macOS `launchd` installer in [clients/local-daemon/README.md](clients/local-daemon/README.md).

---

## Development & Testing

```bash
npm install
npm run typecheck   # tsc --noEmit
npm test            # node --import tsx --test test/*.test.ts
npm run check       # typecheck + full test suite
```

See [DEPLOY_GROKBOT.md](DEPLOY_GROKBOT.md) and [docs/SECURITY.md](docs/SECURITY.md) for deployment steps and security design details.

## License

[MITNC-1.0](LICENSE) (MIT + NO CLAUDE License, Source-Available) — see [LICENSE](LICENSE). Upstream MIT-licensed components and notices are preserved in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

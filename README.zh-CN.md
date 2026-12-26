# weixin-agent-gateway

[English](README.md) | **简体中文**

把微信变成基于 Cloudflare Workers 的**多引擎、多 Mac 个人 AI Agent 网关与移动控制台**——统一连接本地 CLI Agent（**Antigravity `agy`**、**OpenAI `codex`**、**`pi`**、**`orca`**）与云端 Agent（**Grok**），提供**反向 WebSocket 多机热备容灾**、**个人移动 Web 控制台**、**交互式 HTML 阅览页**、**零 Token 附件暂存篮**、**FTS5 全局对话检索**与**双向 MCP**。

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE) ![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020) ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6) ![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933) ![WeChat](https://img.shields.io/badge/WeChat-07C160)

---

## 整体架构

```mermaid
flowchart LR
    WX["微信客户端<br/>ClawBot"]
    UI["个人移动 Web 控制台<br/>/console · /r/:token · /a/:token"]

    subgraph CF["Cloudflare Workers + Durable Object (WeixinAccount SQLite)"]
        POLL["iLink getupdates<br/>Owner 校验与持久去重"]
        CMD["零 Token 指令路由<br/>/new /list /route /model /effort /ws /clear /console"]
        STAGE["防抖合并 & 附件暂存篮<br/>SQLite: grok_burst + staged_media"]
        SESS["会话与记忆存储<br/>SQLite: sessions + context_entries + FTS5"]
        POOL["反向 WS 节点池 & 容灾队列<br/>in_flight_dispatches + grok_outbox"]
        MCP["双向 MCP 服务端<br/>/mcp (reply, image, file, ctx, approval)"]
    end

    subgraph MACS["本地 Mac 守护进程（零内网穿透 · launchd）"]
        AGY["Mac A / B · agy CLI"]
        CODEX["Mac A · codex CLI"]
        PI["Mac A · pi CLI"]
        ORCA["Orca CLI"]
    end

    GROK["云端 Grok 兜底"]

    WX --> POLL
    POLL -->|"斜杠 / 中文指令"| CMD
    CMD <--> SESS
    CMD -->|"零 Token 秒回"| WX
    POLL -->|"普通消息 / 图片文件"| STAGE
    STAGE <--> SESS
    STAGE --> POOL
    POOL <-->|"wss:// /ws/agent"| AGY & CODEX & PI & ORCA
    POOL -->|"离线自动 / 人工接管"| GROK
    AGY & CODEX & PI & ORCA & GROK -->|"MCP 工具调用"| MCP
    MCP --> WX
    UI <-->|"HttpOnly Cookie + 严格 CSP"| CF
```

---

## 核心能力

### 1. 多引擎、多 Mac 反向 WebSocket 热备池（依赖反转架构）
- **零公网端口、零内网穿透**：不定期在线的多台 Mac 主动发起出站 WebSocket 长连（`wss://<worker>/ws/agent`），无需 Cloudflare Tunnel 或 Tailscale Funnel。
- **可插拔多 Harness 引擎**：原生支持 **`agy`**（Antigravity CLI）、**`codex`**（OpenAI Codex CLI）、**`pi`**（Pi Coding Agent）、**`orca`**，并支持云端 **`grok`** 自动兜底。
- **休眠 / 合盖秒级容灾**：15 秒心跳保活、macOS `IOPMrootDomain` 合盖 DarkWake 检测、僵尸半开连接主动回收；主 Mac 合盖或中断时自动切备用 Mac，全离线自动降级云端 Grok 并在回复末尾标明接管来源。
- **原生会话续跑 + 跨端记忆同步**：持久化各引擎原生会话 ID（`--conversation`、`codex exec resume`、`pi --session-id`），跨设备或切换云端 Grok 时自动注入近期上下文与滚动摘要快照。

### 2. 个人移动 Web 控制台（`/console`）
零外部依赖、严格 CSP nonce、HttpOnly Cookie 免密登录，采用**吸顶一级导航（监控｜节点｜策略｜会话）+ 二级导航**设计：
- **实时管道观测与人工干预**：实时展示执行中任务、当前步骤、待投递队列与最近 30 条事件流；支持手机端一键 **`⚡ 立即转 Grok`**、**`🔁 换另一台 Mac`**、**`🛑 强制中止`**、**`🔌 踢下线`**。
- **能力驱动的自适应配置面板**：按当前引擎声明的能力自动显示/隐藏「模型选择」「推理强度 Effort / Thinking（`codex` / `pi`）」与「可折叠本地工作区」。
- **网关策略外显可控**：支持在控制台实时调整纯附件暂存模式（`图片+文件暂存` / `仅图片暂存` / `关闭暂存`）、消息合并防抖窗口（`0s` / `3s` / `5s` / `10s`）、暂存有效期（`3m` / `5m` / `10m`）与回复显示模式（`auto` / `reader` / `text`）。
- **底部抽屉对话详情 + FTS5 全局检索**：跨所有活跃与归档会话毫秒级检索中英文关键词（支持按「我说 / AI 回复」与范围筛选、关键词高亮、精准标出 `第 N 轮`）；点击命中条目直接从底部弹出半屏抽屉定位并高亮该轮，支持链接直点、复制 Markdown、查看跨端滚动摘要及一键打开 `/r/<token>` 交互阅览页。

### 3. 全 Harness 通用多模态（图片 & 文件）
- **零 Token 附件暂存篮**：彻底解决微信不支持图文同发的痛点——纯图片/文件暂存待命（0 Token 浪费），待文字指令发来后自动合并为**一次**多模态调用，也可在控制台直接带指令一键触发。
- **入站原生多模态支持**：本地 Daemon 自动预下载解密附件至私有 `0700` 目录，并按引擎自动传参（`codex -i --add-dir`、`pi @file`、`agy` 本地路径）。
- **出站通用媒体回传指令**：任意引擎（即使未配置 MCP）均可将生成的图片、图表或文件保存到工作区/临时目录，并在回复中输出 `[[SEND_IMAGE: /abs/path]]` 或 `[[SEND_FILE: /abs/path]]`；Daemon 经严格 `realpath` 路径沙箱校验（拦截 `~/.ssh`、`.env`、凭据目录等）后原生回传微信。

### 4. 交互式 HTML 阅览页（`/r/:token`）与彩色 Diff 审批卡（`/a/:token`）
- **统一交互阅览页**：超过 200 字或包含表格/代码块的回复自动在微信发送精炼结论摘要 + 交互 HTML 阅览页链接，支持表格排序/导出 CSV、代码一键复制、A-/A+ 字号调节、深浅色切换、吸顶折叠目录，以及页内快捷回调（`沉淀到 iNote`、`导出 Excel`、`继续追问`）。
- **彩色 Git Diff 审批卡**：执行高危或不可逆操作（如 `git push`、删文件、生产发布）前可通过 `wechat_request_approval` 推送彩色 Diff 到微信，手机一键批准后本地 Agent 自动续跑。

---

## 零 Token 快捷指令速查

纯文本指令（不带附件）均在 Cloudflare Durable Object 边缘层直接执行并秒回，**不消耗模型额度**；带数字序号的指令支持省略斜杠（如 `route 2`、`use 1`、`model 3`、`effort 2`、`ws 2`）：

| 指令 | 中文别名 / 快捷方式 | 功能说明 |
| --- | --- | --- |
| `/console [revoke]` | `/panel`, `/ui`, `控制台`, `面板` | 生成 30 天免密移动控制台入口链接（`revoke` 可作废旧链接） |
| `/new [名称]` | `新对话`, `新会话` | 归档当前会话、清空暂存篮并开启新会话（继承路由/模型/强度/工作区） |
| `/list` | `会话列表`, `查看会话` | 查看带编号的活跃与历史会话列表（含绑定路由与消息数） |
| `/use <序号\|名称>` | `/switch`, `切换`, `use 2` | 按编号、精确 ID、名称或唯一前缀秒切会话 |
| `/rename [序号] <新名>` | `改名`, `重命名` | 重命名当前或指定编号会话（新会话首轮聊出主题后也会自动命名） |
| `/nodes` | `/workers`, `/status`, `节点` | 查看在线 Mac 节点、优先级、就绪状态与离线容灾策略 |
| `/route [序号\|目标]` | `/adapter`, `路由`, `route 1` | 在云端 `grok`、引擎热备池（`agy`/`codex`/`pi`）或指定 Mac 之间秒切 |
| `/model [序号\|all]` | `模型`, `model 1` | 查看常用 Top 8 或全部模型列表并切换 |
| `/effort [序号\|档位]` | `/thinking`, `推理`, `effort 2` | 切换推理强度 / Thinking 档位（`codex` / `pi`） |
| `/ws [序号\|名称]` | `/workspace`, `工作区`, `ws 2` | 切换本机白名单工作区目录 |
| `/view [1\|2\|3]` | `视图`, `显示模式` | 切换回复显示模式（`auto` 智能 / `reader` 阅览页 / `text` 纯文本） |
| `/clear` | `/清空`, `清空暂存` | 清空暂存附件篮 |
| `/ps` | `/progress`, `进度` | 零打扰查询当前本地任务实时执行步骤与耗时 |
| `/stop` | `/cancel`, `停止`, `取消` | 立即中断正在执行的本地任务 |
| `/help` | `/commands`, `帮助` | 查看指令说明与当前会话状态 |

---

## 双向 MCP 工具列表

除完整保留 8 个基础微信工具（`wechat_receive`、`wechat_reply`、`wechat_reply_image`、`wechat_reply_file`、`wechat_get_attachment`、`wechat_push`、`wechat_status`、`wechat_disconnect`）外，还提供：

| MCP 工具 | 用途 |
| --- | --- |
| `ctx_get` / `ctx_append` | 读取或写入 DO SQLite 会话历史（按 `session_id + role + message_id` 幂等去重） |
| `ctx_search` | 跨活跃/暂停/归档会话执行 FTS5 + 中文子串全文检索 |
| `ctx_compact` / `ctx_rename` | 写入跨端滚动记忆摘要与自动更新会话标题 |
| `wechat_request_approval` / `wechat_check_approval` | 推送彩色 Diff 审批卡到微信并等待/查询审批结果 |

---

## 快速部署与配置

### 1. Cloudflare Worker 密钥（Secrets）
```bash
wrangler secret put BRIDGE_TOKEN         # 管理员与守护进程令牌（至少 32 位）
wrangler secret put AGENT_TOKEN          # 可选：受限 Agent 令牌（禁止 disconnect）
wrangler secret put GROK_WEBHOOK_URL     # 可选：云端 Grok 兜底 Webhook 地址
wrangler secret put GROK_WEBHOOK_SECRET  # Grok Webhook 签名密钥
```

如需同时接入多个 HTTP Webhook 目标，可通过 `WEBHOOK_TARGETS_JSON` 或单目标覆盖变量（`WEBHOOK_ADAPTER` / `WEBHOOK_URL` / `WEBHOOK_SECRET`）配置，策略注册表见 [src/webhook-adapter.ts](src/webhook-adapter.ts)。

### 2. 可选环境变量（`wrangler.jsonc`）
- `APP_ORIGIN`：已部署 Worker 的 HTTPS 域名（如 `https://your-worker.workers.dev`）。
- `GROK_DEBOUNCE_MS` / `GROK_MAX_DEBOUNCE_MS`：默认文本合并防抖窗口（默认 `3000` / `10000` ms，也可在 `/console` 实时调节）。
- `WS_OFFLINE_FALLBACK`：本地节点全离线策略，支持 `auto`（默认降级 `grok`）、`<targetName>` 或 `queue`（暂存待上线自动投递）。
- `INSTANT_ACK_MODE`：`typing`（默认，静默触发微信原生「正在输入」）或 `text`。

### 3. 本地 Mac 守护进程（`agy` / `codex` / `pi`）
零第三方依赖（需 Node.js >= 22），内置 macOS `launchd` 一键安装脚本：
```bash
./clients/local-daemon/install-launchd.sh        # 安装并启动 agy 守护进程
./clients/local-daemon/install-launchd.sh codex  # 安装并启动 codex 守护进程
./clients/local-daemon/install-launchd.sh pi     # 安装并启动 pi 守护进程
```
详细部署与安全架构说明见 [clients/local-daemon/README.md](clients/local-daemon/README.md)、[DEPLOY_GROKBOT.md](DEPLOY_GROKBOT.md) 与 [docs/SECURITY.md](docs/SECURITY.md)。

---

## 开发与测试

```bash
npm install
npm run typecheck   # tsc --noEmit
npm test            # node --import tsx --test test/*.test.ts
npm run check       # 类型检查 + 全量测试套件
npm run build       # wrangler deploy --dry-run
```

---

## 附录：开源协议与外部引用

- **开源协议**：本仓库采用 [MITNC-1.0](LICENSE)（MIT + NO CLAUDE License，Source-Available），详见 [LICENSE](LICENSE)。
- **上游致谢与引用**：本项目独立演进自 [pjcoding/weixin-grokbot-bridge](https://github.com/pjcoding/weixin-grokbot-bridge)（MIT），后者基于 [devinqiu888/weixin-agent-bridge](https://github.com/devinqiu888/weixin-agent-bridge)（MIT）。所有上游 MIT 声明与第三方组件说明均完整保留在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

# Local Mac Agent Daemon (`agy` / `orca`)

零公网端口、零外部依赖的本地反向 WebSocket 守护进程。让一台或多台不定期在线的 Mac 通过纯出站 `wss://` 长连接接入你的 `weixin-agent-gateway` Cloudflare Worker，实现：

- **秒级心跳探活 + 休眠唤醒自动重连**（无需 Tailscale Funnel / Cloudflare Tunnel）
- **多 Mac 按优先级自动切换**（主力 Mac 在线优先接单；合盖离线自动切备用 Mac；两台全离线自动降级云端 Grok Bot）
- **双保险回复**：优先由 `agy` 直接调用网关 `/mcp`（支持 `wechat_reply` / `wechat_reply_image` / `wechat_get_attachment` / `ctx_*`），若未调用则由 Daemon 自动兜底转发纯文本回复
- **按 `sessionId` 串行排队**，避免连续多条消息并发打架

---

## 1. 给 `agy` 挂载网关 MCP（每台 Mac 执行一次）

```bash
agy mcp add \
  --header "Authorization: Bearer <你的 BRIDGE_TOKEN>" \
  weixin \
  https://weixin-agent-gateway.yyx3254.workers.dev/mcp
```

验证：
```bash
agy mcp list
```

---

## 2. 快速前台试跑

```bash
export PATH="/opt/homebrew/bin:$HOME/.local/bin:$PATH"
GATEWAY_URL=https://weixin-agent-gateway.yyx3254.workers.dev \
BRIDGE_TOKEN="<你的 BRIDGE_TOKEN>" \
WORKER_ID="mac-pro" \
WORKER_LABEL="MacBook-Pro" \
WORKER_RUNTIME="agy" \
WORKER_PRIORITY="100" \
WORKDIR="$HOME/Documents/workspace" \
node clients/local-daemon/daemon.mjs
```

在另一台备用 Mac 上跑同一条命令，只需改：
- `WORKER_ID="mac-air"`
- `WORKER_LABEL="MacBook-Air"`
- `WORKER_PRIORITY="50"`（低于主力机的 `100`）

---

## 3. 配置 macOS 开机自启（`launchd`）

```bash
chmod +x clients/local-daemon/install-launchd.sh
# 第一次执行生成 ~/.config/weixin-agent-daemon/env 模板
./clients/local-daemon/install-launchd.sh

# 编辑填好 BRIDGE_TOKEN / WORKER_ID / WORKER_PRIORITY 后再执行一次即启动
./clients/local-daemon/install-launchd.sh
```

查看日志与状态：
```bash
tail -f ~/Library/Logs/weixin-agent-daemon.log
launchctl list | grep weixin-agent-gateway
```

---

## 4. 微信端常用指令

- `/nodes`（或 `节点` / `/status`）：查看当前在线的 Mac 节点、优先级、心跳活跃时间及全离线降级策略
- `/route agy`：当前会话走 `agy` 在线 Mac 池（自动按优先级切换；全离线默认自动降级到 `grok`）
- `/route mac-pro`：将当前会话固定到某一台指定 Mac
- `/route grok`（或 `/route default`）：切回云端 Grok Bot

---

## 5. 可选网关环境变量（Cloudflare Worker）

- `WS_OFFLINE_FALLBACK`：两台 Mac 全离线时的行为：
  - 不填或 `auto`（默认）：自动降级至已配置的 `grok`（或默认 HTTP Webhook），并向微信发一次提示
  - `queue` / `none`：不降级云端，消息暂存在 DO SQLite 队列中，任意一台 Mac 上线重连后**立刻自动推送执行**
  - `<targetName>`：指定降级到某一个 HTTP Webhook 目标

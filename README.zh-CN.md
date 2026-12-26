# weixin-agent-gateway

把微信变成基于 Cloudflare Workers 的**多引擎、多 Mac 个人 AI Agent 网关与移动控制台**——统一调度本地 CLI Agent（**Antigravity `agy`**、**OpenAI `codex`**、**`pi`**、**`orca`**）与云端 **Grok**，零公网端口、零外部数据库。

> 完整英文架构文档与配置参考见 [README.md](README.md)；Grok Bot 部署见 [DEPLOY_GROKBOT.md](DEPLOY_GROKBOT.md)；本地 Mac 守护进程安装见 [clients/local-daemon/README.md](clients/local-daemon/README.md)。

---

## 核心能力一览

1. **多引擎 & 多 Mac 反向 WebSocket 热备池**
   - 原生适配 `agy`、`codex`、`pi`、`orca` 与云端 `grok`，基于依赖反转的 Harness 能力协议自动适配模型、推理强度（Effort / Thinking）与本地工作区；
   - 支持多台不定期在线的 Mac 按优先级路由，内置 15 秒心跳、macOS 合盖 DarkWake 检测与休眠秒级容灾（主节点离线自动切备机或降级云端 Grok）。
2. **个人移动 Web 控制台（`/console`）**
   - 吸顶一二级导航（**监控｜节点｜策略｜会话**），严格 CSP + HttpOnly Cookie 免密登录；
   - 实时观测任务步骤、待投递队列与 30 条事件流，支持一键 `⚡ 立即转 Grok` / `🔁 换一台 Mac` / `🛑 强制中止` / `🔌 踢下线`；
   - **会话详情底部抽屉 + FTS5 中英文全局检索**：跨所有历史与归档会话毫秒级检索关键词，精准标出「第 N 轮」，点击直接弹出抽屉定位并高亮该轮，支持复制 Markdown 与直达交互阅览页；
   - 网关策略外显可控：实时调节纯附件暂存模式、防抖合并窗口（0s / 3s / 5s / 10s）与暂存有效期。
3. **全 Harness 通用多模态（图片 & 文件）**
   - **零 Token 附件暂存篮**：纯发图/文件不盲调模型，等文字指令一并打包成一次多模态调用（`/clear` 可清空）；
   - 入站自动预下载并按引擎原生传参（`codex -i --add-dir`、`pi @file`、`agy` 本地路径）；
   - 出站支持通用 `[[SEND_IMAGE: /abs/path]]` / `[[SEND_FILE: /abs/path]]`（附带严格 `realpath` 路径沙箱）原生回传图片/文件到微信。
4. **交互式 HTML 阅览页（`/r/:token`）与彩色 Diff 审批卡（`/a/:token`）**
   - 长回复与表格/代码块自动生成手机端交互阅览页（表格排序/导出 CSV、代码一键复制、字号与深浅色切换、快捷追问与沉淀 iNote）；
   - 危险本地操作可推送彩色 Diff 审批卡，手机一键批准后本地 Agent 自动续跑。

---

## 附录：开源协议与外部引用

- **开源协议**：本仓库采用 [MITNC-1.0](LICENSE)（MIT + NO CLAUDE License，Source-Available），详见 [LICENSE](LICENSE)。
- **上游致谢与引用**：本项目独立演进自 [pjcoding/weixin-grokbot-bridge](https://github.com/pjcoding/weixin-grokbot-bridge)（MIT），后者基于 [devinqiu888/weixin-agent-bridge](https://github.com/devinqiu888/weixin-agent-bridge)（MIT）。所有上游 MIT 声明与第三方组件说明均完整保留在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

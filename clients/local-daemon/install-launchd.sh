#!/usr/bin/env bash
set -euo pipefail

# Installs a macOS launchd LaunchAgent for the Weixin Agent Gateway local daemon.
# Secrets stay in ~/.config/weixin-agent-daemon/env (chmod 600), never inside git.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_DIR="$HOME/.config/weixin-agent-daemon"
ENV_FILE="$CONFIG_DIR/env"
RUNNER_FILE="$CONFIG_DIR/run.sh"
LOG_DIR="$HOME/Library/Logs"
PLIST_PATH="$HOME/Library/LaunchAgents/com.weixin-agent-gateway.daemon.plist"

NODE_BIN="${NODE_BIN:-$(command -v node || echo /opt/homebrew/bin/node)}"
if [[ ! -x "$NODE_BIN" ]]; then
  echo "Error: node (>=22) not found. Set NODE_BIN or install Node.js 22+." >&2
  exit 1
fi

mkdir -p "$CONFIG_DIR" "$HOME/Library/LaunchAgents" "$LOG_DIR"

if [[ ! -f "$ENV_FILE" ]]; then
  cat > "$ENV_FILE" <<EOF
# Weixin Agent Gateway Local Daemon config (chmod 600)
GATEWAY_URL=https://weixin-agent-gateway.yyx3254.workers.dev
BRIDGE_TOKEN=REPLACE_WITH_YOUR_BRIDGE_TOKEN

# Unique per Mac (e.g. mac-pro vs mac-air); higher priority receives traffic first when both are online
WORKER_ID=$(hostname -s | tr '[:upper:]' '[:lower:]')-agy
WORKER_LABEL=$(hostname -s)
WORKER_RUNTIME=agy
WORKER_PRIORITY=100

# Working directory for agy / orca
WORKDIR=$HOME/Documents/workspace

# Optional agy settings
AGY_BIN=$HOME/.local/bin/agy
AGY_MODE=auto
# AGY_MODEL=gemini-4-neon-high
# AGY_SKIP_PERMISSIONS=false
# Defaults managed by daemon.mjs (uncomment only to override):
# AGENT_IDLE_TIMEOUT_MS=300000
# AGENT_MAX_DURATION_MS=3600000
# PROGRESS_HINT_MS=300000
# FALLBACK_REPLY_ENABLED=true
EOF
  chmod 600 "$ENV_FILE"
  echo "Created template env file: $ENV_FILE"
  echo "Please edit BRIDGE_TOKEN, WORKER_ID, and WORKER_PRIORITY in $ENV_FILE, then re-run this script."
  exit 0
fi

if grep -q "REPLACE_WITH_YOUR_BRIDGE_TOKEN" "$ENV_FILE"; then
  echo "Error: BRIDGE_TOKEN is still a placeholder in $ENV_FILE. Please edit it first." >&2
  exit 1
fi

# Copy daemon runtime files outside ~/Documents so macOS launchd is never blocked by Documents TCC.
cp "$SCRIPT_DIR/daemon.mjs" "$CONFIG_DIR/daemon.mjs"
cp "$SCRIPT_DIR/executors.mjs" "$CONFIG_DIR/executors.mjs"
cp "$SCRIPT_DIR/card-renderer.mjs" "$CONFIG_DIR/card-renderer.mjs"
chmod 700 "$CONFIG_DIR/daemon.mjs"
chmod 600 "$CONFIG_DIR/executors.mjs" "$CONFIG_DIR/card-renderer.mjs"

cat > "$RUNNER_FILE" <<EOF
#!/usr/bin/env bash
set -euo pipefail
export PATH="/opt/homebrew/bin:\$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
set -a
source "$ENV_FILE"
set +a
exec "$NODE_BIN" "$CONFIG_DIR/daemon.mjs"
EOF
chmod 700 "$RUNNER_FILE"

cat > "$PLIST_PATH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.weixin-agent-gateway.daemon</string>
  <key>ProgramArguments</key>
  <array>
    <string>$RUNNER_FILE</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/weixin-agent-daemon.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/weixin-agent-daemon.err.log</string>
</dict>
</plist>
EOF

launchctl unload "$PLIST_PATH" 2>/dev/null || true
launchctl load -w "$PLIST_PATH"

echo "Installed and started com.weixin-agent-gateway.daemon"
echo "Logs: tail -f $LOG_DIR/weixin-agent-daemon.log"

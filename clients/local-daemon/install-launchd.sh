#!/usr/bin/env bash
set -euo pipefail

# Installs a macOS launchd LaunchAgent for the Weixin Agent Gateway local daemon.
# Usage:
#   ./install-launchd.sh           # Default agy runtime (com.weixin-agent-gateway.daemon)
#   ./install-launchd.sh codex     # Additional codex runtime (com.weixin-agent-gateway.daemon-codex)
#   ./install-launchd.sh pi        # Additional pi runtime (com.weixin-agent-gateway.daemon-pi)
# Secrets stay in ~/.config/weixin-agent-daemon/env (chmod 600), never inside git.

RUNTIME_ARG="${1:-agy}"
RUNTIME_ARG="$(echo "$RUNTIME_ARG" | tr '[:upper:]' '[:lower:]')"
case "$RUNTIME_ARG" in
  agy|codex|pi|orca) ;;
  *)
    echo "Error: unsupported runtime '$RUNTIME_ARG' (supported: agy, codex, pi, orca)" >&2
    exit 1
    ;;
esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_DIR="$HOME/.config/weixin-agent-daemon"
ENV_FILE="$CONFIG_DIR/env"
LOG_DIR="$HOME/Library/Logs"

if [[ "$RUNTIME_ARG" == "agy" ]]; then
  SERVICE_LABEL="com.weixin-agent-gateway.daemon"
  RUNNER_FILE="$CONFIG_DIR/run.sh"
  LOG_OUT="$LOG_DIR/weixin-agent-daemon.log"
  LOG_ERR="$LOG_DIR/weixin-agent-daemon.err.log"
else
  SERVICE_LABEL="com.weixin-agent-gateway.daemon-$RUNTIME_ARG"
  RUNNER_FILE="$CONFIG_DIR/run-$RUNTIME_ARG.sh"
  LOG_OUT="$LOG_DIR/weixin-agent-daemon-$RUNTIME_ARG.log"
  LOG_ERR="$LOG_DIR/weixin-agent-daemon-$RUNTIME_ARG.err.log"
fi
PLIST_PATH="$HOME/Library/LaunchAgents/$SERVICE_LABEL.plist"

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

# Working directory for local runtimes (agy / codex / pi / orca)
WORKDIR=$HOME/Documents/workspace

# Optional runtime settings
AGY_BIN=$HOME/.local/bin/agy
AGY_MODE=auto
# AGY_MODEL=gemini-4-neon-high
# CODEX_BIN=/opt/homebrew/bin/codex
# CODEX_SANDBOX=workspace-write
# PI_BIN=$HOME/.local/bin/pi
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
rm -f "$CONFIG_DIR/card-renderer.mjs"
chmod 700 "$CONFIG_DIR/daemon.mjs"
chmod 600 "$CONFIG_DIR/executors.mjs"

HOST_SLUG="$(hostname -s | tr '[:upper:]' '[:lower:]')"
HOST_LABEL="$(hostname -s)"

if [[ "$RUNTIME_ARG" == "agy" ]]; then
  cat > "$RUNNER_FILE" <<EOF
#!/usr/bin/env bash
set -euo pipefail
export PATH="/opt/homebrew/bin:\$HOME/.local/bin:\$HOME/.bun/bin:/usr/local/bin:/usr/bin:/bin"
set -a
source "$ENV_FILE"
set +a
exec "$NODE_BIN" "$CONFIG_DIR/daemon.mjs"
EOF
else
  cat > "$RUNNER_FILE" <<EOF
#!/usr/bin/env bash
set -euo pipefail
export PATH="/opt/homebrew/bin:\$HOME/.local/bin:\$HOME/.bun/bin:/usr/local/bin:/usr/bin:/bin"
set -a
source "$ENV_FILE"
set +a
export WORKER_RUNTIME="$RUNTIME_ARG"
export WORKER_ID="${HOST_SLUG}-${RUNTIME_ARG}"
export WORKER_LABEL="${HOST_LABEL} (${RUNTIME_ARG})"
unset AGY_MODEL
export STATE_FILE="$CONFIG_DIR/state-${HOST_SLUG}-${RUNTIME_ARG}.json"
exec "$NODE_BIN" "$CONFIG_DIR/daemon.mjs"
EOF
fi
chmod 700 "$RUNNER_FILE"

cat > "$PLIST_PATH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$SERVICE_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$RUNNER_FILE</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$LOG_OUT</string>
  <key>StandardErrorPath</key>
  <string>$LOG_ERR</string>
</dict>
</plist>
EOF

launchctl unload "$PLIST_PATH" 2>/dev/null || true
launchctl load -w "$PLIST_PATH"

echo "Installed and started $SERVICE_LABEL (runtime=$RUNTIME_ARG)"
echo "Logs: tail -f $LOG_OUT"

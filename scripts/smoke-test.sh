#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLI="$ROOT_DIR/bin/codex-bridge.js"
TMP_DIR="$(mktemp -d /tmp/codex-bridge-smoke.XXXXXX)"
RUN_A_STOP=""
RUN_B_STOP=""

cleanup() {
  if [[ -n "$RUN_A_STOP" && -x "$RUN_A_STOP" ]]; then
    "$RUN_A_STOP" >/dev/null 2>&1 || true
  fi
  if [[ -n "$RUN_B_STOP" && -x "$RUN_B_STOP" ]]; then
    "$RUN_B_STOP" >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR"
}

fail() {
  echo "[FAIL] $1" >&2
  exit 1
}

assert_contains() {
  local haystack="$1"
  local needle="$2"
  local label="$3"
  if [[ "$haystack" != *"$needle"* ]]; then
    fail "$label"
  fi
}

assert_file_exists() {
  local file_path="$1"
  local label="$2"
  [[ -e "$file_path" ]] || fail "$label"
}

pass() {
  echo "[OK] $1"
}

trap cleanup EXIT

echo "codex-bridge smoke test"
echo ""

SETTINGS_PATH="$TMP_DIR/settings.json"
cat >"$SETTINGS_PATH" <<'EOF'
{
  // keep me
  "editor.fontSize": 16,
}
EOF

node "$CLI" bootstrap vscode-proxy --settings "$SETTINGS_PATH" >/dev/null
node -e '
  const fs = require("fs");
  const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  if (data["editor.fontSize"] !== 16) process.exit(1);
  if (data["http.proxy"] !== "http://127.0.0.1:7897") process.exit(1);
  if (data["https.proxy"] !== "http://127.0.0.1:7897") process.exit(1);
' "$SETTINGS_PATH" || fail "bootstrap vscode-proxy should preserve existing JSONC settings"
pass "bootstrap vscode-proxy preserves JSONC settings"

BRIDGE_CONFIG="$TMP_DIR/bridge/config.json"
WRAPPER_PATH="$TMP_DIR/bridge/wrapper"
node "$CLI" setup codex --config "$BRIDGE_CONFIG" --wrapper "$WRAPPER_PATH" >/dev/null
assert_file_exists "$BRIDGE_CONFIG" "setup codex should write a custom bridge config"
assert_file_exists "$WRAPPER_PATH" "setup codex should write a custom wrapper"
WRAPPER_CONTENT="$(cat "$WRAPPER_PATH")"
assert_contains "$WRAPPER_CONTENT" "CODEX_BRIDGE_CONFIG_PATH=\"$BRIDGE_CONFIG\"" "wrapper should pin the custom bridge config path"
STATUS_OUTPUT="$(node "$CLI" status --bridge-config "$BRIDGE_CONFIG")"
assert_contains "$STATUS_OUTPUT" "Bridge config: $BRIDGE_CONFIG" "status should honor --bridge-config"
pass "custom bridge config chain works end-to-end"

RUN_HELP_OUTPUT="$(CODEX_BRIDGE_CONFIG_PATH="$BRIDGE_CONFIG" node "$CLI" run --help | head -n 2)"
assert_contains "$RUN_HELP_OUTPUT" "Codex CLI" "run should forward to the real codex binary with a custom config"
pass "run forwards through the custom bridge config"

FAKE_HOME="$TMP_DIR/fake-home"
mkdir -p "$FAKE_HOME/.vscode-server/extensions/openai.chatgpt-bad/bin/linux-x86_64"
cat >"$FAKE_HOME/.vscode-server/extensions/openai.chatgpt-bad/bin/linux-x86_64/codex" <<'EOF'
#!/bin/sh
exit 0
EOF
chmod 0644 "$FAKE_HOME/.vscode-server/extensions/openai.chatgpt-bad/bin/linux-x86_64/codex"
DETECT_OUTPUT="$(HOME="$FAKE_HOME" node "$CLI" detect-codex)"
assert_contains "$DETECT_OUTPUT" "[WARN]" "detect-codex should mark a non-executable codex candidate as WARN"
pass "detect-codex distinguishes executable and non-executable candidates"

OPENCLAW_A_CONFIG="$TMP_DIR/openclaw-a.json"
OPENCLAW_B_CONFIG="$TMP_DIR/openclaw-b.json"
RUN_A_DIR="$TMP_DIR/run-a"
RUN_B_DIR="$TMP_DIR/run-b"
node "$CLI" setup openclaw --bridge-config "$BRIDGE_CONFIG" --config "$OPENCLAW_A_CONFIG" --run-dir "$RUN_A_DIR" --port 19281 >/dev/null
node "$CLI" setup openclaw --bridge-config "$BRIDGE_CONFIG" --config "$OPENCLAW_B_CONFIG" --run-dir "$RUN_B_DIR" --port 19282 >/dev/null
RUN_A_STOP="$RUN_A_DIR/stop.sh"
RUN_B_STOP="$RUN_B_DIR/stop.sh"
"$RUN_A_DIR/start.sh" >/dev/null
"$RUN_B_DIR/start.sh" >/dev/null
STATUS_A="$("$RUN_A_DIR/status.sh")"
STATUS_B="$("$RUN_B_DIR/status.sh")"
assert_contains "$STATUS_A" "gateway: ws://127.0.0.1:19281" "run-a should report its own gateway port"
assert_contains "$STATUS_B" "gateway: ws://127.0.0.1:19282" "run-b should report its own gateway port"
pass "generated OpenClaw runtime scripts stay instance-scoped"

echo ""
echo "[OK] smoke test completed"

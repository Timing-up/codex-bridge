const crypto = require("crypto");
const path = require("path");
const { loadJsonFile, saveJsonFile, writeTextFile } = require("./utils");

const HOME = process.env.HOME || "/root";

function defaultOpenClawConfigPath() {
  return path.join(HOME, ".openclaw", "openclaw.json");
}

function defaultRunDir() {
  return path.join(HOME, ".openclaw-run");
}

function defaultGatewayToken() {
  return crypto.randomBytes(20).toString("hex");
}

async function writeOpenClawArtifacts({
  configPath,
  runDir,
  wrapperPath,
  proxy,
  telegramBotToken,
  gatewayToken,
  model,
  port,
  bind
}) {
  const existing = await loadJsonFile(configPath, {});
  const merged = buildOpenClawConfig(existing, {
    wrapperPath,
    proxy,
    telegramBotToken,
    gatewayToken,
    model
  });

  await saveJsonFile(configPath, merged);
  await writeRunScripts(runDir, proxy, configPath, port, bind);

  return {
    configPath,
    runDir,
    gatewayToken: merged.gateway.auth.token,
    telegramEnabled: Boolean(merged.channels && merged.channels.telegram && merged.channels.telegram.enabled)
  };
}

function buildOpenClawConfig(existing, { wrapperPath, proxy, telegramBotToken, gatewayToken, model }) {
  const next = {
    ...existing,
    agents: {
      ...(existing.agents || {}),
      defaults: {
        ...((existing.agents && existing.agents.defaults) || {}),
        cliBackends: {
          ...(((existing.agents && existing.agents.defaults) || {}).cliBackends || {}),
          "codex-cli": {
            command: wrapperPath,
            args: [
              "exec",
              "--json",
              "--dangerously-bypass-approvals-and-sandbox",
              "--skip-git-repo-check"
            ],
            resumeArgs: [
              "exec",
              "resume",
              "{sessionId}",
              "--dangerously-bypass-approvals-and-sandbox",
              "--json",
              "--skip-git-repo-check"
            ],
            output: "jsonl",
            resumeOutput: "jsonl",
            modelArg: "--model",
            imageArg: "--image",
            sessionMode: "existing"
          }
        },
        model: {
          ...(((existing.agents && existing.agents.defaults) || {}).model || {}),
          primary: model
        }
      }
    },
    commands: {
      ...((existing.commands || {})),
      native: "auto",
      nativeSkills: "auto",
      restart: true,
      ownerDisplay: "raw"
    },
    gateway: {
      ...(existing.gateway || {}),
      auth: {
        ...(((existing.gateway || {}).auth) || {}),
        mode: "token",
        token: gatewayToken || (((existing.gateway || {}).auth || {}).token) || defaultGatewayToken()
      }
    }
  };

  if (telegramBotToken) {
    next.channels = {
      ...(existing.channels || {}),
      telegram: {
        ...(((existing.channels || {}).telegram) || {}),
        enabled: true,
        botToken: telegramBotToken,
        dmPolicy: "pairing",
        proxy,
        network: {
          autoSelectFamily: false
        },
        groups: {
          "*": {
            requireMention: true
          }
        }
      }
    };
  }

  return next;
}

async function writeRunScripts(runDir, proxy, configPath, port, bind) {
  const envSh = `#!/usr/bin/env bash

export HTTP_PROXY="${proxy}"
export HTTPS_PROXY="${proxy}"
export NO_PROXY="127.0.0.1,localhost"
export OPENCLAW_CONFIG_PATH="${configPath}"

export OPENCLAW_PORT="${port}"
export OPENCLAW_BIND="${bind}"
`;

  const superviseSh = `#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="${runDir}"
LOG_FILE="$BASE_DIR/openclaw.stdout.log"
SUPERVISOR_PID_FILE="$BASE_DIR/openclaw-supervisor.pid"
GATEWAY_PID_FILE="$BASE_DIR/openclaw-gateway.pid"
STOP_FILE="$BASE_DIR/stop"

mkdir -p "$BASE_DIR"
echo "$$" >"$SUPERVISOR_PID_FILE"
rm -f "$STOP_FILE"

source "$BASE_DIR/env.sh"

cd "${HOME}"

while true; do
  if [[ -f "$STOP_FILE" ]]; then
    rm -f "$STOP_FILE" "$GATEWAY_PID_FILE" "$SUPERVISOR_PID_FILE"
    exit 0
  fi

  openclaw gateway run \\
    --allow-unconfigured \\
    --bind "$OPENCLAW_BIND" \\
    --port "$OPENCLAW_PORT" \\
    >>"$LOG_FILE" 2>&1 &

  gateway_pid="$!"
  echo "$gateway_pid" >"$GATEWAY_PID_FILE"
  wait "$gateway_pid" || true

  rm -f "$GATEWAY_PID_FILE"

  if [[ -f "$STOP_FILE" ]]; then
    rm -f "$STOP_FILE" "$SUPERVISOR_PID_FILE"
    exit 0
  fi

  sleep 2
done
`;

  const startSh = `#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="${runDir}"
SUPERVISOR_PID_FILE="$BASE_DIR/openclaw-supervisor.pid"
GATEWAY_PID_FILE="$BASE_DIR/openclaw-gateway.pid"
LOG_FILE="$BASE_DIR/openclaw.stdout.log"
STOP_FILE="$BASE_DIR/stop"

mkdir -p "$BASE_DIR"

find_supervisor_pid() {
  ps -ef | grep -F "$BASE_DIR/supervise.sh" | grep -v grep | awk 'NR==1 {print $2}' || true
}

find_gateway_pid() {
  local parent_pid="$1"
  if [[ -z "$parent_pid" ]]; then
    return 0
  fi
  ps -o pid= --ppid "$parent_pid" | awk 'NR==1 {gsub(/^ +| +$/, "", $1); print $1}' || true
}

supervisor_pid=""
if [[ -f "$SUPERVISOR_PID_FILE" ]]; then
  supervisor_pid="$(cat "$SUPERVISOR_PID_FILE")"
fi

if [[ -z "\${supervisor_pid}" ]] || ! kill -0 "$supervisor_pid" 2>/dev/null; then
  supervisor_pid="$(find_supervisor_pid)"
fi

if [[ -n "\${supervisor_pid}" ]] && kill -0 "$supervisor_pid" 2>/dev/null; then
  gateway_pid="$(find_gateway_pid "$supervisor_pid")"
  echo "openclaw is already running with supervisor PID $supervisor_pid"
  if [[ -n "\${gateway_pid}" ]]; then
    echo "gateway PID $gateway_pid"
  fi
  exit 0
fi

rm -f "$SUPERVISOR_PID_FILE" "$GATEWAY_PID_FILE" "$STOP_FILE"

source "$BASE_DIR/env.sh"

cd "${HOME}"
setsid nohup "$BASE_DIR/supervise.sh" >>"$LOG_FILE" 2>&1 </dev/null &

for _ in $(seq 1 10); do
  supervisor_pid=""
  if [[ -f "$SUPERVISOR_PID_FILE" ]]; then
    supervisor_pid="$(cat "$SUPERVISOR_PID_FILE")"
  fi
  if [[ -z "\${supervisor_pid}" ]] || ! kill -0 "$supervisor_pid" 2>/dev/null; then
    supervisor_pid="$(find_supervisor_pid)"
  fi
  gateway_pid="$(find_gateway_pid "$supervisor_pid")"

  if [[ -n "\${supervisor_pid}" ]] && kill -0 "$supervisor_pid" 2>/dev/null; then
    echo "openclaw started with supervisor PID $supervisor_pid"
    if [[ -n "\${gateway_pid}" ]] && kill -0 "$gateway_pid" 2>/dev/null; then
      echo "gateway PID $gateway_pid"
    fi
    echo "log: $LOG_FILE"
    exit 0
  fi

  sleep 1
done

echo "openclaw failed to start; check $LOG_FILE" >&2
rm -f "$SUPERVISOR_PID_FILE" "$GATEWAY_PID_FILE"
exit 1
`;

  const stopSh = `#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="${runDir}"
SUPERVISOR_PID_FILE="$BASE_DIR/openclaw-supervisor.pid"
GATEWAY_PID_FILE="$BASE_DIR/openclaw-gateway.pid"
STOP_FILE="$BASE_DIR/stop"

find_supervisor_pid() {
  ps -ef | grep -F "$BASE_DIR/supervise.sh" | grep -v grep | awk 'NR==1 {print $2}' || true
}

find_gateway_pid() {
  local parent_pid="$1"
  if [[ -z "$parent_pid" ]]; then
    return 0
  fi
  ps -o pid= --ppid "$parent_pid" | awk 'NR==1 {gsub(/^ +| +$/, "", $1); print $1}' || true
}

supervisor_pid=""
if [[ -f "$SUPERVISOR_PID_FILE" ]]; then
  supervisor_pid="$(cat "$SUPERVISOR_PID_FILE")"
fi
gateway_pid=""
if [[ -f "$GATEWAY_PID_FILE" ]]; then
  gateway_pid="$(cat "$GATEWAY_PID_FILE")"
fi

if [[ -z "\${supervisor_pid}" ]] || ! kill -0 "$supervisor_pid" 2>/dev/null; then
  supervisor_pid="$(find_supervisor_pid)"
fi

if [[ -z "\${gateway_pid}" ]] || ! kill -0 "$gateway_pid" 2>/dev/null; then
  gateway_pid="$(find_gateway_pid "$supervisor_pid")"
fi

if [[ -z "\${gateway_pid}" && -z "\${supervisor_pid}" ]]; then
  echo "openclaw is not running"
  rm -f "$SUPERVISOR_PID_FILE" "$GATEWAY_PID_FILE" "$STOP_FILE"
  exit 0
fi

touch "$STOP_FILE"

if [[ -n "\${gateway_pid}" ]]; then
  kill -TERM "$gateway_pid" 2>/dev/null || true
fi
if [[ -n "\${supervisor_pid}" ]]; then
  kill -TERM "$supervisor_pid" 2>/dev/null || true
fi

for _ in $(seq 1 20); do
  gateway_alive=0
  supervisor_alive=0
  if [[ -n "\${gateway_pid}" ]] && kill -0 "$gateway_pid" 2>/dev/null; then
    gateway_alive=1
  fi
  if [[ -n "\${supervisor_pid}" ]] && kill -0 "$supervisor_pid" 2>/dev/null; then
    supervisor_alive=1
  fi
  if [[ "$gateway_alive" -eq 0 && "$supervisor_alive" -eq 0 ]]; then
    rm -f "$SUPERVISOR_PID_FILE" "$GATEWAY_PID_FILE" "$STOP_FILE"
    echo "openclaw stopped"
    exit 0
  fi
  sleep 1
done

echo "openclaw did not stop cleanly; sending SIGKILL"
if [[ -n "\${gateway_pid}" ]]; then
  kill -KILL "$gateway_pid" 2>/dev/null || true
fi
if [[ -n "\${supervisor_pid}" ]]; then
  kill -KILL "$supervisor_pid" 2>/dev/null || true
fi
rm -f "$SUPERVISOR_PID_FILE" "$GATEWAY_PID_FILE" "$STOP_FILE"
echo "openclaw stopped"
`;

  const statusSh = `#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="${runDir}"
SUPERVISOR_PID_FILE="$BASE_DIR/openclaw-supervisor.pid"
GATEWAY_PID_FILE="$BASE_DIR/openclaw-gateway.pid"
LOG_FILE="$BASE_DIR/openclaw.stdout.log"

find_supervisor_pid() {
  ps -ef | grep -F "$BASE_DIR/supervise.sh" | grep -v grep | awk 'NR==1 {print $2}' || true
}

find_gateway_pid() {
  local parent_pid="$1"
  if [[ -z "$parent_pid" ]]; then
    return 0
  fi
  ps -o pid= --ppid "$parent_pid" | awk 'NR==1 {gsub(/^ +| +$/, "", $1); print $1}' || true
}

source "$BASE_DIR/env.sh"

supervisor_pid=""
if [[ -f "$SUPERVISOR_PID_FILE" ]]; then
  supervisor_pid="$(cat "$SUPERVISOR_PID_FILE")"
fi

gateway_pid=""
if [[ -f "$GATEWAY_PID_FILE" ]]; then
  gateway_pid="$(cat "$GATEWAY_PID_FILE")"
fi

if [[ -z "\${supervisor_pid}" ]] || ! kill -0 "$supervisor_pid" 2>/dev/null; then
  supervisor_pid="$(find_supervisor_pid)"
fi

if [[ -z "\${gateway_pid}" ]] || ! kill -0 "$gateway_pid" 2>/dev/null; then
  gateway_pid="$(find_gateway_pid "$supervisor_pid")"
fi

if [[ -z "\${supervisor_pid}" ]] || ! kill -0 "$supervisor_pid" 2>/dev/null; then
  echo "openclaw is not running"
  exit 1
fi

echo "openclaw is running"
echo "supervisor pid: $supervisor_pid"
echo "gateway pid: \${gateway_pid:-unavailable}"
echo "gateway: ws://127.0.0.1:\${OPENCLAW_PORT}"
echo "proxy: \${HTTP_PROXY}"
echo "log: $LOG_FILE"
`;

  await writeTextFile(path.join(runDir, "env.sh"), envSh, 0o755);
  await writeTextFile(path.join(runDir, "supervise.sh"), superviseSh, 0o755);
  await writeTextFile(path.join(runDir, "start.sh"), startSh, 0o755);
  await writeTextFile(path.join(runDir, "stop.sh"), stopSh, 0o755);
  await writeTextFile(path.join(runDir, "status.sh"), statusSh, 0o755);
}

module.exports = {
  defaultGatewayToken,
  defaultOpenClawConfigPath,
  defaultRunDir,
  writeOpenClawArtifacts
};

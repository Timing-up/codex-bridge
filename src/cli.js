const path = require("path");
const { detectCodexCandidates, pickCodexBinary } = require("./codex");
const { loadJsonFile, saveJsonFile, saveMergedJsoncFile, canConnectTcp, printJson } = require("./utils");
const { defaultOpenClawConfigPath, defaultRunDir, writeOpenClawArtifacts } = require("./openclaw");
const { runCodex } = require("./runner");

const DEFAULT_PROXY = "http://127.0.0.1:7897";
const HOME = process.env.HOME || "/root";
const CLI_ENTRY_PATH = path.resolve(__dirname, "..", "bin", "codex-bridge.js");
const DEFAULT_SETTINGS_PATH = path.join(
  HOME,
  ".vscode-server",
  "data",
  "Machine",
  "settings.json"
);
const DEFAULT_CONFIG_PATH = path.join(HOME, ".config", "codex-bridge", "config.json");
const DEFAULT_WRAPPER_PATH = path.join(HOME, ".local", "bin", "codex-bridge-run");

function printSection(title) {
  console.log(title);
}

function printLine(label, value) {
  console.log(`${label}: ${value}`);
}

function printStatusLine(status, message) {
  console.log(`[${status}] ${message}`);
}

function printIndented(value) {
  console.log(`  ${value}`);
}

function printHelp() {
  console.log(`codex-bridge

Usage:
  codex-bridge doctor [--json]
  codex-bridge detect-codex [--json]
  codex-bridge bootstrap vscode-proxy [--proxy URL] [--settings PATH]
  codex-bridge setup codex [--wrapper PATH] [--config PATH]
  codex-bridge setup openclaw [--bridge-config PATH] [--config PATH] [--run-dir PATH] [--telegram-bot-token TOKEN] [--gateway-token TOKEN] [--model MODEL] [--port PORT] [--bind ADDRESS]
  codex-bridge status [--bridge-config PATH] [--json]
  codex-bridge run [--bridge-config PATH] [codex args...]

Notes:
  - "run" is intended to be used as a stable wrapper by OpenClaw or other callers.
  - If you only need VS Code Remote Codex, bootstrap vscode-proxy is usually enough.`);
}

async function cmdDoctor() {
  const candidates = await detectCodexCandidates();
  const codexBinary = candidates.find((item) => item.executable) || null;
  const settings = await loadJsonFile(DEFAULT_SETTINGS_PATH, {}, { allowJsonc: true });
  const proxyUrl =
    settings["http.proxy"] || settings["https.proxy"] || process.env.HTTP_PROXY || process.env.HTTPS_PROXY || DEFAULT_PROXY;

  const parsed = safeParseProxy(proxyUrl);
  let proxyReachable = false;
  if (parsed) {
    proxyReachable = await canConnectTcp(parsed.hostname, parsed.port);
  }

  const report = {
    settingsPath: DEFAULT_SETTINGS_PATH,
    proxyUrl,
    proxyReachable,
    codexCandidateCount: candidates.length,
    selectedCodex: codexBinary ? codexBinary.path : null
  };

  return report;
}

async function printDoctor(args) {
  const report = await cmdDoctor();
  if (args.includes("--json")) {
    printJson(report);
    return;
  }

  printSection("codex-bridge doctor");
  console.log("");
  printSection("Environment");
  printLine("VS Code settings", report.settingsPath);
  printLine("Proxy setting", report.proxyUrl);
  printLine("Codex candidates", report.codexCandidateCount);
  if (report.selectedCodex) {
    printLine("Selected codex", report.selectedCodex);
  } else {
    printLine("Selected codex", "not found");
  }
  console.log("");
  printSection("Checks");
  printStatusLine(report.proxyReachable ? "OK" : "WARN", `Proxy endpoint ${report.proxyReachable ? "is reachable" : "is not reachable"}`);
  printStatusLine(report.selectedCodex ? "OK" : "WARN", `Codex binary ${report.selectedCodex ? "was detected" : "was not detected"}`);
  console.log("");
  printSection("Next");
  if (!report.proxyReachable) {
    printIndented("Check SSH RemoteForward and confirm 127.0.0.1:7897 is listening on the remote host.");
  }
  if (!report.selectedCodex) {
    printIndented("Open the remote host once with VS Code Remote SSH so the OpenAI/Codex extension can be installed.");
  }
  if (report.proxyReachable && report.selectedCodex) {
    printIndented("Run `codex-bridge setup codex` if you want OpenClaw to call the local Codex CLI.");
  }
}

async function cmdDetectCodex(args) {
  const asJson = args.includes("--json");
  const candidates = await detectCodexCandidates();
  if (asJson) {
    printJson({ candidates });
    return;
  }

  if (candidates.length === 0) {
    printSection("codex-bridge detect-codex");
    console.log("");
    printStatusLine("WARN", "No codex binaries found.");
    console.log("");
    printSection("Next");
    printIndented("Open the remote host once with VS Code Remote SSH so the OpenAI/Codex extension can be installed.");
    return;
  }

  printSection("codex-bridge detect-codex");
  console.log("");
  printStatusLine("OK", `Found ${candidates.length} candidate${candidates.length === 1 ? "" : "s"}.`);
  console.log("");
  printSection("Candidates");
  for (const candidate of candidates) {
    const mark = candidate.executable ? "[OK]" : "[WARN]";
    console.log(`${mark} ${candidate.path}`);
  }
}

async function cmdBootstrapVscodeProxy(args) {
  const proxy = getArgValue(args, "--proxy") || DEFAULT_PROXY;
  const settingsPath = getArgValue(args, "--settings") || DEFAULT_SETTINGS_PATH;
  await saveMergedJsoncFile(settingsPath, {
    "http.proxy": proxy,
    "https.proxy": proxy
  });

  printSection("codex-bridge bootstrap vscode-proxy");
  console.log("");
  printStatusLine("OK", "Updated VS Code proxy settings.");
  console.log("");
  printSection("Files");
  printLine("Settings path", settingsPath);
  console.log("");
  printSection("Values");
  printLine("http.proxy", proxy);
  printLine("https.proxy", proxy);
  console.log("");
  printSection("Next");
  printIndented("Reconnect the remote VS Code session if the extension host was already running.");
  printIndented("Run `codex-bridge doctor` to verify proxy reachability.");
}

async function cmdSetupCodex(args) {
  const wrapperPath = getArgValue(args, "--wrapper") || DEFAULT_WRAPPER_PATH;
  const configPath = getArgValue(args, "--config") || DEFAULT_CONFIG_PATH;
  const codexPath = await pickCodexBinary();
  if (!codexPath) {
    throw new Error("No usable codex binary found. Run `codex-bridge detect-codex` first.");
  }

  const proxy = (await resolveProxyFromSettings(DEFAULT_SETTINGS_PATH)) || DEFAULT_PROXY;
  const config = {
    codexPath,
    proxy,
    wrapperPath,
    settingsPath: DEFAULT_SETTINGS_PATH,
    generatedAt: new Date().toISOString()
  };

  await saveJsonFile(configPath, config);
  await writeWrapperScript(wrapperPath, configPath);

  printSection("codex-bridge setup codex");
  console.log("");
  printStatusLine("OK", "Generated bridge config and wrapper.");
  console.log("");
  printSection("Files");
  printLine("Bridge config", configPath);
  printLine("Wrapper path", wrapperPath);
  console.log("");
  printSection("Resolved");
  printLine("Codex binary", codexPath);
  printLine("Proxy", proxy);
  console.log("");
  printSection("Suggested OpenClaw cliBackends.codex-cli config");
  printJson({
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
  });
  console.log("");
  printSection("Next");
  printIndented("Run `codex-bridge status` to confirm the bridge state.");
  printIndented("Run `codex-bridge setup openclaw` if you want to generate OpenClaw config and run scripts.");
}

async function cmdSetupOpenClaw(args) {
  const bridgeConfigPath = resolveBridgeConfigPath(args);
  const configPath = getArgValue(args, "--config") || defaultOpenClawConfigPath();
  const runDir = getArgValue(args, "--run-dir") || defaultRunDir();
  const telegramBotToken = getArgValue(args, "--telegram-bot-token");
  const gatewayToken = getArgValue(args, "--gateway-token");
  const model = getArgValue(args, "--model") || "codex-cli/gpt-5.4";
  const port = getArgValue(args, "--port") || "18789";
  const bind = getArgValue(args, "--bind") || "loopback";
  const storedConfig = await loadJsonFile(bridgeConfigPath, null);

  if (!storedConfig || !storedConfig.wrapperPath) {
    throw new Error("codex bridge is not initialized. Run `codex-bridge setup codex` first.");
  }

  const proxy = storedConfig.proxy || (await resolveProxyFromSettings(DEFAULT_SETTINGS_PATH)) || DEFAULT_PROXY;
  const result = await writeOpenClawArtifacts({
    configPath,
    runDir,
    wrapperPath: storedConfig.wrapperPath,
    proxy,
    telegramBotToken,
    gatewayToken,
    model,
    port,
    bind
  });

  const updatedBridgeConfig = {
    ...(storedConfig || {}),
    openclaw: {
      configPath,
      runDir,
      model,
      port,
      bind,
      telegramEnabled: result.telegramEnabled,
      updatedAt: new Date().toISOString()
    }
  };
  await saveJsonFile(bridgeConfigPath, updatedBridgeConfig);

  printSection("codex-bridge setup openclaw");
  console.log("");
  printStatusLine("OK", "Generated OpenClaw config and runtime scripts.");
  console.log("");
  printSection("Files");
  printLine("OpenClaw config", result.configPath);
  printLine("Run directory", result.runDir);
  console.log("");
  printSection("Runtime");
  printLine("Model", model);
  printLine("Bind", bind);
  printLine("Port", port);
  printLine("Proxy", proxy);
  printLine("Telegram", telegramBotToken ? "enabled" : "disabled");
  printLine("Gateway token", result.gatewayToken);
  console.log("");
  printSection("Next");
  printIndented(path.join(result.runDir, "start.sh"));
  printIndented(path.join(result.runDir, "status.sh"));
  printIndented(path.join(result.runDir, "stop.sh"));
}

async function cmdStatus(args) {
  const bridgeConfigPath = resolveBridgeConfigPath(args);
  const bridgeConfig = await loadJsonFile(bridgeConfigPath, null);
  const doctor = await cmdDoctor();

  const report = {
    doctor,
    bridgeConfigPath,
    bridgeConfigured: Boolean(bridgeConfig),
    wrapperPath: bridgeConfig ? bridgeConfig.wrapperPath || null : null,
    openclaw: bridgeConfig && bridgeConfig.openclaw ? bridgeConfig.openclaw : null
  };

  if (args.includes("--json")) {
    printJson(report);
    return;
  }

  printSection("codex-bridge status");
  console.log("");
  printSection("Bridge");
  printLine("Bridge config", report.bridgeConfigured ? report.bridgeConfigPath : "not initialized");
  printLine("Wrapper path", report.wrapperPath || "not initialized");
  console.log("");
  printSection("Checks");
  printStatusLine(doctor.proxyReachable ? "OK" : "WARN", `Proxy endpoint ${doctor.proxyReachable ? "is reachable" : "is not reachable"}`);
  printStatusLine(doctor.selectedCodex ? "OK" : "WARN", `Codex binary ${doctor.selectedCodex ? "is available" : "is not available"}`);
  if (doctor.selectedCodex) {
    printLine("Selected codex", doctor.selectedCodex);
  }
  console.log("");
  printSection("OpenClaw");
  if (report.openclaw) {
    printStatusLine("OK", "OpenClaw bridge settings are initialized.");
    printLine("OpenClaw config", report.openclaw.configPath);
    printLine("OpenClaw run dir", report.openclaw.runDir);
    printLine("OpenClaw model", report.openclaw.model);
    printLine("OpenClaw port", report.openclaw.port);
    printLine("Telegram", report.openclaw.telegramEnabled ? "enabled" : "disabled");
  } else {
    printStatusLine("INFO", "OpenClaw is not initialized.");
  }
  console.log("");
  printSection("Next");
  if (!report.bridgeConfigured) {
    printIndented("Run `codex-bridge setup codex` to create the stable wrapper and bridge config.");
  } else if (!report.openclaw) {
    printIndented("Run `codex-bridge setup openclaw` if you want to generate OpenClaw config and runtime scripts.");
  } else {
    printIndented(`Use ${path.join(report.openclaw.runDir, "status.sh")} to inspect the generated OpenClaw runtime.`);
  }
}

async function cmdRun(args) {
  const bridgeConfigPath = resolveBridgeConfigPath(args);
  const forwardedArgs = stripInternalArgs(args, ["--bridge-config"]);
  const storedConfig = await loadJsonFile(bridgeConfigPath, null);
  const codexPath = (storedConfig && storedConfig.codexPath) || (await pickCodexBinary());
  if (!codexPath) {
    throw new Error("No usable codex binary found. Run `codex-bridge detect-codex` first.");
  }

  const proxyFromSettings =
    (storedConfig && storedConfig.proxy) || (await resolveProxyFromSettings(DEFAULT_SETTINGS_PATH));
  const env = { ...process.env };
  if (proxyFromSettings) {
    env.HTTP_PROXY = env.HTTP_PROXY || proxyFromSettings;
    env.HTTPS_PROXY = env.HTTPS_PROXY || proxyFromSettings;
    env.NO_PROXY = env.NO_PROXY || "127.0.0.1,localhost";
  }

  env.CODEX_BRIDGE_CONFIG_PATH = bridgeConfigPath;

  const code = await runCodex(codexPath, forwardedArgs, env);
  process.exit(code);
}

async function main(args) {
  const [command, subcommand, ...rest] = args;

  if (!command || command === "--help" || command === "-h") {
    printHelp();
    return;
  }

  if (command === "doctor") {
    await printDoctor([subcommand, ...rest].filter(Boolean));
    return;
  }

  if (command === "detect-codex") {
    await cmdDetectCodex([subcommand, ...rest].filter(Boolean));
    return;
  }

  if (command === "bootstrap" && subcommand === "vscode-proxy") {
    await cmdBootstrapVscodeProxy(rest);
    return;
  }

  if (command === "setup" && subcommand === "codex") {
    await cmdSetupCodex(rest);
    return;
  }

  if (command === "setup" && subcommand === "openclaw") {
    await cmdSetupOpenClaw(rest);
    return;
  }

  if (command === "status") {
    await cmdStatus([subcommand, ...rest].filter(Boolean));
    return;
  }

  if (command === "run") {
    await cmdRun([subcommand, ...rest].filter(Boolean));
    return;
  }

  throw new Error(`Unknown command: ${[command, subcommand].filter(Boolean).join(" ")}`);
}

function getArgValue(args, name) {
  const index = args.indexOf(name);
  if (index === -1) {
    return null;
  }
  return args[index + 1] || null;
}

function safeParseProxy(proxyUrl) {
  try {
    const parsed = new URL(proxyUrl);
    return {
      hostname: parsed.hostname,
      port: Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80))
    };
  } catch {
    return null;
  }
}

async function resolveProxyFromSettings(settingsPath) {
  const settings = await loadJsonFile(settingsPath, {}, { allowJsonc: true });
  return settings["http.proxy"] || settings["https.proxy"] || null;
}

function resolveBridgeConfigPath(args) {
  return getArgValue(args, "--bridge-config") || process.env.CODEX_BRIDGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
}

function stripInternalArgs(args, flagNames) {
  const flags = new Set(flagNames);
  const remaining = [];
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    if (flags.has(value)) {
      index += 1;
      continue;
    }
    remaining.push(value);
  }
  return remaining;
}

async function writeWrapperScript(wrapperPath, configPath) {
  const fs = require("fs/promises");
  const script = `#!/usr/bin/env bash
set -euo pipefail
export CODEX_BRIDGE_CONFIG_PATH="${configPath}"
exec "${process.execPath}" "${CLI_ENTRY_PATH}" run "$@"
`;
  await fs.mkdir(path.dirname(wrapperPath), { recursive: true });
  await fs.writeFile(wrapperPath, script, { mode: 0o755 });
  await fs.chmod(wrapperPath, 0o755);
}

module.exports = {
  main
};

# codex-bridge

一个面向远程服务器场景的轻量桥接工具，用于通过 SSH 端口转发复用本地代理能力，在远程环境中低配置接入 Codex，并可选为 OpenClaw 提供稳定的 `codex-cli` 调用入口。

codex-bridge is a lightweight CLI for using Codex on remote servers through SSH-forwarded proxy, with optional OpenClaw integration.

它帮助你：

- 通过 SSH `RemoteForward` 将本地代理能力复用到远程服务器
- 初始化远程 VS Code Server 的代理设置
- 自动发现远程 VS Code 扩展中的 `codex` 二进制
- 为 OpenClaw 生成稳定的 `codex-cli` wrapper
- 可选生成 OpenClaw 配置和后台运行脚本

It helps you:

- reuse a local proxy on a remote server through SSH `RemoteForward`
- bootstrap VS Code Remote proxy settings
- discover the Codex binary installed by the VS Code extension
- generate a stable wrapper for OpenClaw to call `codex-cli`
- optionally generate OpenClaw config and runtime scripts

## 项目定位

`codex-bridge` 默认不是常驻后台服务，而是一个按需执行的 wrapper / bridge 命令。

典型调用链如下：

```text
openclaw -> codex-bridge -> codex
```

也就是说：

- `openclaw` 在需要调用模型时临时执行一次 `codex-bridge`
- `codex-bridge` 负责找到真实 `codex`、注入代理环境、转发参数
- 执行完成后退出
- 它本身不需要常驻后台

因此，只要 `openclaw` 本身在后台运行，终端关闭不会影响后续对 `codex-bridge` 的调用。

## 适用场景

- 企业合规网络与统一出口环境
- 堡垒机 / 跳板机场景下的远程开发
- 无法直接访问 Codex 服务的远程云服务器或 GPU 服务器
- 希望在远程服务器上部署 OpenClaw，并通过 Telegram 调用本地 Codex 的用户

## 工作原理

一条典型链路如下：

```text
本地代理
  -> SSH RemoteForward
  -> 远程 127.0.0.1:7897
  -> 远程 VS Code / Codex / OpenClaw 统一复用
```

本地 SSH 配置示例见：
[ssh-config.example](./examples/ssh-config.example)

远程 VS Code Server 设置示例见：
[vscode-settings.json](./examples/vscode-settings.json)

OpenClaw `codex-cli` 片段示例见：
[openclaw-cli-backend.json](./examples/openclaw-cli-backend.json)

## 功能列表

当前版本已经提供：

- `doctor`
- `detect-codex`
- `bootstrap vscode-proxy`
- `setup codex`
- `setup openclaw`
- `status`
- `run`

## 安装

当前仓库是一个本地 Node CLI 项目。

### 方式一：直接在仓库内运行

```bash
node ./bin/codex-bridge.js doctor
```

### 方式二：安装为全局命令

```bash
npm link
codex-bridge doctor
```

要求：

- Node.js 20 或更高版本
- 远程机器上已经通过 VS Code Remote SSH 安装过 OpenAI/Codex 扩展

## 使用路径说明

### 路径 A：只让远程 VS Code 中的 Codex 可用

如果你的目标只是让远程 VS Code 中的 Codex 插件能够正常使用，那么通常只需要完成以下两步：

1. 配置 SSH `RemoteForward`
2. 执行 `codex-bridge bootstrap vscode-proxy`

这种场景下：

- 不需要 `openclaw`
- 通常也不需要执行 `codex-bridge setup codex`

因为 VS Code 插件本身会直接使用自己的扩展环境和登录流程。

### 路径 B：让 OpenClaw 调用本地 Codex

如果你希望：

- 在远程服务器上部署 OpenClaw
- 让 OpenClaw 调用本机的 Codex CLI
- 进一步通过 Telegram 等方式与服务器交互

那么才需要继续做桥接配置：

1. 配置 SSH `RemoteForward`
2. 初始化远程 VS Code 代理
3. 执行 `codex-bridge setup codex`
4. 可选执行 `codex-bridge setup openclaw`

这里的 `setup codex` 不是为了让 VS Code 插件本身登录 Codex，而是为了：

- 稳定发现远程 `codex`
- 提供固定的 wrapper 路径
- 处理参数兼容
- 给 OpenClaw 提供可靠入口

## 快速开始

### 仅用于远程 VS Code Codex

```bash
codex-bridge bootstrap vscode-proxy
codex-bridge doctor
```

### 用于 OpenClaw + Codex

```bash
codex-bridge setup codex
codex-bridge setup openclaw
codex-bridge status
```

如果还需要 Telegram，可在 `setup openclaw` 时附加：

```bash
codex-bridge setup openclaw --telegram-bot-token <TOKEN>
```

## 命令说明

### `doctor`

检查远程机器的 VS Code 代理设置、代理连通性，以及可发现的 `codex` 二进制。

```bash
codex-bridge doctor
codex-bridge doctor --json
```

### `detect-codex`

列出当前机器上可发现的 `codex` 二进制路径。

```bash
codex-bridge detect-codex
codex-bridge detect-codex --json
```

### `bootstrap vscode-proxy`

写入或更新远程 VS Code Server 的代理配置。

```bash
codex-bridge bootstrap vscode-proxy
codex-bridge bootstrap vscode-proxy --proxy http://127.0.0.1:7897
codex-bridge bootstrap vscode-proxy --settings /custom/settings.json
```

### `setup codex`

生成 bridge 配置与稳定 wrapper 路径。

默认会生成：

- bridge 配置：`~/.config/codex-bridge/config.json`
- wrapper：`~/.local/bin/codex-bridge-run`

```bash
codex-bridge setup codex
codex-bridge setup codex --wrapper /usr/local/bin/codex-bridge-run
```

### `setup openclaw`

为 OpenClaw 生成配置和后台运行脚本。

默认会生成：

- OpenClaw 配置：`~/.openclaw/openclaw.json`
- 运行脚本目录：`~/.openclaw-run`

```bash
codex-bridge setup openclaw
codex-bridge setup openclaw --telegram-bot-token <TOKEN>
codex-bridge setup openclaw --bridge-config /tmp/codex-bridge/config.json
codex-bridge setup openclaw --port 18889
codex-bridge setup openclaw --config /tmp/openclaw.json --run-dir /tmp/openclaw-run
```

生成后常用命令通常是：

```bash
~/.openclaw-run/start.sh
~/.openclaw-run/status.sh
~/.openclaw-run/stop.sh
```

### `status`

显示 bridge 配置、已选 `codex`、代理连通性，以及是否已经初始化 OpenClaw。

```bash
codex-bridge status
codex-bridge status --bridge-config /tmp/codex-bridge/config.json
codex-bridge status --json
```

### `run`

作为稳定 wrapper 入口，把参数转发到真实 `codex`。

```bash
codex-bridge run --help
codex-bridge run --bridge-config /tmp/codex-bridge/config.json --help
```

通常不需要手工调用它，而是由 OpenClaw 作为 `codex-cli.command` 来调用。

## 目录说明

```text
codex-bridge/
  bin/
    codex-bridge.js
  src/
    cli.js
    codex.js
    openclaw.js
    runner.js
    utils.js
  examples/
    ssh-config.example
    vscode-settings.json
    openclaw-cli-backend.json
  package.json
  README.md
  LICENSE
```

## 开发状态

当前仓库已经完成基础 MVP，并已在本机做过以下 smoke test：

- `npm test`
- `doctor`
- `detect-codex --json`
- `bootstrap vscode-proxy`
- `setup codex`
- `run --help`
- `setup openclaw`
- 生成的 `start.sh / status.sh / stop.sh` 启停验证

发布前建议至少执行一次：

```bash
npm test
```

## 后续计划

下一阶段优先级较高的工作包括：

- 更完整的错误提示和排障信息
- 可选的 OpenClaw 配置 merge 策略
- 更丰富的 `status` 输出
- 发布前的自动化 smoke test

## 安全与合规说明

本项目面向企业代理、统一出口、堡垒机、审计链路等受控环境设计。

使用者应自行确保其网络接入方式、认证流程、代理配置与服务使用方式符合所在组织的安全规范、合规要求以及相关服务条款。

## License

MIT

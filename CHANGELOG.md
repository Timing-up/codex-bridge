# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog, and this project follows Semantic Versioning.

## [0.1.0] - 2026-03-13

### Added

- Initial `codex-bridge` CLI with `doctor`, `detect-codex`, `bootstrap vscode-proxy`, `setup codex`, `setup openclaw`, `status`, and `run`
- Stable wrapper generation for OpenClaw to call the local Codex CLI
- OpenClaw config and runtime script generation
- Human-readable CLI output and JSON output modes
- Smoke test coverage for release validation
- Example files for SSH config, VS Code proxy settings, and OpenClaw backend config

### Fixed

- Preserve existing VS Code JSONC settings when bootstrapping proxy configuration
- Support custom bridge config chains across wrapper generation, `run`, `status`, and `setup openclaw`
- Scope generated OpenClaw runtime scripts to their own supervisor/gateway instance
- Distinguish executable and non-executable Codex candidates
- Improve generated runtime start polling to avoid false startup failures

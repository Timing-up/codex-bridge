const fs = require("fs/promises");
const nodeFs = require("fs");
const path = require("path");

const HOME = process.env.HOME || "/root";

async function detectCodexCandidates() {
  const roots = [
    path.join(HOME, ".vscode-server", "extensions"),
    path.join(HOME, ".vscode-server-insiders", "extensions")
  ];

  const candidates = [];
  for (const root of roots) {
    const fromRoot = await scanExtensionRoot(root);
    candidates.push(...fromRoot);
  }

  candidates.sort((a, b) => b.path.localeCompare(a.path));
  return dedupeCandidates(candidates);
}

async function pickCodexBinary() {
  const candidates = await detectCodexCandidates();
  const found = candidates.find((item) => item.executable);
  return found ? found.path : null;
}

async function scanExtensionRoot(root) {
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    const results = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith("openai.chatgpt-")) {
        continue;
      }

      const candidate = path.join(root, entry.name, "bin", "linux-x86_64", "codex");
      try {
        await fs.access(candidate, nodeFs.constants.X_OK);
        results.push({
          path: candidate,
          executable: true
        });
      } catch {
        results.push({
          path: candidate,
          executable: false
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

function dedupeCandidates(candidates) {
  const seen = new Set();
  return candidates.filter((item) => {
    if (seen.has(item.path)) {
      return false;
    }
    seen.add(item.path);
    return true;
  });
}

module.exports = {
  detectCodexCandidates,
  pickCodexBinary
};

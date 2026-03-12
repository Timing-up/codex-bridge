const fs = require("fs/promises");
const net = require("net");
const path = require("path");

async function loadJsonFile(filePath, fallback, options = {}) {
  const { allowJsonc = false, ignoreParseErrors = false } = options;
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return parseJsonText(raw, { allowJsonc });
  } catch (error) {
    if (error && error.code === "ENOENT") {
      return fallback;
    }
    if (ignoreParseErrors) {
      return fallback;
    }
    if (error instanceof SyntaxError) {
      throw new Error(`Failed to parse ${filePath}: ${error.message}`);
    }
    throw error;
  }
}

function parseJsonText(raw, options = {}) {
  const { allowJsonc = false } = options;
  if (!allowJsonc) {
    return JSON.parse(raw);
  }
  const stripped = stripJsonComments(raw);
  const normalized = stripTrailingCommas(stripped);
  return JSON.parse(normalized);
}

function stripJsonComments(input) {
  let output = "";
  let inString = false;
  let escape = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    const next = input[index + 1];

    if (inLineComment) {
      if (char === "\n") {
        inLineComment = false;
        output += char;
      }
      continue;
    }

    if (inBlockComment) {
      if (char === "*" && next === "/") {
        inBlockComment = false;
        index += 1;
      }
      continue;
    }

    if (inString) {
      output += char;
      if (escape) {
        escape = false;
      } else if (char === "\\") {
        escape = true;
      } else if (char === "\"") {
        inString = false;
      }
      continue;
    }

    if (char === "\"") {
      inString = true;
      output += char;
      continue;
    }

    if (char === "/" && next === "/") {
      inLineComment = true;
      index += 1;
      continue;
    }

    if (char === "/" && next === "*") {
      inBlockComment = true;
      index += 1;
      continue;
    }

    output += char;
  }

  return output;
}

function stripTrailingCommas(input) {
  let output = "";
  let inString = false;
  let escape = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];

    if (inString) {
      output += char;
      if (escape) {
        escape = false;
      } else if (char === "\\") {
        escape = true;
      } else if (char === "\"") {
        inString = false;
      }
      continue;
    }

    if (char === "\"") {
      inString = true;
      output += char;
      continue;
    }

    if (char === ",") {
      let lookahead = index + 1;
      while (lookahead < input.length && /\s/.test(input[lookahead])) {
        lookahead += 1;
      }
      if (input[lookahead] === "}" || input[lookahead] === "]") {
        continue;
      }
    }

    output += char;
  }

  return output;
}

async function saveJsonFile(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const payload = JSON.stringify(value, null, 2) + "\n";
  await fs.writeFile(filePath, payload, "utf8");
}

async function saveMergedJsoncFile(filePath, updates) {
  const current = await loadJsonFile(filePath, {}, { allowJsonc: true });
  const next = {
    ...current,
    ...updates
  };
  await saveJsonFile(filePath, next);
}

async function writeTextFile(filePath, content, mode = 0o644) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, { mode, encoding: "utf8" });
  await fs.chmod(filePath, mode);
}

function canConnectTcp(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (result) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

module.exports = {
  loadJsonFile,
  saveJsonFile,
  saveMergedJsoncFile,
  writeTextFile,
  canConnectTcp,
  printJson
};

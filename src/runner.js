const { spawn } = require("child_process");

function runCodex(codexPath, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(codexPath, args, {
      env,
      stdio: "inherit"
    });

    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (signal) {
        resolve(1);
        return;
      }
      resolve(code || 0);
    });
  });
}

module.exports = {
  runCodex
};

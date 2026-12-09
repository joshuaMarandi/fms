// PM2 process file for the production server.
//   pm2 start ecosystem.config.cjs && pm2 save
// The port comes from PORT in .env.local and must match the "App Port" of the Node.js site in CloudPanel.
//
// Several copies of the app run side by side (cluster mode), one per CPU core, so many people can use
// it at once: one slow page no longer holds up everyone else. A deploy reloads them one at a time,
// so the site stays up. FMS_INSTANCES in .env.local sets how many (default: the CPU cores, at most 4,
// and no more than the memory allows at about 1.5 GB each).
const fs = require("fs");
const os = require("os");
const path = require("path");

function envValue(name) {
  for (const file of [".env.local", ".env"]) {
    try {
      const text = fs.readFileSync(path.join(__dirname, file), "utf8");
      const m = text.match(new RegExp(`^\\s*${name}\\s*=\\s*"?([^"\\r\\n]*)"?\\s*$`, "m"));
      if (m) return m[1].trim();
    } catch {
      // file missing: try the next one
    }
  }
  return process.env[name];
}

const port = (envValue("PORT") || "3111").replace(/\D/g, "") || "3111";

function instances() {
  const set = Number(envValue("FMS_INSTANCES"));
  if (Number.isInteger(set) && set > 0) return set;
  const cores = os.cpus().length || 1;
  const byMemory = Math.floor(os.totalmem() / (1.5 * 1024 ** 3));
  return Math.max(1, Math.min(cores, 4, byMemory));
}

// The build folder in use (deploy.sh builds into the other one, then switches).
function distDir() {
  try {
    const d = fs.readFileSync(path.join(__dirname, ".deploy-active"), "utf8").trim();
    if (/^\.next(-[ab])?$/.test(d)) return d;
  } catch {
    // first deploy: the default folder
  }
  return ".next";
}

module.exports = {
  apps: [
    {
      name: "fms",
      cwd: __dirname,
      script: "node_modules/next/dist/bin/next",
      args: `start -p ${port} -H 127.0.0.1`,
      instances: instances(),
      exec_mode: "cluster",
      env: { NODE_ENV: "production", PORT: port, NEXT_DIST_DIR: distDir() },
      max_memory_restart: "1G",
      // A reload waits for each new copy to be listening before stopping an old one, and gives the
      // old one time to finish the requests it is serving.
      listen_timeout: 30000,
      kill_timeout: 8000,
      // Stop retrying after repeated crashes so the error stays visible in `pm2 logs fms`.
      max_restarts: 10,
      min_uptime: "20s",
      restart_delay: 3000,
      time: true,
    },
  ],
};

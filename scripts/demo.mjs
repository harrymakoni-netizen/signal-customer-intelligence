// `npm run demo`: one cross-platform command (Windows, macOS, Linux) for the local demo.
// 1. Ensures .env.local (gitignored) holds a random SIGNAL_SESSION_SECRET (48 bytes).
// 2. Seeds the fictional wallet on the first offline start.
// 3. Builds the Node server and starts it with SQLite storage at data/signal.db.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const ENV_FILE = ".env.local";
const env = {};
if (existsSync(ENV_FILE))
  for (const line of readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) env[m[1]] = m[2];
  }
if (!env.SIGNAL_SESSION_SECRET || Buffer.byteLength(env.SIGNAL_SESSION_SECRET) < 32) {
  env.SIGNAL_SESSION_SECRET = randomBytes(48).toString("base64url");
  writeFileSync(
    ENV_FILE,
    Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n") + "\n",
    { mode: 0o600 },
  );
  console.log(`Wrote a new session secret to ${ENV_FILE} (gitignored).`);
}

const offline = (process.env.DEMO_MODE ?? env.DEMO_MODE) === "1";
const run = (args, extra = {}) => {
  const r = spawnSync(process.execPath, args, {
    stdio: "inherit",
    env: { ...process.env, ...env, ...extra },
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

if (offline && (!existsSync("data/demo/.winback-seeded") || !existsSync("data/demo/signal.db"))) {
  run(["scripts/demo-reset.mjs", "--seed-only"]);
}
if (!offline) run(["--experimental-strip-types", "--no-warnings", "scripts/users.ts", "demo"]);
const vite = "node_modules/vite/bin/vite.js";
run([vite, "build"], { NITRO_PRESET: "node-server" });
console.log(`\nSIGNAL demo: http://localhost:${process.env.PORT ?? "3000"}  (Ctrl+C to stop)\n`);
run([".output/server/index.mjs"], {
  NODE_ENV: "production",
  ...(offline ? {
    DEMO_MODE: "1",
    DATABASE_URL: "",
    SIGNAL_USERS: "",
    SIGNAL_DEMO_OPEN: "true",
    SIGNAL_BOOTSTRAP_ADMIN: "",
    SIGNAL_DATA_DIR: "data/demo",
  } : {}),
  SIGNAL_DECISION_STORE: offline ? "sqlite" : process.env.SIGNAL_DECISION_STORE ?? "sqlite",
  WHATSAPP_MODE: process.env.WHATSAPP_MODE ?? env.WHATSAPP_MODE ?? "simulator",
  SIGNAL_DEMO_SWITCH: process.env.SIGNAL_DEMO_SWITCH ?? env.SIGNAL_DEMO_SWITCH ?? "true",
  PORT: process.env.PORT ?? "3000",
});

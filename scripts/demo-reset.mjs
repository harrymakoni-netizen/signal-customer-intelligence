// Reset only the dedicated local synthetic demo database and regenerate its contact seed.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";

const root = resolve("data/demo");
mkdirSync(root, { recursive: true });
const raw = resolve(root, "raw");
const marker = resolve(root, ".winback-seeded");
const seedOnly = process.argv.includes("--seed-only");
rmSync(marker, { force: true });
const env = {
  ...process.env,
  DATABASE_URL: "",
  SIGNAL_USERS: "",
  DEMO_MODE: "1",
  SIGNAL_DATA_DIR: root,
  SIGNAL_DECISION_STORE: "sqlite",
  SIGNAL_DATA: raw,
  SIGNAL_DEMO_DATASET: "synthetic_wallet",
  SIGNAL_OUTPUTS_DIR: "outputs/engine",
};
execFileSync(".venv/bin/python", ["scripts/gen_synthetic_wallet.py", "--out", resolve(raw, "synthetic_wallet")], {
  env, stdio: "inherit",
});
if (!seedOnly) {
  for (const suffix of ["", "-shm", "-wal", "-journal"]) {
    rmSync(resolve(root, `signal.db${suffix}`), { force: true });
  }
}
execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "scripts/seed-winback.ts"], {
  env, stdio: "inherit",
});
writeFileSync(marker, "Synthetic win-back contacts seeded.\n", { mode: 0o600 });
if (!seedOnly) console.log("The local synthetic demo is ready. Start it with DEMO_MODE=1 npm run demo.");

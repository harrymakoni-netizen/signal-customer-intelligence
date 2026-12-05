// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import * as routes from "@/server/routes";
import { setSignalStoreForTests, SqliteSignalStore } from "@/server/security/store";
import { Client } from "./helpers/auth";

it("preserves the seeded wallet's default portfolio figures and ranked ten", async () => {
  const root = mkdtempSync(join(tmpdir(), "signal-capability-parity-"));
  const raw = join(root, "raw");
  const scope = { dataset: "synthetic_wallet", asOf: "2026-08-31" };
  try {
    execFileSync(".venv/bin/python", ["scripts/gen_synthetic_wallet.py", "--out", join(raw, scope.dataset)]);
    execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "scripts/seed-winback.ts"], {
      env: {
        ...process.env, DATABASE_URL: "", SIGNAL_DATA_DIR: root, SIGNAL_DATA: raw,
        SIGNAL_DEMO_DATASET: scope.dataset, SIGNAL_OUTPUTS_DIR: "outputs/engine",
      },
    });
    const store = await SqliteSignalStore.open(join(root, "signal.db"));
    setSignalStoreForTests(store);
    vi.stubEnv("SIGNAL_DEMO_OPEN", "true");
    try {
      const rm = new Client();
      const entry = await routes.demoEnter(rm.req("/demo", { method: "POST" }));
      expect(entry.status).toBe(200);
      rm.absorb(entry);
      const datasets = await (await routes.datasets(rm.req("/datasets"))).json();
      expect(datasets.default_dataset).toBe(scope.dataset);
      const retention = await (await routes.retention(rm.req("/retention"), scope)).json();
      expect(retention).toMatchObject({ quiet_this_month: 24, monthly_revenue_at_risk_usd: 36.18 });
      expect(retention.rows.map((row: { pid: string }) => row.pid)).toEqual([
        "C-01786", "C-00623", "C-01580", "C-00818", "C-00383",
        "C-01638", "C-01679", "C-00935", "C-00942", "C-01567",
      ]);
      const results = await routes.followUpsView(rm.req("/followups?view=winback"), scope);
      expect(results.status).toBe(200);
      expect(await results.json()).toMatchObject({
        contacted: { value: 12 }, returned: { value: 7 }, yearly_fee_usd: { value: 63 }, simulated: true,
      });
    } finally {
      setSignalStoreForTests();
      await store.close();
      vi.unstubAllEnvs();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 120_000);

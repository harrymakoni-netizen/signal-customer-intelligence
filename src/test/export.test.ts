// @vitest-environment node
// Worklist CSV export: same filters as the worklist page, every matching row, pseudonyms only, audited,
// role-checked, and safe against spreadsheet formula injection.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getWorklist } from "@/server/engine-data";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests, type SignalStore } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DS = { dataset: "bancabc_2026", asOf: "2026-08-01" };
const url = (q: string) => `/api/v1/${DS.dataset}/${DS.asOf}/worklist.csv?${q}`;
let store: SignalStore;
beforeAll(async () => {
  await getWorklist(DS.dataset, DS.asOf);
  testUsers();
}, 120_000);
beforeEach(async () => {
  store = await freshStore();
});
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

describe("worklist CSV export", () => {
  it("returns every row matching the filters, with the worklist page's total", async () => {
    const c = await signedIn("rm");
    const page = await (
      await routes.worklist(c.req(`/w?action=Help&branch=Mutare&size=10`), DS)
    ).json();
    const res = await routes.worklistCsv(c.req(url("action=Help&branch=Mutare")), DS);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
    expect(res.headers.get("content-disposition")).toMatch(
      /attachment; filename="signal-worklist-bancabc_2026-2026-08-01.csv"/,
    );
    const lines = (await res.text()).trim().split("\n");
    expect(lines[0]).toBe(
      "rank_usd,pid,action,reason,rule_id,risk_band,recency,med_gap,overdue_ratio,evidence,segment,branch,tier_segment,suggested_product",
    );
    expect(lines.length - 1).toBe(page.total);
    for (const l of lines.slice(1)) {
      expect(l).toMatch(/^\d+,C-\d{5},Help,/);
      expect(l).toContain(",Mutare,");
    }
  });

  it("is audited, and closed to admins and anonymous users", async () => {
    const v = await signedIn("viewer");
    expect((await routes.worklistCsv(v.req(url("action=Sell")), DS)).status).toBe(200);
    const ev = (await store.listAudit({ event: "worklist_export" }))[0]!;
    expect(ev.username).toBe("viewer");
    expect(JSON.parse(ev.details).filters).toMatchObject({ action: "Sell" });
    expect((await routes.worklistCsv((await signedIn("admin")).req(url("")), DS)).status).toBe(403);
    expect((await routes.worklistCsv(new Request(`http://local${url("")}`), DS)).status).toBe(401);
  });

  it("rejects invalid filters like the worklist page does", async () => {
    const c = await signedIn("rm");
    expect((await routes.worklistCsv(c.req(url("action=Delete")), DS)).status).toBe(400);
  });
});

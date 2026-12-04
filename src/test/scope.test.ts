// @vitest-environment node
// Run 2 scope rules: Relationship Manager = own portfolio (else branch), Branch Manager = branch, Marketing Head and
// IT Administrator never see customer-level data; search by name, account or branch within scope.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { allowedFor } from "@/server/scope";
import { getDirectory } from "@/server/engine-data";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };
const SAMPLE = { dataset: "demo_bank", asOf: "2026-07-31" };
beforeAll(() => {
  testUsers();
});
beforeEach(async () => {
  await freshStore();
});
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

async function setScope(user: string, scope: { branch: string | null; officer: string | null }) {
  const it_ = await signedIn("admin");
  const me = await (await routes.me((await signedIn(user)).req("/me"))).json();
  const r = await routes.putUserScope(it_.req("/s", { method: "PUT", body: scope }), me.user.id);
  expect(r.status).toBe(200);
}

describe("portfolio and branch scope", () => {
  it("a Relationship Manager sees only their portfolio; another customer is refused by URL", async () => {
    const dir = await getDirectory("demo_bank");
    const [officer] = [
      ...new Set([...dir.byPid.values()].map((p) => p.relationship_officer!)),
    ].sort();
    await setScope("rm", { branch: null, officer: officer! });
    const c = await signedIn("rm");
    const me = await (await routes.me(c.req("/me"))).json();
    expect(me.scope_label).toBe(`Portfolio of ${officer}`);
    const w = await (await routes.worklist(c.req("/w?size=200&enrich=1"), DEMO)).json();
    expect(w.total).toBeGreaterThan(0);
    expect(
      w.rows.every(
        (r: { person: { relationship_officer: string } }) =>
          r.person.relationship_officer === officer,
      ),
    ).toBe(true);
    const a = await (await routes.alerts(c.req("/a?size=200"), DEMO)).json();
    expect(
      a.rows.every(
        (r: { person: { relationship_officer: string } }) =>
          r.person.relationship_officer === officer,
      ),
    ).toBe(true);
    const outside = [...dir.byPid.entries()].find(
      ([, p]) => p.relationship_officer !== officer,
    )![0];
    const res = await routes.customer(c.req(`/c/${outside}`), { ...DEMO, pid: outside });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("This customer is outside your portfolio.");
  });

  it("without an officer column (synthetic demo bank) the Relationship Manager falls back to their branch", async () => {
    const predicate = allowedFor("rm", { branch: "Mutare", officer: "Nobody" })!;
    const person = [...(await getDirectory("demo_bank")).byPid.values()].find((p) => p.branch === "Mutare")!;
    expect(predicate(person)).toBe(false);
    expect(predicate({ ...person, relationship_officer: null })).toBe(true);
    expect(predicate({ ...person, branch: "Gweru", relationship_officer: null })).toBe(false);
    await setScope("rm", { branch: "Mutare", officer: null });
    const c = await signedIn("rm");
    const w = await (await routes.worklist(c.req("/w?size=200&enrich=1"), SAMPLE)).json();
    expect(w.total).toBeGreaterThan(0);
    expect(w.rows.every((r: { branch: string }) => r.branch === "Mutare")).toBe(true);
  });

  it("alert counts cover only the person's own customers, not the whole bank", async () => {
    const all = await (
      await routes.alerts((await signedIn("supervisor")).req("/a?size=1"), SAMPLE)
    ).json();
    await setScope("supervisor", { branch: "Gweru", officer: null });
    const c = await signedIn("supervisor");
    const a = await (await routes.alerts(c.req("/a?size=200"), SAMPLE)).json();
    const sum = (x: { stages: Record<string, { value: number }> }) =>
      Object.values(x.stages).reduce((t, v) => t + (v.value ?? 0), 0);
    expect(sum(a)).toBe(a.total);
    expect(sum(a)).toBeLessThan(sum(all));
  });

  it("a Branch Manager sees their branch only", async () => {
    await setScope("supervisor", { branch: "Gweru", officer: null });
    const c = await signedIn("supervisor");
    const w = await (await routes.worklist(c.req("/w?size=200"), SAMPLE)).json();
    expect(w.rows.length).toBeGreaterThan(0);
    expect(w.rows.every((r: { branch: string }) => r.branch === "Gweru")).toBe(true);
  });

  it("Marketing Head and IT Administrator cannot open a profile or a customer list, even by URL", async () => {
    for (const u of ["viewer", "admin"]) {
      const c = await signedIn(u);
      expect((await routes.customer(c.req("/c"), { ...SAMPLE, pid: "C-00584" })).status).toBe(403);
      expect((await routes.worklist(c.req("/w"), SAMPLE)).status).toBe(403);
      expect((await routes.alerts(c.req("/a"), SAMPLE)).status).toBe(403);
    }
  });

  it("only the IT administrator can set someone's scope", async () => {
    const sup = await signedIn("supervisor");
    expect(
      (
        await routes.putUserScope(
          sup.req("/s", { method: "PUT", body: { branch: "Gweru", officer: null } }),
          "x",
        )
      ).status,
    ).toBe(403);
  });
});

describe("search within scope", () => {
  it("finds a demo-bank customer by synthetic name, and a synthetic demo bank customer by pseudonym or branch", async () => {
    const dir = await getDirectory("demo_bank");
    const [pid, person] = [...dir.byPid.entries()][5]!;
    const c = await signedIn("supervisor");
    const surname = person.display_name!.split(" ")[1]!;
    const w = await (
      await routes.worklist(c.req(`/w?size=200&enrich=1&q=${encodeURIComponent(surname)}`), DEMO)
    ).json();
    expect(
      w.rows.every((r: { person: { display_name: string } }) =>
        r.person.display_name.includes(surname),
      ),
    ).toBe(true);
    void pid;
    const b = await (await routes.worklist(c.req("/w?q=C-00584"), SAMPLE)).json();
    expect(b.rows.map((r: { pid: string }) => r.pid)).toContain("C-00584");
    const br = await (await routes.worklist(c.req("/w?size=200&q=Gweru"), SAMPLE)).json();
    expect(br.total).toBeGreaterThan(0);
    expect(br.rows.every((r: { branch: string }) => r.branch === "Gweru")).toBe(true);
  });
});

describe("search words and filters (Part A)", () => {
  it("matches segment, product, status and stage, and filters on them", async () => {
    const c = await signedIn("supervisor");
    const all = await (await routes.worklist(c.req("/w?size=200&enrich=1"), SAMPLE)).json();
    expect(all.total).toBeGreaterThan(0);
    const seg = all.rows.find((r: { segment: string | null }) => r.segment)!.segment as string;
    const bySeg = await (
      await routes.worklist(c.req(`/w?size=200&q=${encodeURIComponent(seg)}`), SAMPLE)
    ).json();
    expect(bySeg.total).toBeGreaterThan(0);
    const status = await (await routes.worklist(c.req("/w?size=5&q=check%20in"), SAMPLE)).json();
    expect(status.rows.every((r: { action: string }) => r.action === "Help")).toBe(true);
    const stage = await (
      await routes.worklist(c.req("/w?size=200&enrich=1&stage=At%20risk"), SAMPLE)
    ).json();
    expect(
      stage.rows.every((r: { alert: { stage: string } | null }) => r.alert?.stage === "At risk"),
    ).toBe(true);
    const opts = await (
      await routes.report(c.req("/r?options=1"), { ...SAMPLE, kind: "dormancy" })
    ).json();
    const product = (opts.products as string[])[0];
    expect(product).toBeTruthy();
    const byProd = await (
      await routes.worklist(c.req(`/w?size=5&product=${encodeURIComponent(product!)}`), SAMPLE)
    ).json();
    expect(byProd.total).toBeGreaterThan(0);
  });
});

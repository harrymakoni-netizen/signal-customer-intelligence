// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterAll, beforeEach, expect, it } from "vitest";
import * as routes from "@/server/routes";
import { getDirectory } from "@/server/engine-data";
import { generatePassword, hashPassword } from "@/server/security/crypto";
import { signalStore } from "@/server/security/store";
import { Client, closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const scope = { dataset: "synthetic_wallet", asOf: "2026-08-31" };

beforeEach(async () => {
  testUsers();
  await freshStore();
});
afterAll(closeTestStores);

it("allows only customer-facing roles to see synthetic merchant purchase gaps", async () => {
  for (const role of ["viewer", "admin"])
    expect((await routes.merchantCustomers((await signedIn(role)).req("/m"), scope)).status).toBe(403);
  const staff = await signedIn("rm");
  const all = await (await routes.merchantCustomers(staff.req("/m"), scope)).json();
  expect(all.synthetic).toBe(true);
  const engine = JSON.parse(readFileSync("outputs/engine/synthetic_wallet/2026-08-31/merchants.json", "utf8"));
  expect(all.merchants.map((m: { customers: { pid: string }[] }) => m.customers.map((c) => c.pid)))
    .toEqual(engine.merchants.map((m: { rows: { pid: string }[] }) => m.rows.map((c) => c.pid)));
  const admin = await signedIn("admin");
  const me = await (await routes.me(staff.req("/me"))).json();
  expect((await routes.putUserScope(admin.req("/scope", {
    method: "PUT", body: { branch: "Chivi Rural", officer: null },
  }), me.user.id)).status).toBe(200);
  const local = await (await routes.merchantCustomers(staff.req("/m"), scope)).json();
  const ids = local.merchants.flatMap((m: { customers: { pid: string }[] }) => m.customers.map((c) => c.pid)) as string[];
  const people = await getDirectory(scope.dataset);
  expect(ids.length).toBeGreaterThan(0);
  expect(ids.every((pid) => people.byPid.get(pid)?.branch === "Chivi Rural")).toBe(true);
});

it("gives retention officers the engine's scoped top ten and monthly figures", async () => {
  for (const role of ["viewer", "admin"]) {
    const c = await signedIn(role);
    expect((await routes.retention(c.req("/retention"), scope)).status).toBe(403);
  }

  const password = generatePassword();
  const headOffice = new Client("executive");
  await (await signalStore()).createUser({
    username: "executive", display_name: "Test Head Office", role: "executive",
    ...hashPassword(password),
  });
  expect((await headOffice.login(password)).status).toBe(200);
  expect((await routes.retention(headOffice.req("/retention"), scope)).status).toBe(403);

  const rm = await signedIn("rm");
  const admin = await signedIn("admin");
  const me = await (await routes.me(rm.req("/me"))).json();
  expect((await routes.putUserScope(admin.req("/scope", {
    method: "PUT", body: { branch: "Chivi Rural", officer: null },
  }), me.user.id)).status).toBe(200);

  const directory = await getDirectory(scope.dataset);
  const engine = JSON.parse(readFileSync("outputs/engine/synthetic_wallet/2026-08-31/alerts.json", "utf8")) as {
    quiet_this_month_pids: string[];
    list: { pids: string[]; monthly_revenue_at_risk_usd: (number | null)[] };
  };
  const scoped = engine.list.pids.flatMap((pid, i) =>
    directory.byPid.get(pid)?.branch === "Chivi Rural" ? [i] : [],
  );
  expect(scoped.length).toBeGreaterThan(10);

  const res = await routes.retention(rm.req("/retention"), scope);
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data.meta.engineering_test_only).toBe(true);
  expect(data.rows.map((r: { pid: string }) => r.pid)).toEqual(scoped.slice(0, 10).map((i) => engine.list.pids[i]));
  expect(data.quiet_this_month).toBe(
    engine.quiet_this_month_pids.filter((pid) => directory.byPid.get(pid)?.branch === "Chivi Rural").length,
  );
  expect(data.monthly_revenue_at_risk_usd).toBeCloseTo(
    scoped.reduce((sum, i) => sum + (engine.list.monthly_revenue_at_risk_usd[i] ?? 0), 0), 2,
  );
});

it("audits a successful scoped profile view and records no denied view", async () => {
  const rm = await signedIn("rm");
  const admin = await signedIn("admin");
  const me = await (await routes.me(rm.req("/me"))).json();
  expect((await routes.putUserScope(admin.req("/scope", {
    method: "PUT", body: { branch: "Chivi Rural", officer: null },
  }), me.user.id)).status).toBe(200);
  const directory = await getDirectory(scope.dataset);
  const inside = [...directory.byPid].find(([, person]) => person.branch === "Chivi Rural")![0];
  const outside = [...directory.byPid].find(([, person]) => person.branch !== "Chivi Rural")![0];
  expect((await routes.customer(rm.req("/profile"), { ...scope, pid: inside })).status).toBe(200);
  expect((await routes.customer(rm.req("/profile"), { ...scope, pid: outside })).status).toBe(403);
  expect((await routes.customer(admin.req("/profile"), { ...scope, pid: inside })).status).toBe(403);
  const events = await (await signalStore()).listAudit({ event: "customer_profile_viewed" });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ username: "rm", pid: inside, role: "rm" });
  expect(JSON.parse(events[0]!.details)).toEqual({ dataset: scope.dataset, as_of: scope.asOf });
});

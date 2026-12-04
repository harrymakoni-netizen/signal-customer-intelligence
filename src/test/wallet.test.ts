// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterAll, beforeEach, expect, it } from "vitest";
import * as routes from "@/server/routes";
import { getDirectory } from "@/server/engine-data";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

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

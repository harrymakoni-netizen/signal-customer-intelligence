// @vitest-environment node
// WhatsApp is for staff only. SIGNAL no longer messages customers: the customer routes answer 410 Gone, and a
// message from a customer's phone is ignored. Message formats are still unit-tested.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getDirectory } from "@/server/engine-data";
import { createHmac } from "node:crypto";
import { metaPayload, setWhatsAppForTests, verifySignature } from "@/server/whatsapp";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests, type SignalStore } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };
const BANC = { dataset: "bancabc_2026", asOf: "2026-08-01" };
// test numbers assembled at run time so no phone-like literal sits in the repository
let store: SignalStore;
let now = Date.parse("2026-11-27T09:00:00Z");
let pid = "";

beforeAll(async () => {
  testUsers();
  const dir = await getDirectory("demo_bank");
  const officer = [
    ...new Set([...dir.byPid.values()].map((p) => p.relationship_officer!)),
  ].sort()[0]!;
  pid = [...dir.byPid.entries()].find(([, p]) => p.relationship_officer === officer)![0];
});
beforeEach(async () => {
  store = await freshStore();
  now = Date.parse("2026-11-27T09:00:00Z");
  setWhatsAppForTests({ now: () => now });
  for (const k of [
    "WHATSAPP_MODE",
    "KAPSO_API_KEY",
    "KAPSO_PHONE_NUMBER_ID",
    "KAPSO_WEBHOOK_SECRET",
    "WHATSAPP_ALLOWLIST",
  ])
    delete process.env[k];
});
afterEach(() => setWhatsAppForTests());
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

const u = (ds: typeof DEMO, id: string, rest = "") =>
  `/api/v1/${ds.dataset}/${ds.asOf}/whatsapp/${id}${rest}`;
async function rmClient() {
  const officer = (await getDirectory("demo_bank")).byPid.get(pid)!.relationship_officer!;
  const admin = await signedIn("admin");
  const me = await (await routes.me((await signedIn("rm")).req("/me"))).json();
  await routes.putUserScope(
    admin.req("/s", { method: "PUT", body: { branch: null, officer } }),
    me.user.id,
  );
  return signedIn("rm");
}
const thread = async (c: Awaited<ReturnType<typeof signedIn>>, ds = DEMO, id = pid) =>
  routes.whatsappThread(c.req(u(ds, id)), { ...ds, pid: id });
const sendTo = async (
  c: Awaited<ReturnType<typeof signedIn>>,
  body: unknown,
  ds = DEMO,
  id = pid,
) => routes.whatsappSend(c.req(u(ds, id, "/send"), { method: "POST", body }), { ...ds, pid: id });

describe("customer messaging is removed", () => {
  it("thread, send, simulate and contact notes answer 410 for every role", async () => {
    const c = await rmClient();
    const r = await thread(c);
    expect(r.status).toBe(410);
    expect(await r.json()).toMatchObject({ error: expect.stringMatching(/staff only/) });
    expect((await sendTo(c, { kind: "text", text: "hi" })).status).toBe(410);
    expect(
      (
        await routes.whatsappSimulate(
          c.req(u(DEMO, pid, "/simulate"), { method: "POST", body: {} }),
          {
            ...DEMO,
            pid,
          },
        )
      ).status,
    ).toBe(410);
    expect(
      (
        await routes.contactNote(
          c.req(u(DEMO, pid, "/note"), { method: "POST", body: { text: "x" } }),
          {
            ...DEMO,
            pid,
          },
        )
      ).status,
    ).toBe(410);
    const sup = await signedIn("supervisor");
    expect((await thread(sup)).status).toBe(410);
  });

  it("nothing is sent to Kapso, even when live mode is on", async () => {
    process.env["WHATSAPP_MODE"] = "live";
    process.env["KAPSO_API_KEY"] = "test-key";
    process.env["KAPSO_PHONE_NUMBER_ID"] = "123";
    const calls: string[] = [];
    setWhatsAppForTests({
      now: () => now,
      fetch: (async (url: string) => {
        calls.push(String(url));
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch,
    } as never);
    const c = await rmClient();
    await sendTo(c, { kind: "text", text: "hi" });
    expect(calls).toEqual([]);
  });
});

describe("message formats", () => {
  it("builds Meta Cloud API text, button and template messages", () => {
    expect(metaPayload("1", { kind: "text", text: "hi" })).toMatchObject({
      type: "text",
      text: { body: "hi" },
    });
    const b = metaPayload("1", { kind: "interactive", text: "hi" }) as {
      interactive: { action: { buttons: unknown[] } };
    };
    expect(b.interactive.action.buttons).toHaveLength(3);
    const t = metaPayload("1", {
      kind: "template",
      text: "",
      template: "signal_checkin",
      params: ["A", "B"],
    }) as {
      template: { components: { parameters: unknown[] }[] };
    };
    expect(t.template.components[0]!.parameters).toEqual([
      { type: "text", text: "A" },
      { type: "text", text: "B" },
    ]);
    const sig = createHmac("sha256", "s").update("{}").digest("hex");
    expect(verifySignature("{}", sig, "s")).toBe(true);
    expect(verifySignature("{}", `sha256=${sig}`, "s")).toBe(true);
    expect(verifySignature("{} ", sig, "s")).toBe(false);
    expect(verifySignature("{}", null, "s")).toBe(false);
  });
});

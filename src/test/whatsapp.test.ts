// @vitest-environment node
// Run 4: WhatsApp (Kapso). Simulator flow, the 24-hour window, templates, ticks, contact notes, the portfolio
// limit, live sending through a MOCKED fetch (no key, no network), the synthetic-only and allow-list
// safeguards, and the signed webhook.
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getDirectory } from "@/server/engine-data";
import { metaPayload, setWhatsAppForTests, verifySignature, KAPSO_BASE } from "@/server/whatsapp";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests, type SignalStore } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DEMO = { dataset: "demo_bank", asOf: "2026-07-31" };
const BANC = { dataset: "bancabc_2026", asOf: "2026-08-01" };
// test numbers assembled at run time so no phone-like literal sits in the repository
const TEST_NUMBER = ["263", "71", "0000001"].join("");
const OTHER_NUMBER = ["263", "71", "0000002"].join("");
const SECRET = "test-webhook-secret-" + "x".repeat(16);
let store: SignalStore;
let now = Date.parse("2026-11-27T09:00:00Z");
let pid = "";
let outside = "";

beforeAll(async () => {
  testUsers();
  const dir = await getDirectory("demo_bank");
  const officer = [
    ...new Set([...dir.byPid.values()].map((p) => p.relationship_officer!)),
  ].sort()[0]!;
  pid = [...dir.byPid.entries()].find(([, p]) => p.relationship_officer === officer)![0];
  outside = [...dir.byPid.entries()].find(([, p]) => p.relationship_officer !== officer)![0];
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

describe("simulator (default)", () => {
  it("template first, then the customer's reply opens the 24-hour window for free text", async () => {
    const c = await rmClient();
    let t = await (await thread(c)).json();
    expect(t.mode).toBe("simulator");
    expect(t.window.open).toBe(false);
    expect((await sendTo(c, { text: "Hello" })).status).toBe(409);

    const first = (await getDirectory("demo_bank")).byPid.get(pid)!.display_name!.split(" ")[0]!;
    const s1 = await (await sendTo(c, { template: "signal_checkin" })).json();
    expect(s1.message.kind).toBe("template");
    expect(s1.message.text).toContain(first);
    expect(s1.message.status).toBe("sent");

    now += 3000;
    t = await (await thread(c)).json();
    expect(t.messages[0].status).toBe("delivered");
    now += 5000;
    t = await (await thread(c)).json();
    expect(t.messages[0].status).toBe("read");

    const r = await routes.whatsappSimulate(
      c.req(u(DEMO, pid, "/simulate"), { method: "POST", body: { text: "Please call me" } }),
      { ...DEMO, pid },
    );
    expect((await r.json()).message.kind).toBe("reply");
    const s2 = await (
      await sendTo(c, { text: "Thank you. I will call you today to help.", with_buttons: true })
    ).json();
    expect(s2.message.kind).toBe("interactive");
    expect(s2.message.buttons).toHaveLength(3);

    now += 25 * 3600_000; // window closes 24 hours after the customer's last message
    expect((await (await thread(c)).json()).window.open).toBe(false);
    expect((await sendTo(c, { text: "Still there?" })).status).toBe(409);

    const ev = await store.listAudit({ event: "whatsapp_sent" });
    expect(ev.length).toBe(2);
    expect(JSON.stringify(ev)).not.toContain("Thank you. I will call");
  });

  it("Done records a contact note and sends nothing", async () => {
    const c = await rmClient();
    const r = await routes.contactNote(
      c.req(u(DEMO, pid, "/note"), {
        method: "POST",
        body: { text: "Customer will visit the branch on Friday", source: "whatsapp" },
      }),
      { ...DEMO, pid },
    );
    expect(r.status).toBe(201);
    const t = await (await thread(c)).json();
    expect(t.messages).toHaveLength(0);
    expect(t.notes[0].text).toBe("Customer will visit the branch on Friday");
    expect((await store.listAudit({ event: "contact_note" })).length).toBe(1);
  });

  it("respects the portfolio and the roles; off mode answers 503", async () => {
    const c = await rmClient();
    expect((await thread(c, DEMO, outside)).status).toBe(403);
    expect((await sendTo(c, { template: "signal_checkin" }, DEMO, outside)).status).toBe(403);
    for (const role of ["viewer", "admin"])
      expect((await thread(await signedIn(role))).status).toBe(403);
    process.env["WHATSAPP_MODE"] = "off";
    expect((await thread(c)).status).toBe(503);
  });

  it("rejects malformed sends", async () => {
    const c = await rmClient();
    expect((await sendTo(c, {})).status).toBe(400);
    expect((await sendTo(c, { text: "a", template: "signal_checkin" })).status).toBe(400);
    expect((await sendTo(c, { template: "nope_template" })).status).toBe(400);
  });
});

describe("live through Kapso (mocked)", () => {
  function live(reply: { ok?: boolean; id?: string } = {}) {
    process.env["WHATSAPP_MODE"] = "live";
    process.env["KAPSO_API_KEY"] = "dummy-key-for-tests";
    process.env["KAPSO_PHONE_NUMBER_ID"] = "123456";
    process.env["KAPSO_WEBHOOK_SECRET"] = SECRET;
    const calls: { url: string; init: RequestInit }[] = [];
    setWhatsAppForTests({
      now: () => now,
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(
          JSON.stringify(
            reply.ok === false ? { error: "x" } : { messages: [{ id: reply.id ?? "wamid.TEST1" }] },
          ),
          {
            status: reply.ok === false ? 400 : 200,
          },
        );
      }) as unknown as typeof fetch,
    });
    return calls;
  }
  const signed = (body: unknown, event: string, secret = SECRET) => {
    const raw = JSON.stringify(body);
    return new Request("https://x/api/v1/whatsapp/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-webhook-event": event,
        "x-webhook-signature": createHmac("sha256", secret).update(raw).digest("hex"),
      },
      body: raw,
    });
  };

  it("sends through the Kapso proxy with X-API-Key, never for BancABC data, only to allow-listed numbers", async () => {
    const calls = live();
    const c = await rmClient();
    expect((await sendTo(c, { template: "signal_checkin" })).status).toBe(400); // no number yet
    process.env["WHATSAPP_ALLOWLIST"] = TEST_NUMBER;
    expect((await sendTo(c, { template: "signal_checkin", to: OTHER_NUMBER })).status).toBe(403);
    const ok = await sendTo(c, { template: "signal_checkin", to: `+${TEST_NUMBER}` });
    expect(ok.status).toBe(200);
    expect((await ok.json()).message.id).toBe("wamid.TEST1");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${KAPSO_BASE}/123456/messages`);
    expect((calls[0]!.init.headers as Record<string, string>)["X-API-Key"]).toBe(
      "dummy-key-for-tests",
    );
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body).toMatchObject({
      messaging_product: "whatsapp",
      to: TEST_NUMBER,
      type: "template",
    });
    expect(body.template.name).toBe("signal_checkin");
    const t = await (await thread(c)).json();
    expect(JSON.stringify(t)).not.toContain(TEST_NUMBER); // the number is not echoed to the browser

    const sup = await signedIn("supervisor");
    const bpid = (await getDirectory("bancabc_2026")).byPid.keys().next().value as string;
    const r = await sendTo(sup, { template: "signal_checkin", to: TEST_NUMBER }, BANC, bpid);
    expect(r.status).toBe(403);
    expect((await r.json()).error).toContain("synthetic demo bank");
  });

  it("a refused send is reported and nothing is stored", async () => {
    live({ ok: false });
    const c = await rmClient();
    const r = await sendTo(c, { template: "signal_checkin", to: TEST_NUMBER });
    expect(r.status).toBe(502);
    expect((await (await thread(c)).json()).messages).toHaveLength(0);
  });

  it("the webhook needs a valid signature, adds replies and status updates, ignores duplicates", async () => {
    live({ id: "wamid.OUT1" });
    const c = await rmClient();
    await sendTo(c, { template: "signal_checkin", to: TEST_NUMBER });
    const msg = {
      message: {
        id: "wamid.IN1",
        from: TEST_NUMBER,
        type: "text",
        text: { body: "Yes please call me" },
      },
    };
    expect(
      (await routes.whatsappWebhook(signed(msg, "whatsapp.message.received", "wrong-secret")))
        .status,
    ).toBe(401);
    expect((await routes.whatsappWebhook(signed(msg, "whatsapp.message.received"))).status).toBe(
      200,
    );
    expect(
      (await (await routes.whatsappWebhook(signed(msg, "whatsapp.message.received"))).json())
        .duplicate,
    ).toBe(true);
    expect(
      (
        await routes.whatsappWebhook(
          signed({ message: { id: "wamid.OUT1" } }, "whatsapp.message.read"),
        )
      ).status,
    ).toBe(200);
    const t = await (await thread(c)).json();
    expect(t.messages.map((m: { dir: string }) => m.dir)).toEqual(["out", "in"]);
    expect(t.messages[0].status).toBe("read");
    expect(t.window.open).toBe(true);
    // a number that is not a customer thread is a member of staff talking to the staff bot (tested in wa-bot.test.ts);
    // with the bot off it is ignored and only logged
    process.env["WHATSAPP_BOT"] = "off";
    const unknown = { message: { id: "wamid.IN2", from: OTHER_NUMBER, text: { body: "hi" } } };
    expect(
      (await routes.whatsappWebhook(signed(unknown, "whatsapp.message.received"))).status,
    ).toBe(202);
    delete process.env["WHATSAPP_BOT"];
  });

  it("the webhook is closed outside live mode", async () => {
    expect((await routes.whatsappWebhook(signed({}, "whatsapp.message.received"))).status).toBe(
      404,
    );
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

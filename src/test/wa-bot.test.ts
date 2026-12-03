// @vitest-environment node
// WhatsApp staff bot: role choice, management access codes, answers from reports (totals only), lockout, single use,
// expiry, cancel, portfolio scope, the in-app practice box, and the live webhook path with a MOCKED Kapso.
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { setWhatsAppForTests } from "@/server/whatsapp";
import { handle } from "@/server/wa-bot";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests, type SignalStore } from "@/server/security/store";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const SECRET = "test-webhook-secret-" + "y".repeat(16);
const PHONE = ["263", "71", "0000009"].join("");
let store: SignalStore;
const START = Date.now(); // codes are issued on the real clock, so the test clock starts there
let now = START;

beforeAll(() => {
  testUsers();
});
beforeEach(async () => {
  store = await freshStore();
  now = START;
  setWhatsAppForTests({ now: () => now });
  for (const k of [
    "WHATSAPP_MODE",
    "WHATSAPP_BOT",
    "KAPSO_API_KEY",
    "KAPSO_PHONE_NUMBER_ID",
    "KAPSO_WEBHOOK_SECRET",
    "WHATSAPP_ALLOWLIST",
    "SIGNAL_DEMO_OPEN",
  ])
    delete process.env[k];
});
afterEach(() => setWhatsAppForTests());
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
});

async function userId(name: string) {
  const me = await (await routes.me((await signedIn(name)).req("/me"))).json();
  return me.user.id as string;
}
async function codeFor(name: string): Promise<string> {
  const admin = await signedIn("admin");
  const r = await routes.issueWaCode(admin.req("/c", { method: "POST" }), await userId(name));
  expect(r.status).toBe(201);
  return (await r.json()).code as string;
}
const req = () => new Request("https://x/", { method: "POST" });
const say = async (key: string, text: string) =>
  (await handle(store, req(), key, text, { now })).join("\n");

describe("conversation", () => {
  it("welcomes, asks for the role, then the code, then answers from the reports", async () => {
    const code = await codeFor("supervisor");
    expect(await say("p1", "hello")).toMatch(
      /1 - Relationship Manager\n2 - Marketing Head\n3 - Branch Manager/,
    );
    expect(await say("p1", "7")).toMatch(/Reply with 1, 2 or 3/);
    expect(await say("p1", "3")).toMatch(/Enter your access code.*Branch Manager/);
    const ok = await say("p1", code.toLowerCase().replace("-", " "));
    expect(ok).toMatch(/You're in as Test supervisor \(Branch Manager\)/);
    expect(ok).toMatch(/never customer names/);
    const a = await say("p1", "How much fee revenue is at risk?");
    expect(a).toMatch(/estimated fee revenue of US\$[\d,]+ a year/);
    expect(a).toMatch(/Figures from SIGNAL's reports/);
    expect(await say("p1", "hello")).toMatch(/Ask me, for example/); // signed in: a greeting shows the help
    expect(await say("p1", "stop")).toMatch(/signed out/);
    expect(await say("p1", "How much fee revenue is at risk?")).toMatch(/Welcome to SIGNAL/);
  });

  it("never sends customer names or lists", async () => {
    const code = await codeFor("rm");
    await say("p2", "hi");
    await say("p2", "1");
    await say("p2", code);
    const r = await say("p2", "List the names of my top customers");
    expect(r).toMatch(/not sent over WhatsApp/);
    expect(r).not.toMatch(/C-\d{5}/);
  });

  it("a code is for one role: the wrong role cannot use it, five wrong tries lock the number", async () => {
    const code = await codeFor("rm");
    await say("p3", "hi");
    await say("p3", "2"); // Marketing, but the code was issued for a Relationship Manager
    expect(await say("p3", code)).toMatch(/didn't work.*4 tries left/);
    for (let i = 0; i < 3; i++) await say("p3", "WRONG-CODE");
    expect(await say("p3", "WRONG-CODE")).toMatch(/Too many wrong codes/);
    expect(await say("p3", "hello")).toMatch(/Too many wrong codes/); // locked, even for the right code
    now += 61 * 60_000;
    expect(await say("p3", "hello")).toMatch(/Welcome to SIGNAL/);
  });

  it("a code works once, expires after seven days, and can be cancelled", async () => {
    const used = await codeFor("viewer");
    await say("a", "hi");
    await say("a", "2");
    expect(await say("a", used)).toMatch(/You're in/);
    await say("b", "hi");
    await say("b", "2");
    expect(await say("b", used)).toMatch(/didn't work/); // already used

    const old = await codeFor("rm");
    now += 8 * 86_400_000;
    await say("c", "hi");
    await say("c", "1");
    expect(await say("c", old)).toMatch(/didn't work/); // expired

    now = START;
    const fresh = await codeFor("supervisor");
    await say("d", "hi");
    await say("d", "3");
    expect(await say("d", fresh)).toMatch(/You're in/);
    const admin = await signedIn("admin");
    const list = await (await routes.listWaCodes(admin.req("/l"))).json();
    const rec = list.codes.find(
      (c: { username: string; status: string }) =>
        c.username === "supervisor" && c.status === "used",
    );
    expect(rec).toBeTruthy();
    expect(JSON.stringify(list)).not.toContain(fresh.replace("-", ""));
    await routes.cancelWaCode(admin.req("/x", { method: "POST" }), rec.id);
    expect(await say("d", "How is churn moving?")).toMatch(/Welcome to SIGNAL/); // signed out at once
  });

  it("the chat ends after 12 hours", async () => {
    const code = await codeFor("viewer");
    await say("e", "hi");
    await say("e", "2");
    await say("e", code);
    now += 13 * 3_600_000;
    expect(await say("e", "How is churn moving?")).toMatch(/Welcome to SIGNAL/);
  });

  it("codes can only be made for Relationship, Marketing and Branch roles; new code replaces the old one", async () => {
    const admin = await signedIn("admin");
    const r = await routes.issueWaCode(admin.req("/c", { method: "POST" }), await userId("admin"));
    expect(r.status).toBe(400);
    const first = await codeFor("rm");
    const second = await codeFor("rm");
    await say("f", "hi");
    await say("f", "1");
    expect(await say("f", first)).toMatch(/didn't work/);
    expect(await say("f", second)).toMatch(/You're in/);
    expect(
      (
        await routes.issueWaCode(
          (await signedIn("viewer")).req("/c", { method: "POST" }),
          await userId("rm"),
        )
      ).status,
    ).toBe(403);
  });

  it("an RM's answer covers their portfolio", async () => {
    const admin = await signedIn("admin");
    await routes.putUserScope(
      admin.req("/s", { method: "PUT", body: { branch: "Harare Main", officer: "T. Mlambo" } }),
      await userId("rm"),
    );
    const code = await codeFor("rm");
    await say("g", "hi");
    await say("g", "rm");
    expect(await say("g", code)).toMatch(/Your figures cover Portfolio of T\. Mlambo/);
    expect(await say("g", "How many customers should I contact this week?")).toMatch(
      /Portfolio of T\. Mlambo: \d+ customers to contact/,
    );
  });
});

describe("practice box and live webhook", () => {
  it("the practice endpoint runs the same conversation and can reset", async () => {
    const code = await codeFor("viewer");
    const admin = await signedIn("admin");
    const say2 = async (text: string) =>
      (
        await (
          await routes.waBotPractice(admin.req("/p", { method: "POST", body: { text } }))
        ).json()
      ).replies.join("\n");
    expect(await say2("hello")).toMatch(/Welcome to SIGNAL/);
    await say2("2");
    expect(await say2(code)).toMatch(/You're in/);
    await routes.waBotPractice(admin.req("/p", { method: "POST", body: { reset: true } }));
    expect(await say2("hello")).toMatch(/Welcome to SIGNAL/);
    process.env["WHATSAPP_MODE"] = "off";
    expect(
      (await routes.waBotPractice(admin.req("/p", { method: "POST", body: { text: "hi" } })))
        .status,
    ).toBe(503);
  });

  it("a stranger who messages the live number is answered by the bot; replays are ignored", async () => {
    process.env["WHATSAPP_MODE"] = "live";
    process.env["KAPSO_API_KEY"] = "dummy-key-for-tests";
    process.env["KAPSO_PHONE_NUMBER_ID"] = "123456";
    process.env["KAPSO_WEBHOOK_SECRET"] = SECRET;
    const sent: { to: string; text: string }[] = [];
    setWhatsAppForTests({
      now: () => now,
      fetch: (async (_u: string, init: RequestInit) => {
        const b = JSON.parse(String(init.body));
        sent.push({ to: b.to, text: b.text.body });
        return new Response(JSON.stringify({ messages: [{ id: "wamid.BOT" }] }), { status: 200 });
      }) as unknown as typeof fetch,
    });
    const hook = (id: string, body: string) => {
      const raw = JSON.stringify({ message: { id, from: PHONE, type: "text", text: { body } } });
      return new Request("https://x/api/v1/whatsapp/webhook", {
        method: "POST",
        headers: {
          "x-webhook-event": "whatsapp.message.received",
          "x-webhook-signature": createHmac("sha256", SECRET).update(raw).digest("hex"),
        },
        body: raw,
      });
    };
    expect((await routes.whatsappWebhook(hook("wamid.1", "hi"))).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(PHONE);
    expect(sent[0]!.text).toMatch(/Welcome to SIGNAL/);
    await routes.whatsappWebhook(hook("wamid.1", "hi")); // Kapso retry of the same message
    expect(sent).toHaveLength(1);
    const code = await codeFor("supervisor");
    await routes.whatsappWebhook(hook("wamid.2", "3"));
    await routes.whatsappWebhook(hook("wamid.3", code));
    expect(sent.at(-1)!.text).toMatch(/You're in as/);
    const used = (
      await (await routes.listWaCodes((await signedIn("admin")).req("/l"))).json()
    ).codes.find((c: { status: string }) => c.status === "used");
    expect(used.phone_tail).toBe(PHONE.slice(-3)); // only the last three digits are kept
    process.env["WHATSAPP_ALLOWLIST"] = "263000000000";
    await routes.whatsappWebhook(hook("wamid.4", "hello"));
    expect(sent.at(-1)!.text).toMatch(/You're in as/); // not answered: number not on the allow-list
    process.env["WHATSAPP_BOT"] = "off";
    delete process.env["WHATSAPP_ALLOWLIST"];
    const n = sent.length;
    await routes.whatsappWebhook(hook("wamid.5", "hello"));
    expect(sent).toHaveLength(n);
  });

  it("open demo: demo accounts may issue codes for demo accounts only", async () => {
    process.env["SIGNAL_DEMO_OPEN"] = "true";
    const { Client } = await import("./helpers/auth");
    const c = new Client();
    c.absorb(await routes.demoEnter(c.req("/d", { method: "POST", body: {} })));
    c.absorb(await routes.switchRole(c.req("/s", { method: "POST", body: { role: "admin" } })));
    const rmDemo = (await store.findUser("rm.demo"))!;
    const own = await routes.issueWaCode(
      c.req("/api/v1/admin/users/x/wa-code", { method: "POST" }),
      rmDemo.id,
    );
    expect(own.status).toBe(201);
    const real = await routes.issueWaCode(
      c.req("/api/v1/admin/users/x/wa-code", { method: "POST" }),
      await userId("supervisor"),
    );
    expect(real.status).toBe(403);
  });
});

describe("webhook diagnostics (the IT screen's recent calls)", () => {
  const live = (fetchImpl?: typeof fetch) => {
    process.env["WHATSAPP_MODE"] = "live";
    process.env["KAPSO_API_KEY"] = "dummy-key-for-tests";
    process.env["KAPSO_PHONE_NUMBER_ID"] = "123456";
    process.env["KAPSO_WEBHOOK_SECRET"] = SECRET;
    setWhatsAppForTests({
      now: () => now,
      fetch:
        fetchImpl ??
        ((async () =>
          new Response(JSON.stringify({ messages: [{ id: "wamid.X" }] }), {
            status: 200,
          })) as unknown as typeof fetch),
    });
  };
  const post = (
    body: unknown,
    headers: Record<string, string> = {},
    secret = SECRET,
    sign = true,
  ) => {
    const raw = JSON.stringify(body);
    const h: Record<string, string> = { ...headers };
    if (sign) h["x-webhook-signature"] = createHmac("sha256", secret).update(raw).digest("hex");
    return new Request("https://x/api/v1/whatsapp/webhook", {
      method: "POST",
      headers: h,
      body: raw,
    });
  };
  const log = async () =>
    (await (await routes.waHookLog((await signedIn("admin")).req("/l"))).json()).calls as {
      http: number;
      outcome: string;
      fields: string | null;
      from_tail: string | null;
    }[];

  it("says so when the server is not live, the secret is missing, or the signature is wrong", async () => {
    expect((await routes.whatsappWebhook(post({ a: 1 }))).status).toBe(404);
    expect((await log())[0]!.outcome).toMatch(/WHATSAPP_MODE is not live/);
    process.env["WHATSAPP_MODE"] = "live";
    expect((await routes.whatsappWebhook(post({ a: 1 }))).status).toBe(503);
    expect((await log())[0]!.outcome).toMatch(/KAPSO_WEBHOOK_SECRET is not set/);
    live();
    now += 120_000;
    expect((await routes.whatsappWebhook(post({ a: 1 }, {}, "some-other-secret"))).status).toBe(
      401,
    );
    expect((await log())[0]!.outcome).toMatch(/signature does not match/);
    now += 120_000;
    expect((await routes.whatsappWebhook(post({ a: 1 }, {}, SECRET, false))).status).toBe(401);
    expect((await log())[0]!.outcome).toMatch(/no signature header/);
  });

  it("unsigned spam cannot flood the log: one entry a minute per kind", async () => {
    live();
    for (let i = 0; i < 30; i++) await routes.whatsappWebhook(post({ a: i }, {}, "wrong"));
    expect((await log()).length).toBeLessThanOrEqual(1);
  });

  it("reads a Meta-style payload (entry, changes, value) and a base64 / prefixed signature", async () => {
    const sent: string[] = [];
    live((async (_u: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).text.body);
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch);
    const body = {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              value: {
                messages: [{ id: "wamid.M1", from: PHONE, type: "text", text: { body: "hi" } }],
              },
            },
          ],
        },
      ],
    };
    const raw = JSON.stringify(body);
    const sig = "sha256=" + createHmac("sha256", SECRET).update(raw).digest("base64");
    const res = await routes.whatsappWebhook(
      new Request("https://x/w", {
        method: "POST",
        headers: { "x-hub-signature-256": sig },
        body: raw,
      }),
    );
    expect(res.status).toBe(200);
    expect(sent[0]).toMatch(/Welcome to SIGNAL/);
    const e = (await log())[0]!;
    expect(e.outcome).toBe("Bot replied.");
    expect(e.from_tail).toBe(PHONE.slice(-3));
    expect(JSON.stringify(e)).not.toContain(PHONE); // never the full number
  });

  it("reads a flat Kapso-style payload without an event header", async () => {
    const sent: string[] = [];
    live((async (_u: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).text.body);
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch);
    const res = await routes.whatsappWebhook(
      post({ data: { message: { id: "wamid.K1", from: `+${PHONE}`, text: { body: "hello" } } } }),
    );
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it("an unreadable message is logged with the field names, never the content", async () => {
    live();
    const res = await routes.whatsappWebhook(
      post(
        { data: { message: { id: "wamid.U1", weird_sender: PHONE, payload: "secret words" } } },
        { "x-webhook-event": "whatsapp.message.received" },
      ),
    );
    expect(res.status).toBe(202);
    const e = (await log())[0]!;
    expect(e.outcome).toMatch(/could not be read/);
    expect(e.fields).toMatch(/data\.message/);
    expect(JSON.stringify(e)).not.toMatch(/secret words/);
  });

  it("tells IT when WhatsApp refuses the bot's reply", async () => {
    live(
      (async () =>
        new Response(JSON.stringify({ error: { message: "Invalid API key" } }), {
          status: 401,
        })) as unknown as typeof fetch,
    );
    await routes.whatsappWebhook(
      post(
        { message: { id: "wamid.F1", from: PHONE, text: { body: "hi" } } },
        { "x-webhook-event": "whatsapp.message.received" },
      ),
    );
    const e = (await log())[0]!;
    expect(e.outcome).toMatch(/WhatsApp refused the reply \(HTTP 401/);
    expect(e.outcome).toMatch(/KAPSO_API_KEY/);
    expect((await store.listAudit({ event: "wa_bot_send_failed" })).length).toBe(1);
  });

  it("only IT may read the log", async () => {
    for (const u of ["rm", "viewer", "supervisor"])
      expect((await routes.waHookLog((await signedIn(u)).req("/l"))).status).toBe(403);
  });
});

describe("documents: PDF or CSV on request", () => {
  const sayAll = async (key: string, text: string) => handle(store, req(), key, text, { now });
  async function signIn(key: string, role: "viewer" | "supervisor") {
    const code = await codeFor(role);
    await sayAll(key, "hello");
    await sayAll(key, role === "viewer" ? "2" : "3");
    const ok = await sayAll(key, code);
    expect(ok[0]).toMatch(/You're in/);
  }

  it("after a report answer, the bot asks PDF or CSV", async () => {
    await signIn("d1", "viewer");
    const a = (await sayAll("d1", "How is churn into dormancy moving?")).join("\n");
    expect(a).toMatch(/Would you like this as a PDF or a CSV file\? Reply PDF or CSV, or NO\./);
  });

  it("CSV: the same figures as the report, totals only, nothing identifying", async () => {
    await signIn("d2", "viewer");
    await sayAll("d2", "How is churn into dormancy moving?");
    const r = (await sayAll("d2", "csv"))[0] as {
      document: { format: string; mime: string; bytes: Uint8Array };
    };
    expect(r.document.format).toBe("csv");
    expect(r.document.mime).toBe("text/csv");
    const text = new TextDecoder().decode(r.document.bytes);
    expect(text).toMatch(/Churn into dormancy|Dormancy trend/);
    expect(text).not.toMatch(/C-\d{3,}|DB\d{5,}/);
  });

  it("PDF: a real PDF file with a correct cross-reference table", async () => {
    await signIn("d3", "viewer");
    await sayAll("d3", "How is churn into dormancy moving?");
    const r = (await sayAll("d3", "pdf"))[0] as {
      document: { format: string; mime: string; bytes: Uint8Array };
    };
    expect(r.document.format).toBe("pdf");
    expect(r.document.mime).toBe("application/pdf");
    const text = new TextDecoder().decode(r.document.bytes);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    // every xref offset points at "N 0 obj"
    const xrefAt = Number(text.match(/startxref\n(\d+)/)![1]);
    expect(text.slice(xrefAt, xrefAt + 4)).toBe("xref");
    const entries = [...text.matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    expect(entries.length).toBeGreaterThan(3);
    for (const [i, off] of entries.entries())
      expect(text.slice(off, off + String(i + 1).length + 6)).toMatch(
        new RegExp(`^${i + 1} 0 obj`),
      );
  });

  it("NO clears the question, and a document is never sent without one", async () => {
    await signIn("d4", "viewer");
    expect(await sayAll("d4", "pdf")).toMatchObject([expect.any(String)]);
    await sayAll("d4", "How is churn into dormancy moving?");
    expect(await sayAll("d4", "no")).toEqual(["Okay, no file."]);
    const after = await sayAll("d4", "csv");
    expect(typeof after[0]).toBe("string"); // no pending report any more: csv is read as a question
  });

  it("a branch manager's document covers their own branch, still totals only", async () => {
    await signIn("d5", "supervisor");
    await sayAll("d5", "How is churn into dormancy moving?");
    const r = (await sayAll("d5", "csv"))[0] as { document: { bytes: Uint8Array } };
    expect(new TextDecoder().decode(r.document.bytes)).not.toMatch(/C-\d{3,}/);
  });
});

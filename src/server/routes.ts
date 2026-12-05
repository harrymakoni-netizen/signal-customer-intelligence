// Every SIGNAL route goes through here: the role check runs before any handler, on the server.
// Roles: viewer (read), rm (decide; Sell only proposed), supervisor (rm + approve/reject Sell
// proposals made by someone else + audit log), admin (user management only, no data).
import * as v1 from "./api-v1";
import * as defs from "./definitions";
import * as scope from "./scope";
import { getDirectory, getIndex } from "./engine-data";
import * as auth from "./api-auth";
import * as planApi from "./api-plan";
import * as up from "./upload";
import * as sandbox from "./api-sandbox";
import * as pilot from "./api-pilot";
import * as ai from "./api-ai";
import * as unl from "./api-unlocks";
import * as reports from "./reports";
import * as cmp from "./campaigns";
import * as fu from "./followups";
import * as off from "./offers";
import * as wa from "./whatsapp";
import * as scen from "./scenarios";
import * as inbox from "./inbox";
import * as bot from "./wa-bot";
import { guard, ipHash, withCookies, type Auth } from "./security/session";
import { signalStore, type Role, type SignalStore } from "./security/store";

export const DATA_ROLES: readonly Role[] = ["viewer", "rm", "supervisor", "executive"];
/** Customer-level data: Relationship Managers (their portfolio) and Branch Managers (their branch). */
export const CUSTOMER_ROLES: readonly Role[] = ["rm", "supervisor"];
export const DECIDE_ROLES: readonly Role[] = ["rm", "supervisor"];
export const SUPERVISOR: readonly Role[] = ["supervisor"];
export const ADMIN: readonly Role[] = ["admin"];
/** D2 upload wizard: administrators and supervisors. */
export const UPLOAD_ROLES: readonly Role[] = ["admin", "supervisor"];
/** Tab 4 Management: the portfolio picture for supervisors and viewers (executives). */
/** The bank-wide portfolio picture: Head Office, plus Marketing Head and Branch Managers (aggregates only). */
export const MANAGEMENT_ROLES: readonly Role[] = ["viewer", "supervisor", "executive"];

type Handler = (a: Auth, store: SignalStore) => Promise<Response> | Response;

/** The signed-in user's customer filter (portfolio or branch), as a predicate over (pid, directory entry). */
async function allowedPid(a: Auth, s: SignalStore) {
  const { allowed } = await scope.scopeOf(s, a);
  return allowed ? (_pid: string, person: Parameters<typeof allowed>[0]) => allowed(person) : null;
}

/** While the open demo is on, the demo accounts may look at everything but not manage users or upload data. */
// (access codes for the demo accounts are allowed: wa-bot.ts checks the target is a demo account)
const OPEN_DEMO_BLOCKED = /^\/api\/v1\/(admin\/(?!users\/[^/]+\/wa-code$|wa-codes)|uploads)/;
function openDemoBlocked(req: Request, a: Auth): Response | null {
  if (!auth.demoOpenOn() || !auth.isDemoAccount(a.user.username)) return null;
  if (req.method === "GET" || req.method === "HEAD") return null;
  if (!OPEN_DEMO_BLOCKED.test(new URL(req.url).pathname)) return null;
  return v1.fail(403, "Not available in the open demo.");
}

/** The person's portfolio or branch in words (Relationship and Branch Managers), else null. */
async function myScopeLabel(a: Auth, s: SignalStore, dataset?: string) {
  if (!CUSTOMER_ROLES.includes(a.user.role)) return null;
  const { scope: sc } = await scope.scopeOf(s, a);
  if (!sc.branch && !sc.officer) return null;
  // a portfolio falls back to the branch when the data has no relationship-manager names
  if (a.user.role === "rm" && sc.officer && dataset) {
    const dir = await getDirectory(dataset);
    const named = [...dir.byPid.values()].some((p) => !!p.relationship_officer);
    if (!named) return sc.branch ? `${sc.branch} branch` : "All customers";
  }
  return scope.scopeLabel(a.user.role, sc);
}

async function protect(req: Request, roles: readonly Role[], h: Handler): Promise<Response> {
  const store = await signalStore();
  const a = await guard(req, store, roles);
  if (a instanceof Response) return a;
  const blocked = openDemoBlocked(req, a);
  if (blocked) return blocked;
  const res = await h(a, store);
  // A handler that sets cookies itself (logout) wins; otherwise refresh the idle timer.
  return res.headers.has("set-cookie") ? res : withCookies(res, a.refresh);
}

type Scope = { dataset?: string; asOf?: string };
type ScopePid = Scope & { pid?: string };

// public
/** Public liveness check; also 503 while the decision store cannot start (e.g. Postgres unreachable). */
export const health = async () => {
  try {
    await signalStore();
  } catch {
    return Response.json({ status: "store_unavailable" }, { status: 503 });
  }
  return v1.health();
};
export const login = async (req: Request) => auth.login(req, await signalStore());
/** Public, env-gated (SIGNAL_DEMO_OPEN): whether the passwordless demo entry exists, and the entry itself. */
export const demoStatus = () => auth.demoStatus();
export const demoEnter = async (req: Request) => auth.demoEnter(req, await signalStore());
/** IT-only diagnostics. Never includes upload names, raw errors, customers or credentials. */
export const systemStatus = (req: Request) =>
  protect(req, ADMIN, async (_, store) => {
    const [index, uploads, aiStatus, messaging, database, failures] = await Promise.all([
      getIndex().catch(() => null),
      up.list(store).then((response) => response.json()).catch(() => ({ uploads: [] })),
      ai.status().then((response) => response.json()),
      wa.status().json(),
      Promise.resolve().then(() => store.getSetting("system_status_probe")).then(() => "ready", () => "unavailable"),
      Promise.resolve().then(() => store.listAudit({ limit: 50 })).catch(() => []),
    ]);
    const jobs = uploads.uploads as { status: string; created_at: string }[] | undefined;
    const latest = jobs?.filter((job) => !["deleted", "cancelled"].includes(job.status)).at(-1);
    const gatewayFailure = failures.find((event) => ["whatsapp_failed", "wa_bot_send_failed"].includes(event.event));
    const lastError = database !== "ready" ? "The database could not be reached."
      : !index ? "The engine data index is unavailable."
        : latest?.status === "failed" ? "The latest data build failed. See its status in Upload data."
          : latest?.status === "validation_failed" ? "The latest upload failed validation."
            : aiStatus.enabled && !aiStatus.configured ? aiStatus.setup_note
              : messaging.mode === "live" && !messaging.live_configured ? "The staff messaging gateway needs configuration."
                : gatewayFailure ? "A staff WhatsApp request failed. See the messaging status for details."
                  : null;
    return v1.json({
      database: { mode: store.mode, status: database },
      ai: { provider: aiStatus.provider_label, enabled: aiStatus.enabled, configured: aiStatus.configured },
      messaging: { mode: messaging.mode, configured: messaging.mode !== "live" || messaging.live_configured },
      last_data_load: index?.generated_at ?? null,
      last_error: lastError,
    });
  });

/**
 * Run 4: Kapso calls this webhook, so it has no session. It answers only in WHATSAPP_MODE=live and only to a
 * request signed with KAPSO_WEBHOOK_SECRET (HMAC of the raw body); it can add a customer's reply or a delivery
 * status to an existing thread, nothing else.
 */
/** Demo role switch (SIGNAL_DEMO_SWITCH=true, demo accounts only): a fresh session for another demo account. */
export const switchRole = (req: Request) =>
  protect(req, [...DATA_ROLES, ...ADMIN], (a, s) => auth.switchRole(req, s, a));
export const whatsappWebhook = async (req: Request) => wa.webhook(req, await signalStore());
export const setup = async (req: Request) => auth.setup(req, await signalStore());

// any signed-in user
export const logout = (req: Request) =>
  protect(req, [...DATA_ROLES, ...ADMIN], (a, s) => auth.logout(req, s, a));
export const me = (req: Request) =>
  protect(req, [...DATA_ROLES, ...ADMIN], async (a, s) => {
    const sc = await scope.getScope(s, a.user.id);
    const body = await auth.me(s, a).json();
    return v1.json({
      ...body,
      scope: sc,
      scope_label: scope.scopeLabel(a.user.role, sc),
      demo_switch: await auth.demoSwitchRoles(s, a),
    });
  });

// data (viewer, rm, supervisor)
export const datasets = (req: Request) =>
  protect(req, [...DATA_ROLES, ...ADMIN], () => v1.datasets());
export const summary = (req: Request, p: Scope) => protect(req, DATA_ROLES, () => v1.summary(p));
export const audit = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, () => v1.audit(p, req));
export const evaluation = (req: Request, p: Scope) =>
  protect(req, DATA_ROLES, () => v1.evaluation(p));
export const worklist = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => {
    const allowed = await allowedPid(a, s);
    const enrich = new URL(req.url).searchParams.get("enrich") === "1";
    const leads =
      enrich && p.dataset && p.asOf
        ? (await cmp.campaignMatches(s, p.dataset, p.asOf, allowed)).byPid
        : undefined;
    return v1.worklist(
      p,
      req,
      await pilot.holdoutSet(s, p.dataset ?? "", p.asOf ?? ""),
      allowed,
      leads,
    );
  });
/** CSV of the filtered worklist (data roles); every export is written to the audit trail. */
export const worklistCsv = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => {
    const res = await v1.worklistCsv(
      p,
      req,
      await pilot.holdoutSet(s, p.dataset ?? "", p.asOf ?? ""),
      await allowedPid(a, s),
    );
    if (res.ok)
      await s.appendAudit({
        user_id: a.user.id,
        username: a.user.username,
        role: a.user.role,
        ip_hash: ipHash(req),
        event: "worklist_export",
        pid: null,
        details: JSON.stringify({
          dataset: p.dataset,
          as_of: p.asOf,
          filters: Object.fromEntries(new URL(req.url).searchParams),
        }),
      });
    return res;
  });
export const management = (req: Request, p: Scope) =>
  protect(req, MANAGEMENT_ROLES, async (_, s) =>
    v1.management(
      p,
      (await s.listDecisions({ dataset: p.dataset ?? "" })).filter((d) => d.as_of === p.asOf),
    ),
  );
export const trends = (req: Request, p: Scope) =>
  protect(req, MANAGEMENT_ROLES, () => v1.trends(p));
export const merchantCustomers = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => v1.merchants(p, await allowedPid(a, s)));
export const revenue = (req: Request, p: Scope) => protect(req, DATA_ROLES, () => v1.revenue(p));
export const retention = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => v1.retention(p, await allowedPid(a, s)));
export const alerts = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (a, s) =>
    v1.alerts(p, new URL(req.url), await allowedPid(a, s)),
  );
export const getDefinitions = (req: Request) =>
  protect(req, [...DATA_ROLES, ...ADMIN], (_, s) => defs.getDefinitions(s));
export const putDefinitions = (req: Request) =>
  protect(req, ADMIN, (a, s) => defs.putDefinitions(req, s, a));
export const demoPath = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, () => v1.demoPath(p));
export const plan = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (_, s) =>
    planApi.plan(p, s, await pilot.holdoutSet(s, p.dataset ?? "", p.asOf ?? "")),
  );
export const setCapacity = (req: Request, p: { dataset?: string }) =>
  protect(req, SUPERVISOR, (a, s) => planApi.setCapacity(req, s, a, p.dataset));
export const consistency = (req: Request, p: Scope) =>
  protect(req, MANAGEMENT_ROLES, () => v1.consistency(p));
export const modules = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => v1.modules(p, await allowedPid(a, s)));
export const drift = (req: Request, p: Scope) =>
  protect(req, [...DATA_ROLES, ...ADMIN], () => v1.drift(p)); // aggregates only: part of data health
export const intake = (req: Request, p: Scope) =>
  protect(req, [...DATA_ROLES, ...ADMIN], () => v1.intake(p));
export const customer = (req: Request, p: ScopePid) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => {
    const profile = await v1.customer(p, await allowedPid(a, s));
    if (profile.ok) await s.appendAudit({
      user_id: a.user.id, username: a.user.username, role: a.user.role, ip_hash: ipHash(req),
      event: "customer_profile_viewed", pid: p.pid ?? null,
      details: JSON.stringify({ dataset: p.dataset, as_of: p.asOf }),
    });
    return profile;
  });

// decisions
export const listDecisions = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (_, s) =>
    auth.listDecisions(req, s, { dataset: p.dataset ?? "", asOf: p.asOf ?? "" }),
  );
export const createDecision = (req: Request, p: Scope) =>
  protect(req, DECIDE_ROLES, (a, s) =>
    auth.createDecision(req, s, a, { dataset: p.dataset ?? "", asOf: p.asOf ?? "" }),
  );
export const reviewDecision = (req: Request, id: string | undefined) =>
  protect(req, SUPERVISOR, (a, s) => auth.reviewDecision(req, s, a, id));
export const exportDecisions = (req: Request) =>
  protect(req, CUSTOMER_ROLES, (_, s) => auth.exportDecisions(s));

// audit log (IT Administrator: an independent control, separate from the managers whose decisions it records)
export const auditLog = (req: Request) => protect(req, ADMIN, (_, s) => auth.listAudit(req, s));
export const exportAuditLog = (req: Request) => protect(req, ADMIN, (_, s) => auth.exportAudit(s));

// user administration (admin)
export const listUsers = (req: Request) => protect(req, ADMIN, (_, s) => auth.listUsers(s));
export const createUser = (req: Request) =>
  protect(req, ADMIN, (a, s) => auth.createUser(req, s, a));
export const deactivateUser = (req: Request, id?: string) =>
  protect(req, ADMIN, (a, s) => auth.setActive(req, s, a, id, false));
export const reactivateUser = (req: Request, id?: string) =>
  protect(req, ADMIN, (a, s) => auth.setActive(req, s, a, id, true));
export const putUserScope = (req: Request, id?: string) =>
  protect(req, ADMIN, (a, s) => scope.putScope(req, s, a, id));
export const listUserScopes = (req: Request) =>
  protect(req, ADMIN, async (_, s) => {
    const users = await s.listUsers();
    const out: Record<string, scope.UserScope> = {};
    for (const u of users) out[u.id] = await scope.getScope(s, u.id);
    return v1.json({ scopes: out });
  });
export const resetPassword = (req: Request, id?: string) =>
  protect(req, ADMIN, (a, s) => auth.resetPassword(req, s, a, id));

// unversioned aliases (one release): default dataset and date, same protection
export const aliasSummary = async (req: Request) =>
  protect(req, DATA_ROLES, async (_, s) =>
    v1.summary(await v1.defaults(), { decision_store: s.mode }),
  );
export const aliasWorklist = (req: Request) =>
  protect(req, CUSTOMER_ROLES, async (a, s) =>
    v1.worklist(await v1.defaults(), req, new Set(), await allowedPid(a, s)),
  );
export const aliasCustomer = (req: Request, pid: string) =>
  protect(req, CUSTOMER_ROLES, async (a, s) =>
    v1.customer({ ...(await v1.defaults()), pid }, await allowedPid(a, s)),
  );

// D2 upload wizard (admin and supervisor; delete and keep-raw are admin only)
export const listUploads = (req: Request) => protect(req, UPLOAD_ROLES, (_, s) => up.list(s));
export const createUpload = (req: Request) =>
  protect(req, UPLOAD_ROLES, (a, s) => up.create(req, s, a));
export const uploadStatus = (req: Request, id?: string) =>
  protect(req, UPLOAD_ROLES, (_, s) => up.status(s, id));
export const uploadFile = (req: Request, id?: string) =>
  protect(req, UPLOAD_ROLES, (a, s) => up.putFile(req, s, a, id));
export const uploadProfile = (req: Request, id?: string) =>
  protect(req, UPLOAD_ROLES, (a, s) => up.profile(req, s, a, id));
export const uploadSpec = (req: Request, id?: string) =>
  protect(req, UPLOAD_ROLES, (a, s) => up.spec(req, s, a, id));
export const uploadIngest = (req: Request, id?: string) =>
  protect(req, UPLOAD_ROLES, (a, s) => up.ingest(req, s, a, id));
export const uploadBuild = (req: Request, id?: string) =>
  protect(req, UPLOAD_ROLES, (a, s) => up.build(req, s, a, id));
export const uploadCancel = (req: Request, id?: string) =>
  protect(req, UPLOAD_ROLES, (a, s) => up.cancel(req, s, a, id));
export const uploadDelete = (req: Request, id?: string) =>
  protect(req, ADMIN, (a, s) => up.remove(req, s, a, id));

// J4 threshold sandbox (supervisors; four-eyes approval of config proposals)
export const sandboxRun = (req: Request, p: Scope) =>
  protect(req, SUPERVISOR, (a, s) => sandbox.run(req, s, a, p));
export const configProposals = (req: Request, p: { dataset?: string }) =>
  protect(req, SUPERVISOR, (_, s) => sandbox.list(s, p.dataset));
export const proposeConfig = (req: Request, p: Scope) =>
  protect(req, SUPERVISOR, (a, s) => sandbox.propose(req, s, a, p));
export const reviewConfig = (req: Request, id?: string) =>
  protect(req, SUPERVISOR, (a, s) => sandbox.review(req, s, a, id));

// J2 built-in pilot (supervisors start/stop and replay; data roles see the dashboard)
export const pilots = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, (_, s) => pilot.dashboard(s, p));
export const startPilot = (req: Request, p: Scope) =>
  protect(req, SUPERVISOR, (a, s) => pilot.start(req, s, a, p));
export const stopPilot = (req: Request, p: Scope) =>
  protect(req, SUPERVISOR, (a, s) => pilot.stop(req, s, a, p));
export const replayPilot = (req: Request, p: Scope) =>
  protect(req, SUPERVISOR, (a, s) => pilot.replay(req, s, a, p));

// AI (explains, drafts and answers). Case note, Ask SIGNAL and segments for data
// roles; outreach drafts for rm and supervisor; the portfolio briefing for Management roles; the AI quality
// panel for supervisors.
export const aiStatus = (req: Request) =>
  protect(req, [...DATA_ROLES, ...ADMIN], (a, s) => {
    const usage = new URL(req.url).searchParams.get("usage") === "1";
    if (usage && a.user.role !== "admin") return v1.fail(403, "IT Administrator access only");
    return ai.status(usage ? s : undefined);
  });
export const aiCaseNote = (req: Request, p: ScopePid) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => ai.caseNote(req, s, a, p, await allowedPid(a, s)));
export const aiOutreach = (req: Request, p: ScopePid) =>
  protect(req, DECIDE_ROLES, async (a, s) => ai.outreach(req, s, a, p, await allowedPid(a, s)));
export const aiAsk = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (a, s) =>
    ai.ask(
      req,
      s,
      a,
      p,
      await pilot.holdoutSet(s, p.dataset ?? "", p.asOf ?? ""),
      await allowedPid(a, s),
    ),
  );
export const aiBriefing = (req: Request, p: Scope) =>
  protect(req, MANAGEMENT_ROLES, (a, s) => ai.briefing(req, s, a, p));
export const segments = (req: Request, p: Scope) =>
  protect(req, DATA_ROLES, (a, s) => ai.segments(req, s, a, p));
export const aiTest = (req: Request) => protect(req, ADMIN, (a, s) => ai.test(req, s, a));
export const aiQuality = (req: Request) => protect(req, ADMIN, () => ai.quality());

// Run 3 campaign lists: the Marketing Head creates and closes them (criteria only); Relationship and Branch
// Managers see the matching customers in their own portfolio as leads.
const MARKETING: readonly Role[] = ["viewer"];
export const campaigns = (req: Request, p: Scope) =>
  protect(req, DATA_ROLES, async (a, s) => {
    const staff = CUSTOMER_ROLES.includes(a.user.role);
    return cmp.listCampaigns(s, p, new URL(req.url), staff ? await allowedPid(a, s) : null, staff);
  });
// Follow-ups include logged contacts, simulated sends, and scoped win-back outcomes.
export const customerFollowUps = (req: Request, p: ScopePid) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => fu.forCustomer(s, p, await allowedPid(a, s)));
/** ?view=due (Relationship and Branch Managers: own scope), ?view=summary (Marketing Head, Head Office: totals). */
export const followUpsView = (req: Request, p: Scope) => {
  const view = new URL(req.url).searchParams.get("view") ?? "";
  if (view === "summary") return protect(req, ["viewer", "executive"], (_a, s) => fu.summary(s, p));
  if (view === "winback") return protect(req, CUSTOMER_ROLES, async (a, s) => fu.winback(s, p, await allowedPid(a, s)));
  return protect(req, CUSTOMER_ROLES, async (a, s) => fu.due(s, p, await allowedPid(a, s)));
};
export const logFollowUp = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => fu.create(req, s, a, p, await allowedPid(a, s)));
export const doneFollowUp = (req: Request, p: Scope & { id?: string }) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => fu.markDone(req, s, a, p, await allowedPid(a, s)));

/** What happened to a campaign's customers by a later data date (rounded for Marketing and Head Office). */
export const campaignResults = (req: Request, p: Scope & { id?: string }) =>
  protect(req, DATA_ROLES, async (a, s) => {
    const staff = CUSTOMER_ROLES.includes(a.user.role);
    return cmp.campaignResults(s, p, staff ? await allowedPid(a, s) : null, staff);
  });
export const createCampaign = (req: Request, p: Scope) =>
  protect(req, MARKETING, (a, s) => cmp.createCampaign(req, s, a, p));
export const closeCampaign = (req: Request, p: Scope & { id?: string }) =>
  protect(req, MARKETING, (a, s) => cmp.closeCampaign(req, s, a, p));

// Product offers (Part C): staff propose, a Branch Manager approves, Marketing sees totals per product only.
export const customerOffers = (req: Request, p: ScopePid) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => off.forCustomer(s, p, await allowedPid(a, s)));
export const proposeOffer = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => off.propose(req, s, a, p, await allowedPid(a, s)));
export const reviewOffer = (req: Request, p: Scope & { id?: string }) =>
  protect(req, ["supervisor"], async (a, s) => off.review(req, s, a, p, await allowedPid(a, s)));
/** ?view=pending (Branch Manager), team (Branch Manager), products (Marketing Head, Head Office). */
export const offersView = (req: Request, p: Scope) => {
  const view = new URL(req.url).searchParams.get("view") ?? "";
  if (view === "products")
    return protect(req, ["viewer", "executive"], (_a, s) => off.productView(s, p));
  if (view === "pending")
    return protect(req, ["supervisor"], async (a, s) =>
      off.pending(s, a, p, await allowedPid(a, s)),
    );
  if (view === "team")
    return protect(req, ["supervisor"], async (_a, s) => off.team(s, p, await allowedPid(_a, s)));
  return Promise.resolve(v1.fail(400, "view must be pending, team or products"));
};

export const aiUnusual = (req: Request, p: ScopePid) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => ai.unusual(req, s, a, p, await allowedPid(a, s)));

/** Ask SIGNAL for managers: Marketing Head and IT get totals only; Branch Managers their branch. */
export const aiAskReports = (req: Request, p: Scope) =>
  protect(req, [...DATA_ROLES, ...ADMIN], async (a, s) =>
    ai.askReports(
      req,
      s,
      a,
      p,
      CUSTOMER_ROLES.includes(a.user.role) ? await allowedPid(a, s) : null,
      await myScopeLabel(a, s, p.dataset),
    ),
  );

// WhatsApp is for staff only (the staff bot below). Messaging customers from SIGNAL was removed: these routes
// answer 410 Gone, and an inbound message from a customer's phone is never recorded or answered.
const CUSTOMER_WHATSAPP_REMOVED =
  "WhatsApp messaging with customers has been removed from SIGNAL. WhatsApp is for staff only.";
export const whatsappStatus = (req: Request) =>
  protect(req, [...DATA_ROLES, ...ADMIN], () => wa.status());
export const whatsappThread = (_req: Request, _p: ScopePid) =>
  Promise.resolve(v1.fail(410, CUSTOMER_WHATSAPP_REMOVED));
export const whatsappSend = (_req: Request, _p: ScopePid) =>
  Promise.resolve(v1.fail(410, CUSTOMER_WHATSAPP_REMOVED));
export const whatsappSimulate = (_req: Request, _p: ScopePid) =>
  Promise.resolve(v1.fail(410, CUSTOMER_WHATSAPP_REMOVED));
export const contactNote = (_req: Request, _p: ScopePid) =>
  Promise.resolve(v1.fail(410, CUSTOMER_WHATSAPP_REMOVED));

/** WhatsApp staff bot: management issues access codes; the practice box runs the same conversation in the app. */
export const issueWaCode = (req: Request, id?: string) =>
  protect(req, ADMIN, (a, s) => bot.issueCode(req, s, a, id));
export const listWaCodes = (req: Request) => protect(req, ADMIN, (_, s) => bot.listCodes(s));
export const cancelWaCode = (req: Request, id?: string) =>
  protect(req, ADMIN, (a, s) => bot.cancelCode(req, s, a, id));
export const waHookLog = (req: Request) => protect(req, ADMIN, (_, s) => wa.hookLogList(s));
export const waBotPractice = (req: Request) =>
  protect(req, [...DATA_ROLES, ...ADMIN], (a, s) =>
    wa.mode() === "off"
      ? v1.fail(503, "WhatsApp is switched off on this server (WHATSAPP_MODE=off).")
      : bot.practice(req, s, a),
  );

/** Alerts bell (RM and BM, within their portfolio or branch). */
export const alertInbox = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => inbox.inbox(s, a, p, await allowedPid(a, s)));
export const alertInboxRead = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, (a, s) => inbox.markRead(s, a, p));

/** Demo scenarios: story customers from the engine output, within the viewer's portfolio (RM and BM). */
export const scenarios = (req: Request, p: Scope) =>
  protect(req, CUSTOMER_ROLES, async (a, s) => scen.scenarios(p, await allowedPid(a, s)));

// Run 3 reports: Marketing Head sees the whole bank (rounded aggregates); Relationship and Branch Managers see
// their own customers.
export const report = (req: Request, p: Scope & { kind?: string }) =>
  protect(req, DATA_ROLES, async (a, s) =>
    reports.report(
      p,
      new URL(req.url),
      CUSTOMER_ROLES.includes(a.user.role) ? await allowedPid(a, s) : null,
      await myScopeLabel(a, s, p.dataset),
      CUSTOMER_ROLES.includes(a.user.role),
    ),
  );

// Dataset-level capability status is available to every role. Intake details and exports are for IT.
export const capabilities = (req: Request, p: Scope) =>
  protect(req, [...DATA_ROLES, ...ADMIN], (a) => unl.capabilities(p, a.user.role === "admin"));
export const unlocks = (req: Request, p: Scope) =>
  protect(req, ADMIN, () => unl.unlocks(p));
export const unlocksRequestCsv = (req: Request, p: Scope) =>
  protect(req, ADMIN, () => unl.requestCsv(p));
export const unlocksRequestHtml = (req: Request, p: Scope) =>
  protect(req, ADMIN, () => unl.requestHtml(p));

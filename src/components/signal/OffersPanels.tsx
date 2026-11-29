// Product offers (Part C): the profile's offer block, the Branch Manager's approval queue and team view, the
// Marketing Head's product view and IT's catalogue editor. Offers are suggestions: staff propose, a Branch Manager
// approves, and SIGNAL contacts nobody. Money is the customer's estimated yearly fee revenue.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { send } from "@/lib/signal/api-client";
import { REVENUE_LABEL, usd } from "@/lib/signal/labels";
import { useSignal } from "@/lib/signal/store";
import { Panel } from "./bits";

function useBase() {
  const { s } = useSignal();
  return `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}`;
}
function useGet<T>(key: unknown[], url: string | null) {
  return useQuery({
    queryKey: key,
    enabled: !!url,
    queryFn: async () => {
      const r = await fetch(url!, { credentials: "same-origin" });
      if (!r.ok)
        throw new Error(
          ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `${r.status}`,
        );
      return (await r.json()) as T;
    },
  });
}

// ------------------------------------------------------------------------------------------- profile block
interface Offer {
  product: string;
  display_name: string;
  description: string;
  reason: string;
  would_fit: string | null;
  status?: "proposed" | "approved" | "declined" | null;
  review_reason?: string | null;
}
interface OffersApi {
  note: string;
  estimated_revenue_usd: number | null;
  offers: Offer[];
  blocked: Offer[];
}
const STATUS: Record<string, string> = {
  proposed: "Proposed: waiting for the Branch Manager",
  approved: "Approved: you may now contact the customer",
  declined: "Declined",
};

/** After a Branch Manager approves an offer: an AI draft about it, which staff edit and send themselves. */
function OfferDraft({ pid, product }: { pid: string; product: string }) {
  const base = useBase();
  const ai = useGet<{ enabled: boolean }>(["ai-status-offers"], "/api/v1/ai/status");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  if (ai.data && ai.data.enabled === false) return null;
  const draft = async () => {
    setBusy(true);
    try {
      const r = await send<{ draft: string }>(`${base}/ai/outreach/${encodeURIComponent(pid)}`, {
        language: "en",
        channel: "sms",
        offer_product: product,
      });
      setText(r.draft);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-1 w-full">
      <Button size="sm" variant="outline" disabled={busy} onClick={draft}>
        Draft a WhatsApp message (AI)
      </Button>
      {text && (
        <div className="mt-1" data-testid="offer-draft">
          <textarea
            aria-label="AI draft about the approved offer"
            className="min-h-20 w-full rounded-md border border-input bg-card p-2 text-[13px]"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <p className="text-[11px] text-muted-foreground">
            AI-written draft. Edit it, then paste it into the WhatsApp chat in Contact below and
            press Send yourself. SIGNAL sends nothing.
          </p>
        </div>
      )}
    </div>
  );
}

export function CustomerOffers({ pid }: { pid: string }) {
  const base = useBase();
  const qc = useQueryClient();
  const q = useGet<OffersApi>(
    ["offers", base, pid],
    `${base}/offers/customer/${encodeURIComponent(pid)}`,
  );
  const [busy, setBusy] = useState("");
  if (q.isError || !q.data) return null;
  const { offers, blocked } = q.data;
  if (!offers.length && !blocked.length) return null;
  const propose = async (product: string) => {
    setBusy(product);
    try {
      await send(`${base}/offers`, { pid, product });
      await qc.invalidateQueries({ queryKey: ["offers", base, pid] });
      await qc.invalidateQueries({ queryKey: ["offers-pending", base] });
      toast.success(
        "Offer proposed. A Branch Manager approves before anyone contacts the customer.",
      );
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="mt-3 rounded-md border border-border bg-card p-3" data-testid="offers-block">
      <div className="eyebrow">Suggested offers</div>
      {offers.length > 0 && (
        <ul className="mt-1 divide-y divide-border">
          {offers.map((o, i) => (
            <li
              key={o.product}
              className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2 text-[13px]"
            >
              <div className="min-w-[220px] flex-1">
                <div className="font-medium">
                  {i === 0 ? "Best fit: " : ""}
                  {o.display_name}
                </div>
                <div className="text-muted-foreground">{o.reason}</div>
                {q.data!.estimated_revenue_usd !== null && (
                  <div className="text-[12px] text-muted-foreground">
                    At stake: {usd(q.data!.estimated_revenue_usd)} a year in estimated fee revenue
                    from this customer.
                  </div>
                )}
              </div>
              <div className="flex flex-col items-end gap-1">
                {o.status ? (
                  <span
                    className="rounded bg-muted px-2 py-0.5 text-[12px]"
                    data-testid="offer-status"
                  >
                    {STATUS[o.status]}
                    {o.status === "declined" && o.review_reason ? `: ${o.review_reason}` : ""}
                  </span>
                ) : null}
                {o.status === "approved" && <OfferDraft pid={pid} product={o.product} />}
                {(!o.status || o.status === "declined") && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy === o.product}
                    onClick={() => propose(o.product)}
                  >
                    Propose offer
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {blocked.length > 0 && (
        <ul className="mt-2 space-y-1 text-[13px]" data-testid="offers-blocked">
          {blocked.map((o) => (
            <li key={o.product} className="text-muted-foreground">
              <b>{o.display_name}</b> would fit ({o.would_fit}) but is on hold. {o.reason}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[11px] text-muted-foreground">
        {q.data.note} Once approved, use “Draft message” in the Contact section to write the
        WhatsApp message; you press Send.
      </p>
    </div>
  );
}

// --------------------------------------------------------------------------------------- Branch Manager
interface Pending {
  id: string;
  pid: string;
  product: string;
  display_name: string;
  reason: string;
  proposed_by: { name: string };
  proposed_at: string;
  person: { display_name?: string | null } | null;
  estimated_revenue_usd: number | null;
  own: boolean;
}
export function ProductOffersPending({ open }: { open: (pid: string) => void }) {
  const base = useBase();
  const qc = useQueryClient();
  const q = useGet<{ rows: Pending[]; note: string }>(
    ["offers-pending", base],
    `${base}/offers?view=pending`,
  );
  const act = async (id: string, decision: "approve" | "decline") => {
    const reason =
      window.prompt(
        decision === "approve" ? "Why approve this offer? (optional)" : "Why decline this offer?",
      ) ?? null;
    if (reason === null || (decision === "decline" && !reason.trim())) return;
    try {
      await send(`${base}/offers/${encodeURIComponent(id)}/review`, { decision, reason });
      await qc.invalidateQueries({ queryKey: ["offers-pending", base] });
      await qc.invalidateQueries({ queryKey: ["offers"] });
      toast.success(decision === "approve" ? "Offer approved" : "Offer declined");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <Panel
      title="Product offers waiting for your approval"
      sub="A Relationship Manager suggested each offer. Approve or decline; nobody approves their own."
    >
      {!q.data ? (
        <p className="text-[13px] text-muted-foreground">Loading…</p>
      ) : q.data.rows.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No product offers are waiting.</p>
      ) : (
        <ul className="divide-y divide-border" data-testid="product-pending">
          {q.data.rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]">
              <button
                type="button"
                className="font-medium hover:underline"
                onClick={() => open(r.pid)}
              >
                {r.person?.display_name ?? r.pid}
              </button>
              <span className="font-medium">{r.display_name}</span>
              <span className="text-muted-foreground">{r.reason}</span>
              <span className="text-muted-foreground">
                by {r.proposed_by.name}
                {r.estimated_revenue_usd !== null
                  ? ` · ${usd(r.estimated_revenue_usd)} a year at stake`
                  : ""}
              </span>
              <span className="ml-auto flex gap-2">
                <Button size="sm" disabled={r.own} onClick={() => act(r.id, "approve")}>
                  Approve
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={r.own}
                  onClick={() => act(r.id, "decline")}
                >
                  Decline
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function TeamPanel() {
  const base = useBase();
  const q = useGet<{
    rows: { officer: string; worklist: number; contacts_logged: number | null }[];
    note: string;
  }>(["team", base], `${base}/offers?view=team`);
  if (!q.data || q.data.rows.length === 0) return null;
  return (
    <Panel
      title="Your team"
      sub="Worklist size and contacts logged for each relationship manager in the branch."
    >
      <table className="w-full text-[13px]" data-testid="team-table">
        <thead>
          <tr className="border-b border-border text-left">
            <th className="eyebrow py-2 pr-3">Relationship manager</th>
            <th className="eyebrow py-2 pr-3 text-right">Customers to contact</th>
            <th className="eyebrow py-2 text-right">Contacts logged</th>
          </tr>
        </thead>
        <tbody>
          {q.data.rows.map((r) => (
            <tr key={r.officer} className="border-b border-border/60">
              <td className="py-1.5 pr-3">{r.officer}</td>
              <td className="py-1.5 pr-3 text-right tnum">{r.worklist.toLocaleString("en-US")}</td>
              <td className="py-1.5 text-right tnum">{r.contacts_logged ?? "not linked"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[12px] text-muted-foreground">{q.data.note}</p>
    </Panel>
  );
}

// ----------------------------------------------------------------------------------------- Marketing Head
interface ProductRow {
  product: string;
  display_name: string;
  fit: { value: number | null; suppressed: boolean };
  revenue_usd: number | null;
  top_segment: string | null;
}
export function ProductView() {
  const base = useBase();
  const qc = useQueryClient();
  const q = useGet<{ rows: ProductRow[]; note: string; assessed: Record<string, boolean> }>(
    ["offers-products", base],
    `${base}/offers?view=products`,
  );
  const [busy, setBusy] = useState("");
  const campaign = async (r: ProductRow) => {
    setBusy(r.product);
    try {
      await send(`${base}/campaigns`, {
        name: `${r.display_name.split(/[,;/]/)[0]!.trim()} leads`.slice(0, 80),
        note: "Customers whose profile fits this product. Suggested only: propose it, and a Branch Manager approves before you contact anyone.",
        criteria: { product: r.product },
      });
      await qc.invalidateQueries({ queryKey: ["campaigns"] });
      toast.success(
        "Campaign created. Relationship Managers see their matching customers as leads.",
      );
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  if (q.isError || !q.data) return null;
  return (
    <Panel
      title="Products: who fits"
      sub="How many customers fit each product, the estimated yearly fee revenue they bring today, and where they sit."
    >
      <div className="overflow-x-auto">
        <table className="w-full text-[13px] tnum" data-testid="product-table">
          <thead>
            <tr className="border-b border-border text-left">
              <th className="eyebrow py-2 pr-3">Product</th>
              <th className="eyebrow py-2 pr-3 text-right">Customers who fit</th>
              <th className="eyebrow py-2 pr-3 text-right">Their fee revenue a year</th>
              <th className="eyebrow py-2 pr-3">Main segment</th>
              <th className="eyebrow py-2" />
            </tr>
          </thead>
          <tbody>
            {q.data.rows.map((r) => (
              <tr key={r.product} className="border-b border-border/60">
                <td className="py-1.5 pr-3">{r.display_name}</td>
                <td className="py-1.5 pr-3 text-right">{r.fit.suppressed ? "<10" : r.fit.value}</td>
                <td className="py-1.5 pr-3 text-right">
                  {r.revenue_usd === null ? "—" : usd(r.revenue_usd)}
                </td>
                <td className="py-1.5 pr-3">{r.top_segment ?? "—"}</td>
                <td className="py-1.5 text-right">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={r.fit.suppressed || busy === r.product}
                    onClick={() => campaign(r)}
                  >
                    Make a campaign
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[12px] text-muted-foreground">
        {q.data.note} {REVENUE_LABEL} Some rules need data the dataset may not have (balances,
        regular income):{" "}
        {Object.entries(q.data.assessed)
          .filter(([, v]) => !v)
          .map(([k]) => k)
          .join(", ") || "all checked"}
        .
      </p>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------- IT catalogue
interface Entry {
  name: string;
  display_name: string;
  description: string;
  source_url: string | null;
  active: boolean;
  segments: string[] | null;
  credit: boolean;
  related: string | null;
  rule: { kind: string; params: Record<string, string | number | string[]> };
}
interface DefsApi {
  effective: {
    products: {
      note: string;
      assumptions: string[];
      settings: Record<string, string | number | string[]>;
      catalogue: Entry[];
    };
  };
}
export function CatalogueEditor() {
  const qc = useQueryClient();
  const q = useGet<DefsApi>(["definitions"], "/api/v1/definitions");
  const [rows, setRows] = useState<Entry[]>([]);
  const [set, setSet] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    const p = q.data.effective.products;
    setRows(p.catalogue);
    setSet(
      Object.fromEntries(
        Object.entries(p.settings).map(([k, v]) => [
          k,
          Array.isArray(v) ? v.join(", ") : String(v),
        ]),
      ),
    );
  }, [q.data]);
  if (!q.data) return null;
  const P = q.data.effective.products;
  const up = (i: number, p: Partial<Entry>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const cell = "h-8 w-full rounded-md border border-input bg-card px-2 text-[13px]";
  const save = async () => {
    const settings: Record<string, string | number | string[]> = {};
    for (const [k, v] of Object.entries(set)) {
      const orig = P.settings[k];
      settings[k] = Array.isArray(orig)
        ? v
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean)
        : typeof orig === "number"
          ? Number(v)
          : v;
    }
    setBusy(true);
    try {
      await send("/api/v1/definitions", { products: { catalogue: rows, settings } }, "PUT");
      await qc.invalidateQueries({ queryKey: ["definitions"] });
      toast.success(
        "Saved. Names, descriptions and on/off apply now; rule settings apply at the next engine build.",
      );
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Product catalogue" sub={P.note}>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]" data-testid="catalogue-table">
          <thead>
            <tr className="border-b border-border text-left">
              <th className="eyebrow py-2 pr-2">In the data</th>
              <th className="eyebrow py-2 pr-2">BancABC name</th>
              <th className="eyebrow py-2 pr-2">Description</th>
              <th className="eyebrow py-2 pr-2">Source link</th>
              <th className="eyebrow py-2 pr-2">Segments</th>
              <th className="eyebrow py-2 pr-2">Fit rule</th>
              <th className="eyebrow py-2">On</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.name} className="border-b border-border/60 align-top">
                <td className="py-1.5 pr-2 font-medium">{r.name}</td>
                <td className="py-1.5 pr-2">
                  <input
                    className={cell}
                    value={r.display_name}
                    onChange={(e) => up(i, { display_name: e.target.value })}
                  />
                </td>
                <td className="py-1.5 pr-2">
                  <input
                    className={cell}
                    value={r.description}
                    onChange={(e) => up(i, { description: e.target.value })}
                  />
                </td>
                <td className="py-1.5 pr-2">
                  <input
                    className={cell}
                    placeholder="https://…"
                    value={r.source_url ?? ""}
                    onChange={(e) => up(i, { source_url: e.target.value.trim() || null })}
                  />
                </td>
                <td className="py-1.5 pr-2">
                  <input
                    className={cell}
                    placeholder="all"
                    value={(r.segments ?? []).join(", ")}
                    onChange={(e) =>
                      up(i, {
                        segments: e.target.value.trim()
                          ? e.target.value
                              .split(",")
                              .map((x) => x.trim())
                              .filter(Boolean)
                          : null,
                      })
                    }
                  />
                </td>
                <td className="py-1.5 pr-2 text-muted-foreground">
                  {r.rule.kind.replace(/_/g, " ")}
                  {r.credit ? " (credit)" : ""}
                </td>
                <td className="py-1.5">
                  <input
                    type="checkbox"
                    aria-label={`${r.name} on`}
                    checked={r.active}
                    onChange={(e) => up(i, { active: e.target.checked })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(set).map(([k, v]) => (
          <label key={k} className="flex flex-col gap-1 text-[12px]">
            <span>
              {k.replace(/_/g, " ")}
              {P.assumptions.includes(k) ? " (assumption: please confirm)" : ""}
            </span>
            <input
              className={cell}
              value={v}
              onChange={(e) => setSet({ ...set, [k]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="mt-3">
        <Button size="sm" disabled={busy} onClick={save}>
          Save catalogue
        </Button>
      </div>
    </Panel>
  );
}

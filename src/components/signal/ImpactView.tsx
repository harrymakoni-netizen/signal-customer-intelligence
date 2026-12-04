import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useMe } from "@/lib/signal/api-client";
import { fmtIso } from "@/lib/signal/data";
import { usd } from "@/lib/signal/labels";
import { useSignal } from "@/lib/signal/store";
import { ContactSummary, WinBackPanel } from "./FollowUps";
import { PageHead, Panel, selectCls } from "./bits";

interface RevenueImpact {
  meta: { engineering_test_only: boolean };
  totals: { revenue_at_risk_usd: { value: number | null; suppressed: boolean } };
}
interface MerchantApi {
  available: boolean;
  gap_days: number;
  merchants: {
    id: string;
    label: string;
    customers: { pid: string; display_name: string | null; last_purchase: string; purchases: number }[];
  }[];
}

async function get<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) throw new Error("The figures are unavailable for this selection.");
  return response.json() as Promise<T>;
}

function MerchantCustomers({ base, onOpen }: { base: string; onOpen: (pid: string) => void }) {
  const [selected, select] = useState("");
  const q = useQuery({
    queryKey: ["merchant-customers", base],
    queryFn: () => get<MerchantApi>(`${base}/merchants`),
  });
  if (!q.data?.available) return null;
  const group = q.data.merchants.find((merchant) => merchant.id === selected) ?? q.data.merchants[0];
  if (!group) return null;
  return (
    <Panel title="Merchant customers" sub={`Synthetic wallet. These customers last bought from this merchant ${q.data.gap_days} or more days ago.`}>
      <label className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        Merchant
        <select className={selectCls} value={group.id} onChange={(e) => select(e.target.value)}>
          {q.data.merchants.map((merchant) => <option key={merchant.id} value={merchant.id}>{merchant.label}</option>)}
        </select>
      </label>
      <ul className="divide-y divide-border text-sm">
        {group.customers.slice(0, 20).map((customer) => (
          <li key={customer.pid} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <button type="button" className="font-medium text-primary underline" onClick={() => onOpen(customer.pid)}>
              {customer.display_name ?? customer.pid}
            </button>
            <span>Last purchase {fmtIso(customer.last_purchase)}</span>
          </li>
        ))}
        {group.customers.length === 0 && <li className="py-2">No customers in your scope meet this criterion.</li>}
      </ul>
    </Panel>
  );
}

export function ImpactView() {
  const { s, set } = useSignal();
  const role = useMe().data?.user.role;
  const staff = role === "rm" || role === "supervisor";
  const base = `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}`;
  const q = useQuery({
    queryKey: ["scenario-impact", base],
    queryFn: () => get<RevenueImpact>(`${base}/revenue`),
  });
  if (q.isError) return <p role="status">{q.error.message}</p>;
  if (!q.data) return <p role="status">Loading scenario figures…</p>;
  if (!q.data.meta.engineering_test_only)
    return <p role="status">Impact scenarios are available for synthetic datasets.</p>;
  const revenue = q.data.totals.revenue_at_risk_usd;
  const open = (pid: string) => set({ tab: "profile", profilePid: pid, profileBack: "impact", profileList: [] });
  return (
    <div className="space-y-5">
      <PageHead num="Simulated" title="Impact" sub={`Simulated results from synthetic data as of ${fmtIso(s.asOf)}.`} />
      <Panel title="Estimated yearly fee revenue at risk">
        <p className="text-3xl font-semibold">{revenue?.value == null ? "Unavailable" : usd(revenue.value)}</p>
        <p className="mt-2 text-sm text-muted-foreground">Wallet-wide estimate from the engine.</p>
      </Panel>
      {staff ? <WinBackPanel onOpen={open} /> : <ContactSummary />}
      {staff && <MerchantCustomers base={base} onOpen={open} />}
    </div>
  );
}

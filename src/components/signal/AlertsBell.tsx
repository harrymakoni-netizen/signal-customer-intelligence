// Alerts bell: what a Relationship or Branch Manager should look at today, within their own portfolio or branch.
// Three groups (close to dormancy, new since the last update, open complaints on high-value customers); each
// customer opens their profile. "Mark all as read" clears the badge until the next scoring date.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck } from "lucide-react";
import { useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { send, useMe } from "@/lib/signal/api-client";
import { usd } from "@/lib/signal/labels";
import { useSignal } from "@/lib/signal/store";
import { cn } from "@/lib/utils";

interface InboxApi {
  as_of: string;
  total: number;
  unread: number;
  groups: {
    id: string;
    title: string;
    help: string;
    money: string;
    count: number;
    items: {
      pid: string;
      name: string | null;
      detail: string;
      revenue_usd: number | null;
      new_today?: boolean;
    }[];
  }[];
}
const TONE: Record<string, string> = {
  close: "bg-destructive",
  new: "bg-gold",
  complaints: "bg-primary",
};

export function AlertsBell() {
  const role = useMe().data?.user.role;
  const { s, set } = useSignal();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const base = `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}/inbox`;
  const staff = role === "rm" || role === "supervisor";
  const q = useQuery({
    queryKey: ["inbox", base, role],
    enabled: staff,
    queryFn: async () => {
      const r = await fetch(base, { credentials: "same-origin" });
      if (!r.ok) throw new Error(`failed (${r.status})`);
      return (await r.json()) as InboxApi;
    },
  });
  const read = useMutation({
    mutationFn: () => send(`${base}/read`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["inbox"] }),
  });
  if (!staff) return null;
  const unread = q.data?.unread ?? 0;
  const openProfile = (pid: string) => {
    setOpen(false);
    set({ tab: "profile", profilePid: pid, profileBack: "home", drawer: false });
    window.scrollTo({ top: 0 });
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={unread ? `Alerts: ${unread} unread` : "Alerts"}
          data-testid="alerts-bell"
          className="relative inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-secondary-foreground hover:bg-accent"
        >
          <Bell className="size-[18px]" />
          {unread > 0 && (
            <span
              data-testid="alerts-badge"
              className="absolute -top-1.5 -right-1.5 min-w-5 rounded-full bg-destructive px-1.5 text-center text-[11px] leading-5 font-semibold text-white"
            >
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(420px,calc(100vw-24px))] rounded-xl p-0"
        data-testid="alerts-panel"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <div className="text-[15px] font-semibold">Alerts</div>
            <div className="text-[12px] text-muted-foreground">
              {q.data
                ? `${q.data.total.toLocaleString("en-US")} customers need attention`
                : "Loading…"}
            </div>
          </div>
          {unread > 0 && (
            <button
              type="button"
              onClick={() => read.mutate()}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-primary hover:bg-accent"
            >
              <CheckCheck className="size-4" /> Mark all as read
            </button>
          )}
        </div>
        <div className="max-h-[65vh] overflow-y-auto">
          {q.isError && (
            <p className="px-4 py-3 text-[13px] text-muted-foreground">
              Alerts are not available for this data.
            </p>
          )}
          {q.data?.groups.map((g) => (
            <section key={g.id} className="border-b border-border/70 px-4 py-3 last:border-0">
              <div className="mb-1.5 flex items-center gap-2">
                <span className={cn("size-2 rounded-full", TONE[g.id] ?? "bg-muted")} />
                <span className="text-[13px] font-semibold">{g.title}</span>
                <span className="ml-auto rounded-full bg-muted px-2 text-[12px] font-medium tnum">
                  {g.count.toLocaleString("en-US")}
                </span>
              </div>
              <p className="mb-1.5 text-[11px] text-muted-foreground">{g.help}</p>
              {g.items.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">None right now.</p>
              ) : (
                <ul className="space-y-0.5">
                  {g.items.map((it) => (
                    <li key={it.pid}>
                      <button
                        type="button"
                        onClick={() => openProfile(it.pid)}
                        className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-accent"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium">
                            {it.name ?? it.pid}
                            {it.new_today && (
                              <span className="ml-2 rounded bg-gold-soft px-1.5 py-0.5 text-[11px] text-gold-ink">
                                New today
                              </span>
                            )}
                          </span>
                          <span className="block truncate text-[12px] text-muted-foreground">
                            {it.detail}
                          </span>
                        </span>
                        <span className="text-[12px] whitespace-nowrap text-muted-foreground tnum">
                          {usd(it.revenue_usd)} {g.money}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {g.count > g.items.length && (
                <p className="mt-1 px-2 text-[11px] text-muted-foreground">
                  and {(g.count - g.items.length).toLocaleString("en-US")} more on your home screen
                </p>
              )}
            </section>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

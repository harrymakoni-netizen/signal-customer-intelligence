// Login page, the signed-in user menu, and the supervisor/admin screens (audit log, users).
// The server enforces every role; the UI only mirrors it and explains disabled actions.
import { useEffect, useState, type ReactNode } from "react";
import { Database, Download, LogOut, ScrollText, Upload, Users } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  SESSION_ENDED,
  send,
  endSession,
  useAuditLog,
  useLogin,
  useLogout,
  useMe,
  useUserAdmin,
  useUsers,
  type Role,
} from "@/lib/signal/api-client";
import { useQueryClient } from "@tanstack/react-query";
import { useSignal } from "@/lib/signal/store";
import { PageHead, Panel } from "./bits";
import { UploadWizard } from "./UploadWizard";

const ROLE_NAME: Record<Role, string> = {
  viewer: "Viewer",
  rm: "Relationship manager",
  supervisor: "Supervisor",
  admin: "Administrator",
};
const input = "h-10 w-full rounded-md border border-input bg-card px-3 text-[14px]";
const selectCls = "h-9 rounded-md border border-input bg-card px-2.5 text-[14px]";

export function LoginPage() {
  const login = useLogin();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    login.mutate({ username: username.trim(), password }, { onSettled: () => setPassword("") });
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-navy px-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-xl bg-card p-8 shadow-xl"
        aria-label="Sign in"
      >
        <div className="mb-6 flex items-center justify-between gap-4">
          <img
            src="/brand/SIGNAL_Logo.svg"
            alt="SIGNAL — Adaptive Customer Intelligence"
            className="w-[170px]"
          />
          <img src="/brand/bancabc-symbol.png" alt="BancABC" className="size-14 shrink-0" />
        </div>
        <h1 className="text-[20px] font-semibold text-foreground">Sign in</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Authorised users only. Competition data is pseudonymised.
        </p>
        <label className="mt-5 block">
          <span className="eyebrow">Username</span>
          <input
            className={input}
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </label>
        <label className="mt-3 block">
          <span className="eyebrow">Password</span>
          <input
            className={input}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {login.error && (
          <p role="alert" className="mt-3 text-[13px] text-destructive">
            {login.error.message}
          </p>
        )}
        <Button type="submit" className="mt-5 w-full" disabled={login.isPending}>
          {login.isPending ? "Signing in…" : "Sign in"}
        </Button>
        <p className="mt-6 text-center text-[11px] text-muted-foreground">
          SIGNAL by Team OutlierX for BancABC
        </p>
      </form>
    </div>
  );
}

/** First-run administrator setup, opened from the one-time link in the server log. */
export function SetupPage({ token, onDone }: { token: string; onDone: () => void }) {
  const [name, setName] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 12) return setErr("Passwords need at least 12 characters.");
    if (pw !== pw2) return setErr("The passwords do not match.");
    setBusy(true);
    try {
      await send("/api/v1/auth/setup", { token, password: pw, display_name: name.trim() });
      window.history.replaceState(null, "", "/");
      toast.success("Administrator created. Sign in with the new password.");
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
      setPw("");
      setPw2("");
    }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-navy px-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-xl bg-card p-8 shadow-xl"
        aria-label="First-run setup"
      >
        <div className="mb-6 flex items-center justify-between gap-4">
          <img
            src="/brand/SIGNAL_Logo.svg"
            alt="SIGNAL — Adaptive Customer Intelligence"
            className="w-[170px]"
          />
          <img src="/brand/bancabc-symbol.png" alt="BancABC" className="size-14 shrink-0" />
        </div>
        <h1 className="text-[20px] font-semibold text-foreground">Set up the administrator</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          This one-time link sets the password for the administrator named in
          SIGNAL_BOOTSTRAP_ADMIN.
        </p>
        <label className="mt-5 block">
          <span className="eyebrow">Display name</span>
          <input
            className={input}
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </label>
        <label className="mt-3 block">
          <span className="eyebrow">Password (12+ characters)</span>
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            required
          />
        </label>
        <label className="mt-3 block">
          <span className="eyebrow">Repeat password</span>
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
            required
          />
        </label>
        {err && (
          <p role="alert" className="mt-3 text-[13px] text-destructive">
            {err}
          </p>
        )}
        <Button type="submit" className="mt-5 w-full" disabled={busy}>
          {busy ? "Saving…" : "Create administrator"}
        </Button>
      </form>
    </div>
  );
}

/** Shows the login page until a session exists; returns to it when the session ends (401). */
export function AuthGate({ children }: { children: ReactNode }) {
  const me = useMe();
  const qc = useQueryClient();
  const [setupDone, setSetupDone] = useState(false);
  useEffect(() => {
    const onEnd = () => endSession(qc);
    window.addEventListener(SESSION_ENDED, onEnd);
    return () => window.removeEventListener(SESSION_ENDED, onEnd);
  }, [qc]);
  if (me.isLoading)
    return (
      <div className="flex min-h-screen items-center justify-center text-[14px] text-muted-foreground">
        Loading…
      </div>
    );
  if (!me.data) {
    const token =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("setup")
        : null;
    if (token && !setupDone) return <SetupPage token={token} onDone={() => setSetupDone(true)} />;
    return <LoginPage />;
  }
  return <>{children}</>;
}

export function UserMenu() {
  const me = useMe().data;
  const logout = useLogout();
  const { s, set } = useSignal();
  if (!me) return null;
  const role = me.user.role;
  return (
    <div className="flex items-center gap-2">
      {role !== "admin" && (
        <Button
          variant={s.tab === "intake" ? "secondary" : "ghost"}
          size="sm"
          aria-label="Data intake"
          title="Data intake"
          onClick={() => set({ tab: s.tab === "intake" ? "audit" : "intake" })}
        >
          <Database className="size-4" />
          <span className="hidden 2xl:inline">Data intake</span>
        </Button>
      )}
      {role === "supervisor" && (
        <Button
          variant={s.tab === "upload" ? "secondary" : "ghost"}
          size="sm"
          aria-label="Upload dataset"
          title="Upload dataset"
          onClick={() => set({ tab: s.tab === "upload" ? "audit" : "upload" })}
        >
          <Upload className="size-4" />
          <span className="hidden 2xl:inline">Upload</span>
        </Button>
      )}
      {role === "supervisor" && (
        <Button
          variant={s.tab === "auditlog" ? "secondary" : "ghost"}
          size="sm"
          aria-label="Audit log"
          title="Audit log"
          onClick={() => set({ tab: s.tab === "auditlog" ? "audit" : "auditlog" })}
        >
          <ScrollText className="size-4" />
          <span className="hidden 2xl:inline">Audit log</span>
        </Button>
      )}
      <div className="whitespace-nowrap text-right leading-tight" data-testid="user-menu">
        <div className="text-[13px] font-medium text-foreground">{me.user.display_name}</div>
        <div className="text-[11px] text-muted-foreground">{ROLE_NAME[role]}</div>
      </div>
      <Button variant="outline" size="sm" onClick={() => logout.mutate()} aria-label="Sign out">
        <LogOut className="size-4" /> Sign out
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------------- audit log

const EVENTS = [
  "login_success",
  "login_failure",
  "login_rate_limited",
  "lockout",
  "logout",
  "decision_created",
  "sell_proposal",
  "sell_approved",
  "sell_rejected",
  "user_created",
  "user_deactivated",
  "user_reactivated",
  "user_password_reset",
];

export function AuditLogView() {
  const [event, setEvent] = useState("");
  const [username, setUsername] = useState("");
  const { data, isLoading } = useAuditLog({ event, username: username.trim(), limit: 1000 });
  const rows = data?.events ?? [];
  return (
    <div className="space-y-6">
      <PageHead
        num="Supervisor"
        title="Audit log"
        sub="Append-only record of sign-ins, decisions, Sell proposals and approvals, and user changes. IP addresses are stored only as salted hashes."
      />
      <Panel
        title="Events"
        sub={`${rows.length} most recent matching events`}
        right={
          <a
            href="/api/v1/audit-log/export.csv"
            download
            className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent"
          >
            <Download className="size-4" /> Export CSV
          </a>
        }
      >
        <div className="mb-4 flex flex-wrap gap-4">
          <label className="flex flex-col gap-1">
            <span className="eyebrow">Event</span>
            <select
              className={selectCls}
              value={event}
              onChange={(e) => setEvent(e.target.value)}
              aria-label="Event type"
            >
              <option value="">All</option>
              {EVENTS.map((e) => (
                <option key={e} value={e}>
                  {e.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="eyebrow">User</span>
            <input
              className="h-9 w-48 rounded-md border border-input bg-card px-2.5 text-[14px]"
              value={username}
              maxLength={64}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="username"
              aria-label="Filter by username"
            />
          </label>
        </div>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-border text-left">
                  {["Time (UTC)", "User", "Role", "Event", "Customer", "Details"].map((h) => (
                    <th key={h} className="eyebrow py-2 pr-3">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} className="border-b border-border/70 last:border-0">
                    <td className="py-1.5 pr-3 tnum text-muted-foreground">
                      {e.ts.replace("T", " ").slice(0, 19)}
                    </td>
                    <td className="py-1.5 pr-3">{e.username ?? "—"}</td>
                    <td className="py-1.5 pr-3">{e.role ?? "—"}</td>
                    <td className="py-1.5 pr-3 font-medium">{e.event.replace(/_/g, " ")}</td>
                    <td className="py-1.5 pr-3 tnum">{e.pid ?? "—"}</td>
                    <td className="py-1.5 pr-3 font-mono text-[11px] text-muted-foreground">
                      {e.details}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-[14px] text-muted-foreground">
            {isLoading ? "Loading…" : "No matching events."}
          </p>
        )}
      </Panel>
    </div>
  );
}

// -------------------------------------------------------------------------------------- users

export function UsersView() {
  const me = useMe().data;
  const { data } = useUsers();
  const admin = useUserAdmin();
  const [form, setForm] = useState({ username: "", display_name: "", role: "rm" as Role });
  const [shown, setShown] = useState<{ username: string; password: string } | null>(null);
  const readOnly = data?.users_source === "env";
  const create = (e: React.FormEvent) => {
    e.preventDefault();
    admin.create.mutate(form, {
      onSuccess: (r) => {
        if (r.generated_password)
          setShown({ username: r.user.username, password: r.generated_password });
        setForm({ username: "", display_name: "", role: "rm" });
      },
      onError: (err) => toast.error(err.message),
    });
  };
  return (
    <div className="space-y-6">
      <PageHead
        num="Administrator"
        title="Users"
        sub="Create, deactivate and reset accounts. Administrators manage users only; they cannot see customer data or record decisions."
      />
      {readOnly && (
        <p role="status" className="rounded-md bg-muted px-4 py-2.5 text-[14px]">
          Users come from the SIGNAL_USERS environment variable and are read-only here. Change them
          with `npm run user:add` and `npm run user:export-env`.
        </p>
      )}
      {shown && (
        <div
          role="alert"
          className="rounded-lg border border-warning bg-warning-soft px-4 py-3 text-[14px]"
        >
          Password for <b>{shown.username}</b> (shown once; give it to the user securely):{" "}
          <code className="rounded bg-card px-1.5 py-0.5 font-mono">{shown.password}</code>{" "}
          <Button variant="ghost" size="sm" onClick={() => setShown(null)}>
            Hide
          </Button>
        </div>
      )}
      {!readOnly && (
        <Panel title="New user" sub="A strong password is generated and shown once.">
          <form onSubmit={create} className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              <span className="eyebrow">Username</span>
              <input
                className="h-9 w-44 rounded-md border border-input bg-card px-2.5 text-[14px]"
                value={form.username}
                pattern="[a-z0-9._-]{3,64}"
                title="3-64 characters: a-z 0-9 . _ -"
                onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })}
                required
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="eyebrow">Display name</span>
              <input
                className="h-9 w-56 rounded-md border border-input bg-card px-2.5 text-[14px]"
                value={form.display_name}
                maxLength={100}
                onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                required
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="eyebrow">Role</span>
              <select
                className={selectCls}
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
              >
                {(Object.keys(ROLE_NAME) as Role[]).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_NAME[r]}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" disabled={admin.create.isPending}>
              <Users className="size-4" /> Create
            </Button>
          </form>
        </Panel>
      )}
      <Panel title="Accounts">
        <table className="w-full text-[14px]">
          <thead>
            <tr className="border-b border-border text-left">
              {["Username", "Name", "Role", "Status", ""].map((h) => (
                <th key={h} className="eyebrow py-2 pr-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(data?.users ?? []).map((u) => (
              <tr key={u.id} className="border-b border-border/70 last:border-0">
                <td className="py-2 pr-3 font-medium">{u.username}</td>
                <td className="py-2 pr-3">{u.display_name}</td>
                <td className="py-2 pr-3">{ROLE_NAME[u.role]}</td>
                <td className="py-2 pr-3">{u.active ? "Active" : "Deactivated"}</td>
                <td className="py-2 pr-3 text-right">
                  {!readOnly && (
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={u.id === me?.user.id}
                        title={
                          u.id === me?.user.id
                            ? "You cannot deactivate your own account"
                            : undefined
                        }
                        onClick={() => admin.setActive.mutate({ id: u.id, active: !u.active })}
                      >
                        {u.active ? "Deactivate" : "Reactivate"}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          admin.reset.mutate(u.id, {
                            onSuccess: (r) =>
                              r.generated_password &&
                              setShown({ username: u.username, password: r.generated_password }),
                          })
                        }
                      >
                        Reset password
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}

/** Admin users get a minimal shell: user management and dataset upload, no customer data. */
export function AdminShell() {
  const [view, setView] = useState<"users" | "upload">("users");
  return (
    <div className="min-h-screen">
      <header className="flex h-14 items-center gap-4 border-b border-border bg-navy px-8">
        <img src="/brand/SIGNAL_Logo_White.svg" alt="SIGNAL" className="h-7" />
        <div className="ml-auto rounded-md bg-card px-3 py-1">
          <UserMenu />
        </div>
      </header>
      <main className="mx-auto max-w-[1100px] px-8 py-8">
        <div
          role="tablist"
          aria-label="Administration"
          className="mb-6 flex gap-6 border-b border-border"
        >
          {(
            [
              ["users", "Users"],
              ["upload", "Upload dataset"],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={
                view === v
                  ? "-mb-px border-b-2 border-primary py-2 text-[14px] font-medium text-primary"
                  : "-mb-px border-b-2 border-transparent py-2 text-[14px] text-muted-foreground"
              }
            >
              {l}
            </button>
          ))}
        </div>
        {view === "users" ? <UsersView /> : <UploadWizard />}
      </main>
    </div>
  );
}

// D2 · Upload data: 5 steps (upload → map columns → map codes → validate → build and open).
// Administrators and supervisors; the server checks the role, the files and every step, and audits them.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { send, useMe } from "@/lib/signal/api-client";
import { fmt } from "@/lib/signal/data";
import { useSignal } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { PageHead, Panel } from "./bits";

interface Column {
  name: string;
  type: string;
  distinct: number;
  id_like: boolean;
  samples: string[];
  values?: Record<string, number>;
}
interface Profile {
  files: {
    file: string;
    level: string;
    rows: number;
    columns: Column[];
    suggested: Record<string, string>;
  }[];
  date: {
    column: string | null;
    format: string | null;
    preview: { raw: string; parsed: string }[];
  };
  required: string[];
  canonical: Record<string, { level: string; required: boolean; doc: string }>;
}
interface Upload {
  id: string;
  name: string;
  dataset: string;
  label: string;
  status: string;
  files: { role: string; original: string; bytes: number }[];
  raw_deleted: boolean;
  validation?: {
    status: string;
    errors: string[];
    warnings: string[];
    rows?: number;
    customers?: number;
  };
  capabilities?: Record<string, { enabled: boolean; detail: string }>;
  job?: {
    step: string;
    steps: string[];
    started_at: string;
    finished_at?: string;
    error?: string;
    warning?: string;
  };
}
interface ListApi {
  capability: { enabled: boolean; reason: string };
  max_mb: number;
  uploads: Upload[];
}

/** Date fields besides txn_date: a CSV reads them as text, so each needs a format (blank: SIGNAL detects it). */
const OTHER_DATE_FIELDS = ["fx_rate_date", "txn_ts", "onboarding_date"];
const STEPS = ["Upload", "Map columns", "Map codes", "Validate", "Build and open"];
const CODE_GROUPS: { key: string; label: string; field: string }[] = [
  { key: "activity_types", label: "Customer-initiated activity", field: "txn_type" },
  { key: "bank_initiated_types", label: "Bank-initiated (excluded)", field: "txn_type" },
  { key: "audit_types", label: "Counted in the currency audit", field: "txn_type" },
  { key: "completed_statuses", label: "Completed", field: "txn_status" },
  { key: "kyc_pass", label: "KYC passes", field: "kyc_status" },
  { key: "customer_status_pass", label: "Account status passes", field: "customer_status" },
  { key: "restricted", label: "Restricted (Investigate rule)", field: "customer_status" },
  { key: "credit_block_risk", label: "Blocks credit products", field: "risk_rating" },
  { key: "credit_codes", label: "Credit (adds to the balance)", field: "dr_cr" },
  { key: "debit_codes", label: "Debit (subtracts from the balance)", field: "dr_cr" },
];
const sel = "h-8 rounded-md border border-input bg-card px-2 text-[13px]";

function csrf() {
  const m = /(?:^|;\s*)signal_csrf=([^;]+)/.exec(document.cookie);
  return m ? decodeURIComponent(m[1]!) : "";
}

export function UploadWizard() {
  const role = useMe().data?.user.role;
  const qc = useQueryClient();
  const { set } = useSignal();
  const list = useQuery({
    queryKey: ["uploads"],
    queryFn: async () => {
      const r = await fetch("/api/v1/uploads", { credentials: "same-origin" });
      if (!r.ok) throw new Error(`uploads: ${r.status}`);
      return (await r.json()) as ListApi;
    },
    refetchInterval: (q) =>
      (q.state.data as ListApi | undefined)?.uploads.some((u) => u.status === "building")
        ? 1500
        : false,
  });
  const [current, setCurrent] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [tx, setTx] = useState<File | null>(null);
  const [cu, setCu] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [cmap, setCmap] = useState<Record<string, string>>({});
  const [join, setJoin] = useState("");
  const [dateFmt, setDateFmt] = useState("");
  const [dateFmts, setDateFmts] = useState<Record<string, string>>({});
  const [fxDir, setFxDir] = useState("usd_per_native");
  const [sep, setSep] = useState(" | ");
  const [codes, setCodes] = useState<Record<string, string[]>>({});
  const [creditProducts, setCreditProducts] = useState<string[]>([]);
  const [discarded, setDiscarded] = useState<string[]>([]);
  const [result, setResult] = useState<{
    validation: Upload["validation"];
    capabilities: Upload["capabilities"] | null;
    blocked: boolean;
  } | null>(null);
  const up = list.data?.uploads.find((u) => u.id === current);

  useEffect(() => {
    if (up?.status === "built" && step === 4) void qc.invalidateQueries({ queryKey: ["index"] });
  }, [up?.status, step, qc]);

  const fail = (e: unknown) => toast.error((e as Error).message);
  const refresh = () => qc.invalidateQueries({ queryKey: ["uploads"] });

  async function doUpload() {
    setBusy(true);
    try {
      const { upload } = await send<{ upload: Upload }>("/api/v1/uploads", {
        name: name.trim().toLowerCase(),
      });
      for (const [r, f] of [
        ["transactions", tx],
        ["customers", cu],
      ] as const) {
        if (!f) continue;
        const res = await fetch(
          `/api/v1/uploads/${upload.id}/file?role=${r}&filename=${encodeURIComponent(f.name)}`,
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "x-csrf-token": csrf() },
            body: f, // streamed by the browser
          },
        );
        if (!res.ok)
          throw new Error(
            ((await res.json().catch(() => ({}))) as { error?: string }).error ??
              `upload failed (${res.status})`,
          );
      }
      const p = await send<{ profile: Profile }>(`/api/v1/uploads/${upload.id}/profile`);
      setCurrent(upload.id);
      setProfile(p.profile);
      setMap(p.profile.files[0]!.suggested);
      const cs = p.profile.files[1]?.suggested ?? {};
      setJoin(cs["customer_id"] ?? "");
      setCmap(Object.fromEntries(Object.entries(cs).filter(([k]) => k !== "customer_id")));
      setDateFmt(p.profile.date.format ?? "");
      setStep(1);
      void refresh();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const fieldValues = (field: string): Record<string, number> => {
    const col =
      profile?.files[0]!.columns.find((c) => c.name === map[field]) ??
      profile?.files[1]?.columns.find((c) => c.name === cmap[field]);
    return col?.values ?? {};
  };

  // products held: one cell can list several products, split by the separator
  const productList = (): string[] =>
    [
      ...new Set(
        Object.keys(fieldValues("products_held")).flatMap((cell) =>
          cell
            .split(sep)
            .map((x) => x.trim())
            .filter(Boolean),
        ),
      ),
    ].sort();

  async function doSpec() {
    setBusy(true);
    try {
      const tCols = Object.fromEntries(Object.entries(map).filter(([, v]) => v));
      const cCols = Object.fromEntries(Object.entries(cmap).filter(([, v]) => v));
      const vm: Record<string, string[]> = Object.fromEntries(
        CODE_GROUPS.map((g) => [g.key, codes[g.key] ?? []]),
      );
      const typeVals = Object.keys(fieldValues("txn_type"));
      const statusVals = Object.keys(fieldValues("txn_status"));
      const kycVals = Object.keys(fieldValues("kyc_status"));
      const custVals = Object.keys(fieldValues("customer_status"));
      const riskVals = Object.keys(fieldValues("risk_rating"));
      const body = {
        transaction_columns: tCols,
        customer_columns: cCols,
        ...(join ? { customer_join_column: join } : {}),
        date_formats: {
          ...(dateFmt ? { txn_date: dateFmt } : {}),
          ...Object.fromEntries(
            Object.entries(dateFmts).filter(([f, v]) => v.trim() && (map[f] || cmap[f])),
          ),
        },
        ...(tCols["fx_rate"] ? { fx_direction: fxDir } : {}),
        products_separator: sep,
        value_maps: {
          ...vm,
          other_statuses: statusVals.filter((v) => !vm["completed_statuses"]!.includes(v)),
          kyc_other: kycVals.filter((v) => !vm["kyc_pass"]!.includes(v)),
          customer_status_other: custVals.filter((v) => !vm["customer_status_pass"]!.includes(v)),
          risk_other: riskVals.filter((v) => !vm["credit_block_risk"]!.includes(v)),
          known_products: productList(),
          credit_products: creditProducts.filter((x) => productList().includes(x)),
          segment_restricted_products: {},
        },
      };
      void typeVals;
      const r = await send<{ discarded: string[] }>(`/api/v1/uploads/${current}/spec`, body);
      setDiscarded(r.discarded);
      setStep(3);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function doIngest(keepRaw: boolean) {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/uploads/${current}/ingest`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-csrf-token": csrf() },
        body: JSON.stringify({ keep_raw: keepRaw }),
      });
      const j = (await res.json()) as {
        error?: string;
        validation: Upload["validation"];
        capabilities: Upload["capabilities"] | null;
        blocked: boolean;
      };
      if (!res.ok && res.status !== 422) throw new Error(j.error ?? `failed (${res.status})`);
      setResult(j);
      void refresh();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const missingRequired = useMemo(
    () => (profile?.required ?? []).filter((f) => !map[f]),
    [profile, map],
  );

  if (!list.data) return <p className="text-[14px] text-muted-foreground">Loading…</p>;
  const cap = list.data.capability;
  return (
    <div className="space-y-6">
      <PageHead
        num="Data"
        title="Upload data"
        sub="Bring a transaction file from a wallet or bank: SIGNAL maps, validates, scores and shows it with no code changes. Unmapped columns are dropped at ingest; customer IDs are pseudonymised; the raw file is deleted after ingest unless an administrator keeps it."
      />
      {!cap.enabled ? (
        <p
          role="status"
          className="rounded-lg border border-border bg-muted px-4 py-3 text-[14px]"
          data-testid="upload-off"
        >
          {cap.reason}
        </p>
      ) : (
        <>
          <ol className="flex flex-wrap gap-2 text-[13px]" aria-label="Wizard steps">
            {STEPS.map((s, i) => (
              <li
                key={s}
                aria-current={step === i ? "step" : undefined}
                className={cn(
                  "rounded-md border px-3 py-1",
                  step === i
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border",
                )}
              >
                {i + 1}. {s}
              </li>
            ))}
          </ol>

          {step === 0 && (
            <Panel
              title="1 · Upload"
              sub={`CSV or parquet; transactions plus an optional customer table; up to ${fmt(list.data.max_mb)} MB per file.`}
            >
              <div className="space-y-4 text-[13px]">
                <label className="flex max-w-sm flex-col gap-1">
                  <span className="text-[14px] font-semibold">Dataset name</span>
                  <input
                    className="h-10 rounded-md border border-input bg-card px-2"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. branch_pilot"
                  />
                  <span className="text-muted-foreground">
                    3 to 40 characters: lowercase letters, digits and underscores only.
                  </span>
                </label>
                <div className="grid gap-3 md:grid-cols-2">
                  {(
                    [
                      ["Upload transactions file", "Required", "Transactions file", tx, setTx],
                      ["Upload customer file", "Optional", "Customer file", cu, setCu],
                    ] as const
                  ).map(([title, tag, aria, file, setFile]) => (
                    <label
                      key={aria}
                      className={cn(
                        "flex cursor-pointer flex-col gap-2 rounded-lg border-2 border-dashed px-4 py-3",
                        file ? "border-success bg-success-soft" : "border-primary/50 bg-primary/5",
                      )}
                    >
                      <span className="flex items-center gap-2 text-[14px] font-semibold">
                        {title}
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                          {tag}
                        </span>
                      </span>
                      <input
                        type="file"
                        accept=".csv,.parquet"
                        aria-label={aria}
                        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                      />
                      <span className="text-muted-foreground">
                        {file ? `Selected: ${file.name}` : "No file selected yet (CSV or parquet)"}
                      </span>
                    </label>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    disabled={busy || !tx || !/^[a-z0-9_]{3,40}$/.test(name.trim().toLowerCase())}
                    onClick={() => void doUpload()}
                  >
                    {busy ? "Uploading and profiling…" : "Upload and profile"}
                  </Button>
                  {!busy && !tx && (
                    <span className="font-medium text-warning">
                      Choose a transactions file to continue.
                    </span>
                  )}
                  {!busy && tx && !/^[a-z0-9_]{3,40}$/.test(name.trim().toLowerCase()) && (
                    <span className="font-medium text-warning">
                      Enter a valid dataset name to continue.
                    </span>
                  )}
                </div>
              </div>
            </Panel>
          )}

          {step === 1 && profile && (
            <Panel
              title="2 · Map columns"
              sub="Suggested by name; confirm or change. Required fields are marked. Identifier-like samples are masked."
            >
              <div className="grid gap-6 lg:grid-cols-2">
                <div>
                  <div className="eyebrow mb-2">
                    Transactions ({fmt(profile.files[0]!.rows)} rows)
                  </div>
                  <table className="w-full text-[13px]">
                    <tbody>
                      {Object.entries(profile.canonical)
                        .filter(([, d]) => d.level === "transaction")
                        .map(([f, d]) => (
                          <tr key={f} className="border-b border-border/70">
                            <td className="py-1 pr-2 font-mono text-[12px]">
                              {f}
                              {d.required && <span className="text-destructive"> *</span>}
                            </td>
                            <td className="py-1">
                              <select
                                aria-label={`Source column for ${f}`}
                                className={sel}
                                value={map[f] ?? ""}
                                onChange={(e) => setMap({ ...map, [f]: e.target.value })}
                              >
                                <option value="">— not mapped —</option>
                                {profile.files[0]!.columns.map((c) => (
                                  <option key={c.name} value={c.name}>
                                    {c.name} ({c.samples.slice(0, 2).join(", ")})
                                  </option>
                                ))}
                              </select>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <div className="space-y-4 text-[13px]">
                  {profile.files[1] && (
                    <div>
                      <div className="eyebrow mb-2">
                        Customer table ({fmt(profile.files[1].rows)} rows)
                      </div>
                      <label className="mb-2 flex items-center gap-2">
                        Join column
                        <select
                          aria-label="Customer join column"
                          className={sel}
                          value={join}
                          onChange={(e) => setJoin(e.target.value)}
                        >
                          <option value="">—</option>
                          {profile.files[1].columns.map((c) => (
                            <option key={c.name}>{c.name}</option>
                          ))}
                        </select>
                      </label>
                      {Object.entries(profile.canonical)
                        .filter(([, d]) => d.level === "customer")
                        .map(([f]) => (
                          <label key={f} className="mb-1 flex items-center justify-between gap-2">
                            <span className="font-mono text-[12px]">{f}</span>
                            <select
                              aria-label={`Source column for ${f}`}
                              className={sel}
                              value={cmap[f] ?? ""}
                              onChange={(e) => setCmap({ ...cmap, [f]: e.target.value })}
                            >
                              <option value="">— not mapped —</option>
                              {profile.files[1]!.columns.map((c) => (
                                <option key={c.name}>{c.name}</option>
                              ))}
                            </select>
                          </label>
                        ))}
                    </div>
                  )}
                  <label className="flex flex-col gap-1">
                    <span className="eyebrow">Date format (txn_date)</span>
                    <input
                      className="h-8 w-40 rounded-md border border-input bg-card px-2 font-mono"
                      value={dateFmt}
                      onChange={(e) => setDateFmt(e.target.value)}
                    />
                    {profile.date.preview.length > 0 && (
                      <span className="text-muted-foreground">
                        Preview:{" "}
                        {profile.date.preview.map((p) => `${p.raw} → ${p.parsed}`).join(" · ")}
                      </span>
                    )}
                  </label>
                  {OTHER_DATE_FIELDS.filter((f) => map[f] || cmap[f]).map((f) => (
                    <label key={f} className="flex flex-col gap-1">
                      <span className="eyebrow">Date format ({f})</span>
                      <input
                        aria-label={`Date format for ${f}`}
                        className="h-8 w-40 rounded-md border border-input bg-card px-2 font-mono"
                        placeholder="detected automatically"
                        value={dateFmts[f] ?? ""}
                        onChange={(e) => setDateFmts({ ...dateFmts, [f]: e.target.value })}
                      />
                    </label>
                  ))}
                  {map["fx_rate"] && (
                    <label className="flex flex-col gap-1">
                      <span className="eyebrow">FX direction</span>
                      <select
                        aria-label="FX direction"
                        className={sel}
                        value={fxDir}
                        onChange={(e) => setFxDir(e.target.value)}
                      >
                        <option value="usd_per_native">
                          USD per unit of the native currency (USD = amount × rate)
                        </option>
                        <option value="native_per_usd">
                          Native units per USD (USD = amount ÷ rate)
                        </option>
                      </select>
                    </label>
                  )}
                  <label className="flex items-center gap-2">
                    Products separator
                    <input
                      className="h-8 w-16 rounded-md border border-input bg-card px-2 font-mono"
                      value={sep}
                      onChange={(e) => setSep(e.target.value)}
                    />
                  </label>
                  <div>
                    <div className="eyebrow">Will be discarded at ingest</div>
                    <p className="text-muted-foreground" data-testid="discard-list">
                      {[
                        ...profile.files[0]!.columns.map((c) => c.name).filter(
                          (c) => !Object.values(map).includes(c),
                        ),
                        ...(profile.files[1]?.columns
                          .map((c) => c.name)
                          .filter((c) => !Object.values(cmap).includes(c) && c !== join) ?? []),
                      ].join(", ") || "nothing"}
                    </p>
                  </div>
                </div>
              </div>
              <div className="mt-4 flex items-center gap-3">
                <Button disabled={missingRequired.length > 0} onClick={() => setStep(2)}>
                  Next: map codes
                </Button>
                {missingRequired.length > 0 && (
                  <span className="text-[13px] text-destructive">
                    Required: {missingRequired.join(", ")}
                  </span>
                )}
              </div>
            </Panel>
          )}

          {step === 2 && profile && (
            <Panel
              title="3 · Map codes"
              sub="Tick which values mean what. Unticked transaction types are 'unknown': reported and excluded from activity."
            >
              <div className="grid gap-4 md:grid-cols-2">
                {CODE_GROUPS.filter((g) => g.field !== "dr_cr" || map["dr_cr"]).map((g) => {
                  const vals = Object.entries(fieldValues(g.field));
                  return (
                    <fieldset
                      key={g.key}
                      className="rounded-md border border-border p-3 text-[13px]"
                    >
                      <legend className="px-1 font-medium">
                        {g.label}{" "}
                        <span className="font-mono text-[11px] text-muted-foreground">
                          ({g.field})
                        </span>
                      </legend>
                      {vals.length === 0 ? (
                        <span className="text-muted-foreground">Field not mapped.</span>
                      ) : (
                        vals.map(([v, n]) => (
                          <label key={v} className="mr-3 inline-flex items-center gap-1">
                            <input
                              type="checkbox"
                              checked={(codes[g.key] ?? []).includes(v)}
                              onChange={(e) =>
                                setCodes({
                                  ...codes,
                                  [g.key]: e.target.checked
                                    ? [...(codes[g.key] ?? []), v]
                                    : (codes[g.key] ?? []).filter((x) => x !== v),
                                })
                              }
                            />
                            {v} <span className="text-muted-foreground">({fmt(n)})</span>
                          </label>
                        ))
                      )}
                    </fieldset>
                  );
                })}
                {productList().length > 0 && (
                  <fieldset
                    className="rounded-md border border-border p-3 text-[13px]"
                    data-testid="credit-products"
                  >
                    <legend className="px-1 font-medium">
                      Credit products (never offered to high-risk customers){" "}
                      <span className="font-mono text-[11px] text-muted-foreground">
                        (products_held)
                      </span>
                    </legend>
                    {productList().map((v) => (
                      <label key={v} className="mr-3 inline-flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={creditProducts.includes(v)}
                          onChange={(e) =>
                            setCreditProducts(
                              e.target.checked
                                ? [...creditProducts, v]
                                : creditProducts.filter((x) => x !== v),
                            )
                          }
                        />
                        {v}
                      </label>
                    ))}
                  </fieldset>
                )}
              </div>
              <div className="mt-4 flex gap-3">
                <Button variant="outline" onClick={() => setStep(1)}>
                  Back
                </Button>
                <Button
                  disabled={
                    busy ||
                    !(codes["activity_types"] ?? []).length ||
                    !(codes["completed_statuses"] ?? []).length
                  }
                  onClick={() => void doSpec()}
                >
                  {busy ? "Saving…" : "Next: validate"}
                </Button>
              </div>
            </Panel>
          )}

          {step === 3 && (
            <Panel
              title="4 · Validate"
              sub="Writes the dataset yaml and runs the engine's ingest: pseudonymises IDs, classifies every code, checks the data."
            >
              <p className="mb-3 text-[13px] text-muted-foreground">
                Discarded columns: {discarded.join(", ") || "none"}.
              </p>
              {!result ? (
                <div className="flex gap-3">
                  <Button disabled={busy} onClick={() => void doIngest(false)}>
                    {busy ? "Validating…" : "Validate (delete raw file afterwards)"}
                  </Button>
                  {role === "admin" && (
                    <Button variant="outline" disabled={busy} onClick={() => void doIngest(true)}>
                      Validate and keep the raw file
                    </Button>
                  )}
                </div>
              ) : (
                <div className="space-y-2 text-[13px]" data-testid="upload-validation">
                  <p>
                    Status: <b>{result.validation?.status.replace(/_/g, " ")}</b>
                    {result.validation?.rows
                      ? ` · ${fmt(result.validation.rows)} rows · ${fmt(result.validation.customers ?? 0)} customers`
                      : ""}
                  </p>
                  {result.validation?.errors.map((e) => (
                    <p key={e} className="text-destructive">
                      Error: {e}
                    </p>
                  ))}
                  {result.validation?.warnings.map((w) => (
                    <p key={w} className="text-warning">
                      Warning: {w}
                    </p>
                  ))}
                  {result.capabilities && (
                    <ul className="list-disc pl-5">
                      {Object.entries(result.capabilities).map(([k, c]) => (
                        <li key={k}>
                          {c.enabled ? "On" : "Off"}: {c.detail}
                        </li>
                      ))}
                    </ul>
                  )}
                  {result.blocked ? (
                    <p className="font-medium text-destructive">
                      Validation failed: fix the mapping before building.
                    </p>
                  ) : (
                    <Button onClick={() => setStep(4)}>Next: build</Button>
                  )}
                </div>
              )}
            </Panel>
          )}

          {step === 4 && up && (
            <Panel
              title="5 · Build and open"
              sub="Runs the engine build at the derived scoring dates and the validation suite, in the background."
            >
              <div className="space-y-3 text-[13px]" data-testid="upload-build">
                <p>
                  Status: <b>{up.status}</b>
                  {up.job
                    ? ` · step ${up.job.step}${up.job.steps.includes(up.job.step) ? ` (${up.job.steps.indexOf(up.job.step) + 1} of ${up.job.steps.length})` : ""}`
                    : ""}
                </p>
                {up.job?.error && <p className="text-destructive">{up.job.error}</p>}
                {up.job?.warning && <p className="text-warning">{up.job.warning}</p>}
                <div className="flex gap-3">
                  {["ingested", "failed", "cancelled"].includes(up.status) && (
                    <Button
                      onClick={() =>
                        send(`/api/v1/uploads/${up.id}/build`).then(refresh).catch(fail)
                      }
                    >
                      Start build
                    </Button>
                  )}
                  {up.status === "building" && (
                    <Button
                      variant="outline"
                      onClick={() =>
                        send(`/api/v1/uploads/${up.id}/cancel`).then(refresh).catch(fail)
                      }
                    >
                      Cancel
                    </Button>
                  )}
                  {up.status === "built" && (
                    <Button
                      onClick={async () => {
                        await qc.invalidateQueries({ queryKey: ["index"] });
                        const idx = await qc.fetchQuery({
                          queryKey: ["index"],
                          queryFn: async () =>
                            (await (
                              await fetch("/api/v1/datasets", { credentials: "same-origin" })
                            ).json()) as {
                              datasets: {
                                name: string;
                                default_as_of: string;
                                dates: { as_of: string; role: string }[];
                              }[];
                            },
                        });
                        const ds = idx.datasets.find((d) => d.name === up.dataset);
                        if (!ds) {
                          toast.error("The dataset is not available yet.");
                          return;
                        }
                        const roleOf =
                          ds.dates.find((d) => d.as_of === ds.default_as_of)?.role ?? "test";
                        set({
                          dataset: up.dataset,
                          asOf: ds.default_as_of,
                          period: roleOf === "evidence_demo" ? "demo" : roleOf,
                          tab: "audit",
                          drawer: false,
                          actionPage: 0,
                          auditPage: 0,
                        });
                      }}
                    >
                      Open {up.label}
                    </Button>
                  )}
                </div>
              </div>
            </Panel>
          )}
        </>
      )}

      <Panel title="Uploaded datasets" sub="Uploaded datasets use the engine default thresholds.">
        {list.data.uploads.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">None yet.</p>
        ) : (
          <table className="w-full text-[13px]">
            <tbody>
              {list.data.uploads.map((u) => (
                <tr key={u.id} className="border-b border-border/70 last:border-0">
                  <td className="py-1.5 pr-3 font-medium">{u.label}</td>
                  <td className="py-1.5 pr-3">{u.status}</td>
                  <td className="py-1.5 pr-3 text-muted-foreground">
                    {u.raw_deleted ? "raw file deleted" : "raw file kept"}
                  </td>
                  <td className="py-1.5 text-right">
                    {role === "admin" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          if (window.confirm(`Delete ${u.dataset} and everything built from it?`))
                            void send(`/api/v1/uploads/${u.id}/delete`)
                              .then(() => {
                                toast.success("Deleted (audited).");
                                void refresh();
                                void qc.invalidateQueries({ queryKey: ["index"] });
                              })
                              .catch(fail);
                        }}
                      >
                        Delete dataset
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

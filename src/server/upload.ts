// D2 upload wizard, server side. Local / container only: needs the Python engine and a writable data folder;
// on serverless the capability is off. Roles: admin and supervisor (checked in routes.ts). Every step is
// audited. Python always runs as a subprocess with fixed arguments (no shell), a minimal environment, a time
// limit and a memory limit. Uploaded data never leaves this machine.
import { z } from "zod";

import { getIndex, invalidateDataset, runtimeEngineDir } from "./engine-data";
import { randomId } from "./security/crypto";
import { ipHash, type Auth } from "./security/session";
import type { SignalStore } from "./security/store";

type Fs = typeof import("node:fs");
type Cp = typeof import("node:child_process");
type ChildProcess = import("node:child_process").ChildProcess;
const fsMod = () => import("node:fs") as Promise<Fs>;
const pathMod = () => import("node:path");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
const fail = (status: number, error: string, issues?: unknown) =>
  json({ error, ...(issues ? { issues } : {}) }, status);

export const MAX_MB = () => Number(process.env["SIGNAL_UPLOAD_MAX_MB"] ?? 500);
const MEM_MB = () => process.env["SIGNAL_UPLOAD_MEM_MB"] ?? "8192";
const STEP_TIMEOUT_MS = () => Number(process.env["SIGNAL_UPLOAD_TIMEOUT_S"] ?? 1800) * 1000;
const ID = /^up[0-9a-f]{12}$/;
const NAME = /^[a-z0-9_]{3,40}$/;

// --------------------------------------------------------------------------------------- environment

async function base() {
  const p = await pathMod();
  const root = p.resolve(process.env["SIGNAL_DATA_DIR"] ?? "data");
  return {
    root,
    uploads: p.join(root, "uploads"),
    datasets: p.join(root, "datasets"),
    cache: p.join(root, "cache"),
    reports: p.join(root, "reports"),
    engine: p.resolve(runtimeEngineDir()),
  };
}

let py: { cmd: string | null; reason: string } | undefined;
async function enginePython() {
  if (!py) {
    const cp: Cp = await import("node:child_process");
    const cands = [
      process.env["SIGNAL_PYTHON"],
      ".venv/bin/python",
      "/opt/venv/bin/python",
      "python3",
    ].filter(Boolean) as string[];
    py = { cmd: null, reason: "Python with the SIGNAL engine was not found." };
    for (const c of cands) {
      const r = cp.spawnSync(c, ["-c", "import engine"], {
        cwd: process.cwd(),
        timeout: 20_000,
        env: pyEnv(),
      });
      if (r.status === 0) {
        py = { cmd: c, reason: "" };
        break;
      }
    }
  }
  return py;
}

/** The capability: Python with the engine importable, a writable data folder, and not serverless. */
export async function capability(): Promise<{ enabled: boolean; reason: string; python?: string }> {
  if (process.env["VERCEL"] || process.env["SIGNAL_UPLOAD"] === "off")
    return {
      enabled: false,
      reason: "Upload is available in the local deployment only: data never leaves the machine.",
    };
  const py = await enginePython();
  if (!py.cmd)
    return {
      enabled: false,
      reason: `${py.reason} Upload is available in the local deployment only.`,
    };
  try {
    const fs = await fsMod();
    const b = await base();
    fs.mkdirSync(b.uploads, { recursive: true });
    fs.accessSync(b.uploads, fs.constants.W_OK);
  } catch {
    return {
      enabled: false,
      reason: "The data folder is not writable. Upload is available in the local deployment only.",
    };
  }
  return { enabled: true, reason: "", python: py.cmd };
}
export const resetCapabilityForTests = () => {
  py = undefined;
};

function pyEnv(extra: Record<string, string> = {}): Record<string, string> {
  // a minimal environment: no secrets (session secret, users) are passed to the engine
  const keep = ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "SYSTEMROOT", "VIRTUAL_ENV"];
  const env: Record<string, string> = {};
  for (const k of keep) if (process.env[k]) env[k] = process.env[k]!;
  return { ...env, PYTHONDONTWRITEBYTECODE: "1", ...extra };
}

const OOM_RE = /out of memory|MemoryError|Cannot allocate memory|bad_alloc/i;
export const OUT_OF_MEMORY_MESSAGE =
  "The build ran out of memory: try a smaller file or a larger instance.";
/** A readable reason for a failed engine step: a killed or out-of-memory process gets the plain message. */
export function failureMessage(r: {
  code: number | null;
  stderr: string;
  signal: string | null;
}): string {
  if (r.signal === "SIGKILL" || r.code === 137 || OOM_RE.test(r.stderr))
    return OUT_OF_MEMORY_MESSAGE;
  return (r.stderr || r.signal || "failed").slice(-1500);
}

/** Engine settings passed to every engine run: memory limits, and IT's definitions override when one exists. */
async function engineEnv(root: string): Promise<Record<string, string>> {
  const env: Record<string, string> = { SIGNAL_DATA_DIR: root };
  for (const k of ["SIGNAL_ENGINE_MEM", "SIGNAL_ENGINE_THREADS"])
    if (process.env[k]) env[k] = process.env[k]!;
  const o = `${root}/config/definitions.override.json`;
  if ((await fsMod()).existsSync(o)) env["SIGNAL_DEFINITIONS"] = o;
  return env;
}

export async function runPython(
  args: string[],
  onChild?: (c: ChildProcess) => void,
  opts: { bundled?: boolean; readOnly?: boolean; timeoutMs?: number } = {},
) {
  const cap = opts.readOnly ? await enginePython() : await capability();
  const python = "cmd" in cap ? cap.cmd : cap.enabled ? cap.python : undefined;
  if (!python) throw new Error(cap.reason);
  const b = await base();
  const extra = await engineEnv(b.root);
  const cp: Cp = await import("node:child_process");
  return new Promise<{
    code: number | null;
    stdout: string;
    stderr: string;
    signal: string | null;
  }>((resolve) => {
    const child = cp.execFile(
      python,
      ["-m", "engine", ...args],
      {
        cwd: process.cwd(),
        timeout: opts.timeoutMs ?? STEP_TIMEOUT_MS(),
        maxBuffer: 64 * 1024 * 1024,
        // uploaded datasets keep their cache under the data folder; bundled ones use the engine's default cache
        env: pyEnv(
          opts.bundled
            ? { SIGNAL_MEM_LIMIT_MB: MEM_MB(), ...extra }
            : {
                SIGNAL_CACHE_DIR: b.cache,
                SIGNAL_REPORT_DIR: b.reports,
                SIGNAL_DATA: b.uploads,
                SIGNAL_MEM_LIMIT_MB: MEM_MB(),
                ...extra,
              },
        ),
      },
      (err, stdout, stderr) =>
        resolve({
          code: err ? ((err as { code?: number }).code ?? 1) : 0,
          stdout: String(stdout),
          stderr: String(stderr),
          signal: (err as { signal?: string } | null)?.signal ?? null,
        }),
    );
    onChild?.(child);
  });
}

// --------------------------------------------------------------------------------------------- state

export interface UploadFile {
  role: "transactions" | "customers";
  original: string;
  stored: string;
  kind: "csv" | "parquet";
  bytes: number;
}
export interface UploadState {
  id: string;
  name: string;
  created_by: string;
  created_at: string;
  status:
    | "created"
    | "uploaded"
    | "profiled"
    | "mapped"
    | "ingested"
    | "validation_failed"
    | "building"
    | "built"
    | "failed"
    | "cancelled";
  files: UploadFile[];
  raw_deleted: boolean;
  keep_raw: boolean;
  profile?: unknown;
  validation?: unknown;
  capabilities?: unknown;
  job?: {
    step: string;
    steps: string[];
    started_at: string;
    finished_at?: string;
    error?: string;
    warning?: string;
  };
}
const key = (id: string) => `upload:${id}`;
const listKey = "uploads";
const getState = async (s: SignalStore, id: string): Promise<UploadState | null> => {
  const v = await s.getSetting(key(id));
  return v ? (JSON.parse(v) as UploadState) : null;
};
const listIds = async (s: SignalStore) =>
  JSON.parse((await s.getSetting(listKey)) ?? "[]") as string[];
/** Change the upload id list with compare-and-set, retrying if another request changed it meanwhile. */
async function updateIds(s: SignalStore, f: (ids: string[]) => string[]) {
  for (let i = 0; i < 20; i++) {
    const raw = await s.getSetting(listKey);
    const ids = JSON.parse(raw ?? "[]") as string[];
    const next = f(ids);
    if (next.length === ids.length && next.every((x, j) => x === ids[j])) return;
    if (await s.casSetting(listKey, raw, JSON.stringify(next))) return;
  }
  throw new Error("upload list kept changing; try again");
}
const putState = async (s: SignalStore, st: UploadState) => {
  await s.putSetting(key(st.id), JSON.stringify(st));
  await updateIds(s, (ids) => (ids.includes(st.id) ? ids : [...ids, st.id]));
};

async function audit(store: SignalStore, req: Request, a: Auth, event: string, details: unknown) {
  await store.appendAudit({
    user_id: a.user.id,
    username: a.user.username,
    role: a.user.role,
    ip_hash: ipHash(req),
    event,
    pid: null,
    details: JSON.stringify(details),
  });
}

const publicState = (st: UploadState) => {
  const { profile: _p, ...rest } = st;
  void _p;
  return {
    ...rest,
    dataset: `up_${st.name}`,
    label: `Uploaded: ${st.name} · ${st.created_at.slice(0, 10)}`,
  };
};

// --------------------------------------------------------------------------------------------- steps

export async function list(store: SignalStore) {
  const cap = await capability();
  const ids = await listIds(store);
  const ups = (await Promise.all(ids.map((i) => getState(store, i)))).filter(
    (x): x is UploadState => !!x,
  );
  return json({ capability: cap, max_mb: MAX_MB(), uploads: ups.map(publicState) });
}

const createBody = z.object({ name: z.string().trim().toLowerCase().regex(NAME) }).strict();

export async function create(req: Request, store: SignalStore, a: Auth) {
  const cap = await capability();
  if (!cap.enabled) return fail(503, cap.reason);
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "body must be JSON");
  }
  const b = createBody.safeParse(raw);
  if (!b.success) return fail(400, "name: 3-40 characters of a-z, 0-9 and _", b.error.issues);
  const ds = `up_${b.data.name}`;
  if ((await getIndex()).datasets.some((d) => d.name === ds))
    return fail(409, "a dataset with this name exists");
  const ids = await listIds(store);
  const existing = await Promise.all(ids.map((i) => getState(store, i)));
  if (existing.some((x) => x?.name === b.data.name))
    return fail(409, "an upload with this name exists");
  const st: UploadState = {
    id: `up${Buffer.from(randomId(9), "base64url").toString("hex").slice(0, 12)}`,
    name: b.data.name,
    created_by: a.user.username,
    created_at: new Date().toISOString(),
    status: "created",
    files: [],
    raw_deleted: false,
    keep_raw: false,
  };
  const fs = await fsMod();
  const p = await pathMod();
  fs.mkdirSync(p.join((await base()).uploads, st.id), { recursive: true });
  await putState(store, st);
  await audit(store, req, a, "upload_created", { upload: st.id, name: st.name });
  return json({ upload: publicState(st) }, 201);
}

/** Content sniffing: parquet magic at both ends, or text CSV with a header of 2+ columns; never the extension alone. */
export async function sniff(path: string): Promise<"csv" | "parquet" | null> {
  const fs = await fsMod();
  const fd = fs.openSync(path, "r");
  try {
    const size = fs.fstatSync(fd).size;
    if (size < 8) return null;
    const head = Buffer.alloc(Math.min(65536, size));
    fs.readSync(fd, head, 0, head.length, 0);
    const tail = Buffer.alloc(4);
    fs.readSync(fd, tail, 0, 4, size - 4);
    if (head.subarray(0, 4).toString("latin1") === "PAR1" && tail.toString("latin1") === "PAR1")
      return "parquet";
    if (head.includes(0)) return null;
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: true });
    } catch {
      return null;
    }
    const first = text.split(/\r?\n/, 1)[0] ?? "";
    return [",", ";", "\t", "|"].some((d) => first.split(d).length >= 2) ? "csv" : null;
  } finally {
    fs.closeSync(fd);
  }
}

const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

export async function putFile(req: Request, store: SignalStore, a: Auth, id: string | undefined) {
  if (!id || !ID.test(id)) return fail(400, "invalid upload id");
  const st = await getState(store, id);
  if (!st) return fail(404, "no such upload");
  if (!["created", "uploaded"].includes(st.status))
    return fail(409, "files can only be added before mapping");
  const u = new URL(req.url);
  const role = u.searchParams.get("role");
  const filename = u.searchParams.get("filename") ?? "";
  if (role !== "transactions" && role !== "customers")
    return fail(400, "role must be transactions or customers");
  if (!SAFE_FILENAME.test(filename) || filename.includes(".."))
    return fail(400, "invalid file name");
  const ext = filename.toLowerCase().endsWith(".parquet")
    ? "parquet"
    : filename.toLowerCase().endsWith(".csv")
      ? "csv"
      : null;
  if (!ext) return fail(415, "only .csv and .parquet files are accepted");
  if (!req.body) return fail(400, "empty body");
  const fs = await fsMod();
  const p = await pathMod();
  const dir = p.join((await base()).uploads, id);
  const stored = p.join(dir, `${role}.${ext}`); // fixed name: no user input reaches the path
  const max = MAX_MB() * 1024 * 1024;
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > max) return fail(413, `file larger than ${MAX_MB()} MB`);
  // stream to disk; never hold the whole file in memory
  const incoming = `${stored}.${globalThis.crypto.randomUUID()}.part`;
  const out = fs.createWriteStream(incoming);
  let bytes = 0;
  let interrupted = false;
  const reader = req.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > max) {
        await reader.cancel();
        // wait until the stream has closed its file, or the delete can run before the file is created
        await new Promise<void>((r) => {
          out.once("close", () => r());
          out.destroy();
        });
        fs.rmSync(incoming, { force: true });
        await audit(store, req, a, "upload_rejected", { upload: id, reason: "too large" });
        return fail(413, `file larger than ${MAX_MB()} MB`);
      }
      if (!out.write(value)) await new Promise<void>((r) => out.once("drain", () => r()));
    }
  } catch {
    interrupted = true;
  } finally {
    if (!out.destroyed) await new Promise<void>((r) => out.end(() => r()));
  }
  if (interrupted || (declared > 0 && bytes !== declared)) {
    fs.rmSync(incoming, { force: true });
    return fail(400, "The upload is incomplete. Upload the complete file again.");
  }
  if (bytes === 0) {
    fs.rmSync(incoming, { force: true });
    return fail(400, "The file is empty. Choose a file containing data.");
  }
  const kind = await sniff(incoming);
  if (kind !== ext) {
    fs.rmSync(incoming, { force: true });
    await audit(store, req, a, "upload_rejected", {
      upload: id,
      reason: "content does not match type",
    });
    return fail(415, `The ${ext.toUpperCase()} file is invalid or truncated. Export it again and retry.`);
  }
  fs.renameSync(incoming, stored);
  st.files = [
    ...st.files.filter((f) => f.role !== role),
    { role, original: filename, stored: `${role}.${ext}`, kind, bytes },
  ];
  st.status = "uploaded";
  await putState(store, st);
  await audit(store, req, a, "upload_file", { upload: id, role, bytes, kind });
  return json({ upload: publicState(st) });
}

async function filePaths(st: UploadState) {
  const p = await pathMod();
  const dir = p.join((await base()).uploads, st.id);
  const t = st.files.find((f) => f.role === "transactions");
  const c = st.files.find((f) => f.role === "customers");
  return { t: t && p.join(dir, t.stored), c: c && p.join(dir, c.stored) };
}

export async function profile(req: Request, store: SignalStore, a: Auth, id: string | undefined) {
  if (!id || !ID.test(id)) return fail(400, "invalid upload id");
  const st = await getState(store, id);
  if (!st) return fail(404, "no such upload");
  const fp = await filePaths(st);
  if (!fp.t) return fail(409, "upload the transactions file first");
  if (st.raw_deleted) return fail(409, "the raw files were deleted after ingest");
  const r = await runPython(["profile", "--file", fp.t, ...(fp.c ? ["--file", fp.c] : [])]);
  if (r.code !== 0) return fail(422, "the file could not be read", r.stderr.slice(-2000));
  st.profile = JSON.parse(r.stdout);
  if (["uploaded", "created"].includes(st.status)) st.status = "profiled";
  await putState(store, st);
  await audit(store, req, a, "upload_profiled", { upload: id });
  return json({ upload: publicState(st), profile: st.profile });
}

const codes = z.array(z.string().max(200)).max(500);
const mapping = z.record(z.string().regex(/^[a-z_]{2,40}$/), z.string().min(1).max(200));
const specBody = z
  .object({
    transaction_columns: mapping,
    customer_columns: mapping.default({}),
    customer_join_column: z.string().max(200).optional(),
    date_formats: z.record(z.string(), z.string().max(40)).default({}),
    fx_direction: z.enum(["usd_per_native", "native_per_usd"]).optional(),
    products_separator: z.string().min(1).max(5).default(" | "),
    value_maps: z
      .object({
        activity_types: codes.min(1),
        bank_initiated_types: codes.default([]),
        audit_types: codes.default([]),
        completed_statuses: codes.min(1),
        other_statuses: codes.default([]),
        credit_codes: codes.default([]),
        debit_codes: codes.default([]),
        kyc_pass: codes.default([]),
        kyc_other: codes.default([]),
        customer_status_pass: codes.default([]),
        customer_status_other: codes.default([]),
        restricted: codes.default([]),
        credit_block_risk: codes.default([]),
        risk_other: codes.default([]),
        known_products: codes.default([]),
        credit_products: codes.default([]),
        segment_restricted_products: z.record(z.string(), z.string()).default({}),
      })
      .strict(),
  })
  .strict();

export async function spec(req: Request, store: SignalStore, a: Auth, id: string | undefined) {
  if (!id || !ID.test(id)) return fail(400, "invalid upload id");
  const st = await getState(store, id);
  if (!st) return fail(404, "no such upload");
  if (!st.profile) return fail(409, "profile the files first");
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "body must be JSON");
  }
  const b = specBody.safeParse(raw);
  if (!b.success) return fail(400, "invalid mapping", b.error.issues);
  // uploads are real bank data: a display name is never stored (it would be a personal field)
  delete (b.data.customer_columns as Record<string, string>)["display_name"];
  const prof = st.profile as { required: string[]; files: { columns: { name: string }[] }[] };
  const missing = prof.required.filter((f) => !b.data.transaction_columns[f]);
  if (missing.length) return fail(400, `required fields not mapped: ${missing.join(", ")}`);
  const cols = new Set(prof.files[0]!.columns.map((c) => c.name));
  const bad = Object.values(b.data.transaction_columns).filter((c) => !cols.has(c));
  if (bad.length) return fail(400, `unknown transaction columns: ${bad.join(", ")}`);
  const fp = await filePaths(st);
  if (Object.keys(b.data.customer_columns).length && (!fp.c || !b.data.customer_join_column))
    return fail(400, "customer columns need the customer file and its join column");
  const fs = await fsMod();
  const p = await pathMod();
  const B = await base();
  const specPath = p.join(B.uploads, id, "spec.json");
  fs.writeFileSync(
    specPath,
    JSON.stringify({
      name: `up_${st.name}`,
      description: `Uploaded: ${st.name} · ${st.created_at.slice(0, 10)}`,
      transactions_path: fp.t,
      ...(fp.c && b.data.customer_join_column
        ? { customers_path: fp.c, customer_join_column: b.data.customer_join_column }
        : {}),
      transaction_columns: b.data.transaction_columns,
      customer_columns: fp.c ? b.data.customer_columns : {},
      date_formats: b.data.date_formats,
      fx_direction: b.data.fx_direction,
      products_separator: b.data.products_separator,
      value_maps: b.data.value_maps,
    }),
  );
  fs.mkdirSync(B.datasets, { recursive: true });
  const r = await runPython([
    "wizard-yaml",
    "--spec",
    specPath,
    "--out",
    p.join(B.datasets, `up_${st.name}.yaml`),
  ]);
  if (r.code !== 0) return fail(400, "the mapping is not valid", r.stderr.slice(-2000));
  st.status = "mapped";
  await putState(store, st);
  const discarded = prof.files.flatMap((f, i) => {
    const used = new Set(
      Object.values(i === 0 ? b.data.transaction_columns : b.data.customer_columns),
    );
    if (i === 1 && b.data.customer_join_column) used.add(b.data.customer_join_column);
    return f.columns.map((c) => c.name).filter((c) => !used.has(c));
  });
  await audit(store, req, a, "upload_mapped", { upload: id, discarded_columns: discarded.length });
  return json({ upload: publicState(st), discarded });
}

const ingestBody = z.object({ keep_raw: z.boolean().default(false) }).strict();

export async function ingest(req: Request, store: SignalStore, a: Auth, id: string | undefined) {
  if (!id || !ID.test(id)) return fail(400, "invalid upload id");
  const st = await getState(store, id);
  if (!st) return fail(404, "no such upload");
  if (st.status !== "mapped" && st.status !== "validation_failed")
    return fail(409, "map the columns first");
  let raw: unknown = {};
  try {
    raw = await req.json();
  } catch {
    /* empty body: defaults */
  }
  const b = ingestBody.safeParse(raw ?? {});
  if (!b.success) return fail(400, "invalid request");
  if (b.data.keep_raw && a.user.role !== "admin")
    return fail(403, "only an administrator can keep the raw file");
  const p = await pathMod();
  const fs = await fsMod();
  const B = await base();
  const yaml = p.join(B.datasets, `up_${st.name}.yaml`);
  const r = await runPython(["ingest", "--dataset", yaml]);
  const repPath = p.join(B.reports, `up_${st.name}`, "validation.json");
  const report = fs.existsSync(repPath)
    ? (JSON.parse(fs.readFileSync(repPath, "utf8")) as { status: string; errors: string[] })
    : null;
  st.validation = report ?? {
    status: "failed",
    errors: [failureMessage(r)],
  };
  const ok = r.code === 0 && report && report.status !== "failed" && !report.errors?.length;
  st.status = ok ? "ingested" : "validation_failed";
  if (ok && !b.data.keep_raw) {
    // only the canonical, pseudonymised parquet remains
    for (const f of st.files) fs.rmSync(p.join(B.uploads, id, f.stored), { force: true });
    st.raw_deleted = true;
  }
  st.keep_raw = b.data.keep_raw;
  await putState(store, st);
  await audit(store, req, a, ok ? "upload_ingested" : "upload_validation_failed", {
    upload: id,
    status: report?.status ?? "failed",
    raw_deleted: st.raw_deleted,
  });
  return json(
    {
      upload: publicState(st),
      validation: st.validation,
      capabilities: st.capabilities ?? null,
      blocked: !ok,
    },
    ok ? 200 : 422,
  );
}

const jobs = new Map<string, ChildProcess>();

export async function build(req: Request, store: SignalStore, a: Auth, id: string | undefined) {
  if (!id || !ID.test(id)) return fail(400, "invalid upload id");
  const st = await getState(store, id);
  if (!st) return fail(404, "no such upload");
  if (st.status !== "ingested" && st.status !== "cancelled" && st.status !== "failed")
    return fail(
      409,
      st.status === "validation_failed"
        ? "validation failed: fix the mapping first"
        : "validate the data first",
    );
  if (jobs.has(id)) return fail(409, "a build is already running");
  const p = await pathMod();
  const B = await base();
  const yaml = p.join(B.datasets, `up_${st.name}.yaml`);
  const steps = ["build", "evaluate"];
  st.status = "building";
  st.job = { step: "build", steps, started_at: new Date().toISOString() };
  await putState(store, st);
  await audit(store, req, a, "upload_build_started", { upload: id });
  void (async () => {
    for (const step of steps) {
      const cur = await getState(store, id);
      if (!cur || cur.status === "cancelled") return;
      cur.job = { ...cur.job!, step };
      await putState(store, cur);
      const args =
        step === "build"
          ? ["build", "--dataset", yaml, "--out", B.engine]
          : ["evaluate", "--dataset", yaml, "--suite", "all", "--out", B.engine];
      const r = await runPython(args, (c) => jobs.set(id, c));
      jobs.delete(id);
      const now = (await getState(store, id))!;
      if (now.status === "cancelled") return;
      if (r.code !== 0 && step === "evaluate") {
        // The dataset is already built and usable; only the validation suite could not run on this data.
        const why =
          (r.stderr || "")
            .trim()
            .split("\n")
            .pop()
            ?.replace(/^[\w.]*(Error|Variation)\w*: /, "") ?? "";
        now.job = {
          ...now.job!,
          warning: `The validation tests could not run on this data (${why.slice(0, 400) || "see the server log"}). The dataset is open, but the validation results on Tab 2 are not available.`,
        };
        await putState(store, now);
        continue;
      }
      if (r.code !== 0) {
        now.status = "failed";
        now.job = {
          ...now.job!,
          finished_at: new Date().toISOString(),
          error: failureMessage(r),
        };
        await putState(store, now);
        return;
      }
    }
    const done = (await getState(store, id))!;
    done.status = "built";
    done.job = { ...done.job!, step: "done", finished_at: new Date().toISOString() };
    await putState(store, done);
    invalidateDataset(`up_${done.name}`);
  })().catch((e) => console.error("SIGNAL upload build job failed", e));
  return json({ upload: publicState(st) }, 202);
}

export async function status(store: SignalStore, id: string | undefined) {
  if (!id || !ID.test(id)) return fail(400, "invalid upload id");
  const st = await getState(store, id);
  return st
    ? json({ upload: publicState(st), running: jobs.has(id) })
    : fail(404, "no such upload");
}

export async function cancel(req: Request, store: SignalStore, a: Auth, id: string | undefined) {
  if (!id || !ID.test(id)) return fail(400, "invalid upload id");
  const st = await getState(store, id);
  if (!st) return fail(404, "no such upload");
  if (st.status !== "building") return fail(409, "no build is running");
  st.status = "cancelled";
  st.job = { ...st.job!, finished_at: new Date().toISOString() };
  await putState(store, st);
  jobs.get(id)?.kill("SIGTERM");
  jobs.delete(id);
  await audit(store, req, a, "upload_cancelled", { upload: id });
  return json({ upload: publicState(st) });
}

/**
 * index.json for the built datasets in `dir`, written in Node: same content as engine/build.py write_index
 * (name, engineering flag, engine version, capabilities, default date and dates, from each date's summary.json).
 */
export async function reindexEngine(dir: string) {
  const fs = await fsMod();
  const p = await pathMod();
  type Sum = {
    as_of: string;
    role: string;
    engineering_test_only: boolean;
    engine_version: string;
    capabilities: unknown;
  };
  const datasets: unknown[] = [];
  const names = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  let version = "";
  for (const name of names) {
    const sums: Sum[] = [];
    for (const d of fs.readdirSync(p.join(dir, name), { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const f = p.join(dir, name, d.name, "summary.json");
      if (fs.existsSync(f)) sums.push(JSON.parse(fs.readFileSync(f, "utf8")) as Sum);
    }
    if (!sums.length) continue;
    sums.sort((a, b) => (a.as_of < b.as_of ? -1 : a.as_of > b.as_of ? 1 : 0));
    const test = sums.find((x) => x.role === "test") ?? sums[sums.length - 1]!;
    version = version || test.engine_version;
    datasets.push({
      name,
      engineering_test_only: test.engineering_test_only,
      engine_version: test.engine_version,
      capabilities: test.capabilities,
      default_as_of: test.as_of,
      dates: sums.map((x) => ({ as_of: x.as_of, role: x.role })),
    });
  }
  const names2 = (datasets as { name: string }[]).map((d) => d.name);
  const idx = {
    engine_version: version,
    generated_at: new Date().toISOString().replace(/\.\d+Z$/, "+00:00"),
    default_dataset: names2.includes("synthetic_wallet") ? "synthetic_wallet" : (names2[0] ?? null),
    datasets,
  };
  fs.writeFileSync(p.join(dir, "index.json"), JSON.stringify(idx, null, 1));
  return idx;
}

/** Admin only: remove the upload, its yaml, cache, reports and outputs, then rewrite the uploads index. */
export async function remove(req: Request, store: SignalStore, a: Auth, id: string | undefined) {
  if (!id || !ID.test(id)) return fail(400, "invalid upload id");
  const st = await getState(store, id);
  if (!st) return fail(404, "no such upload");
  jobs.get(id)?.kill("SIGTERM");
  jobs.delete(id);
  const fs = await fsMod();
  const p = await pathMod();
  const B = await base();
  const ds = `up_${st.name}`;
  for (const target of [
    p.join(B.uploads, id),
    p.join(B.datasets, `${ds}.yaml`),
    p.join(B.cache, ds),
    p.join(B.reports, ds),
    p.join(B.engine, ds),
  ]) {
    // every path is built from validated parts under the data folder
    if (!target.startsWith(B.root + p.sep)) continue;
    fs.rmSync(target, { recursive: true, force: true });
  }
  // rewrite the uploads index here, not with Python: starting the engine just to list folders needs hundreds of
  // megabytes and ran small instances out of memory (the delete then "failed")
  if (fs.existsSync(B.engine)) await reindexEngine(B.engine);
  invalidateDataset(ds);
  await store.putSetting(key(id), JSON.stringify({ ...st, status: "deleted" }));
  await updateIds(store, (ids) => ids.filter((x) => x !== id));
  await audit(store, req, a, "upload_deleted", { upload: id, dataset: ds });
  return json({ deleted: ds });
}

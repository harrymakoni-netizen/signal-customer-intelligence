// @vitest-environment node
// D2 upload wizard through the real API: synthetic_alt's CSVs end to end must give byte-identical worklists to
// the CLI build; rejections (size, type, path traversal, missing required field); raw file deleted; roles.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { getIndex } from "@/server/engine-data";
import { setSignalStoreForTests } from "@/server/security/store";
import { resetCapabilityForTests } from "@/server/upload";
import { Client, closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const dir = mkdtempSync(path.join(tmpdir(), "signal-upload-"));
const RAW = path.join(dir, "inputs", "synthetic_alt");
const prevDir = process.env["SIGNAL_DATA_DIR"];

beforeAll(() => {
  process.env["SIGNAL_DATA_DIR"] = dir;
  resetCapabilityForTests();
  testUsers();
});
afterAll(async () => {
  await closeTestStores();
  if (prevDir === undefined) delete process.env["SIGNAL_DATA_DIR"];
  else process.env["SIGNAL_DATA_DIR"] = prevDir;
  delete process.env["SIGNAL_UPLOAD_MAX_MB"];
  setSignalStoreForTests();
  rmSync(dir, { recursive: true, force: true });
});

const post = (c: Client, p: string, body?: unknown) =>
  c.req(p, { method: "POST", body: body ?? {} });
function fileReq(c: Client, id: string, role: string, filename: string, data: Uint8Array) {
  const r = c.req(
    `/api/v1/uploads/${id}/file?role=${role}&filename=${encodeURIComponent(filename)}`,
    { method: "POST", body: "x" },
  );
  return new Request(r.url, {
    method: "POST",
    headers: r.headers,
    body: new Blob([data as BlobPart]),
  });
}
const SPEC = {
  transaction_columns: {
    customer_id: "AcctRef",
    txn_id: "Ref",
    txn_date: "PostedOn",
    txn_type: "Kind",
    txn_status: "State",
    currency: "Ccy",
    amount_native: "Amt",
    fx_rate: "UsdPerUnit",
    amount_usd_supplied: "UsdAmt",
    channel: "Via",
  },
  customer_columns: {
    segment: "Tier",
    kyc_status: "KycFlag",
    customer_status: "AcctState",
    risk_rating: "Risk",
  },
  customer_join_column: "AcctRef",
  date_formats: { txn_date: "%d/%m/%Y" },
  fx_direction: "usd_per_native",
  value_maps: {
    activity_types: ["CARD", "BILL", "CASHIN"],
    bank_initiated_types: ["FEE"],
    audit_types: ["CARD", "BILL"],
    completed_statuses: ["OK"],
    other_statuses: ["DECLINED"],
    kyc_pass: ["Y"],
    kyc_other: ["N"],
    customer_status_pass: ["Open"],
    customer_status_other: ["Frozen"],
    restricted: ["Frozen"],
    credit_block_risk: ["C"],
    risk_other: ["A", "B"],
  },
};

describe("D2 upload wizard", () => {
  it("roles: viewer and rm get 403; admin and supervisor may list", async () => {
    await freshStore();
    for (const r of ["viewer", "rm"])
      expect((await routes.listUploads((await signedIn(r)).req("/u"))).status).toBe(403);
    const b = await (await routes.listUploads((await signedIn("supervisor")).req("/u"))).json();
    expect(b.capability.enabled).toBe(true);
  });

  it("rejects wrong types, path traversal and oversized files", async () => {
    await freshStore();
    const sup = await signedIn("supervisor");
    const { upload } = await (
      await routes.createUpload(post(sup, "/u", { name: "bad_files" }))
    ).json();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(
      (await routes.uploadFile(fileReq(sup, upload.id, "transactions", "x.csv", png), upload.id))
        .status,
    ).toBe(415);
    expect(
      (await routes.uploadFile(fileReq(sup, upload.id, "transactions", "x.exe", png), upload.id))
        .status,
    ).toBe(415);
    expect(
      (
        await routes.uploadFile(
          fileReq(sup, upload.id, "transactions", "../../etc/x.csv", png),
          upload.id,
        )
      ).status,
    ).toBe(400);
    expect(
      (await routes.uploadFile(fileReq(sup, upload.id, "transactions", "a.csv", png), "../up"))
        .status,
    ).toBe(400);
    process.env["SIGNAL_UPLOAD_MAX_MB"] = "0.00001";
    const big = new TextEncoder().encode("a,b\n" + "1,2\n".repeat(100));
    expect(
      (await routes.uploadFile(fileReq(sup, upload.id, "transactions", "x.csv", big), upload.id))
        .status,
    ).toBe(413);
    delete process.env["SIGNAL_UPLOAD_MAX_MB"];
    expect(readdirSync(path.join(dir, "uploads", upload.id))).toEqual([]); // nothing left behind
  });

  it("rejects an empty or interrupted upload with a clear reason", async () => {
    await freshStore();
    const sup = await signedIn("supervisor");
    const { upload } = await (await routes.createUpload(post(sup, "/u", { name: "incomplete_file" }))).json();
    const empty = await routes.uploadFile(fileReq(sup, upload.id, "transactions", "empty.csv", new Uint8Array()), upload.id);
    expect(empty.status).toBe(400);
    expect((await empty.json()).error).toMatch(/empty/);
    const req = fileReq(sup, upload.id, "transactions", "partial.csv", new TextEncoder().encode("a,b\n1,2\n"));
    req.headers.set("content-length", "64");
    const partial = await routes.uploadFile(req, upload.id);
    expect(partial.status).toBe(400);
    expect((await partial.json()).error).toMatch(/incomplete/);
    expect(readdirSync(path.join(dir, "uploads", upload.id))).toEqual([]);
  });

  it("synthetic_alt CSVs through the wizard give byte-identical worklists to the CLI build", async () => {
    execFileSync(".venv/bin/python", ["scripts/gen_synthetic_alt.py", "--out", RAW], { timeout: 60_000 });
    const store = await freshStore();
    const sup = await signedIn("supervisor");
    const c = await routes.createUpload(post(sup, "/u", { name: "synth_wizard" }));
    expect(c.status).toBe(201);
    const { upload } = await c.json();
    const id = upload.id as string;
    for (const [role, f] of [
      ["transactions", "ledger.csv"],
      ["customers", "accounts.csv"],
    ] as const)
      expect(
        (await routes.uploadFile(fileReq(sup, id, role, f, readFileSync(path.join(RAW, f))), id))
          .status,
      ).toBe(200);
    const prof = await (await routes.uploadProfile(post(sup, "/p"), id)).json();
    expect(prof.profile.files[0].suggested).toEqual(SPEC.transaction_columns);
    expect(prof.profile.date.format).toBe("%d/%m/%Y");
    // a missing required field blocks the next step
    const { txn_date: _d, ...noDate } = SPEC.transaction_columns;
    void _d;
    expect(
      (await routes.uploadSpec(post(sup, "/s", { ...SPEC, transaction_columns: noDate }), id))
        .status,
    ).toBe(400);
    expect((await routes.uploadBuild(post(sup, "/b"), id)).status).toBe(409);
    const sp = await routes.uploadSpec(post(sup, "/s", SPEC), id);
    expect(sp.status).toBe(200);
    expect((await sp.json()).discarded).toEqual([]);
    const ing = await routes.uploadIngest(post(sup, "/i", { keep_raw: true }), id);
    expect(ing.status).toBe(403); // keep raw: admin only
    const ok = await routes.uploadIngest(post(sup, "/i"), id);
    expect(ok.status).toBe(200);
    expect((await ok.json()).validation.status).toBe("passed_with_warnings"); // ADJ unknown, as in the CLI run
    expect(existsSync(path.join(dir, "uploads", id, "transactions.csv"))).toBe(false); // raw deleted
    expect((await routes.uploadBuild(post(sup, "/b"), id)).status).toBe(202);
    for (let i = 0; i < 300; i++) {
      const st = (await (await routes.uploadStatus(sup.req("/s"), id)).json()).upload;
      if (st.status !== "building") break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    const st = (await (await routes.uploadStatus(sup.req("/s"), id)).json()).upload;
    expect(st.status).toBe("built");
    const cli = path.resolve("outputs/engine/synthetic_alt");
    const wiz = path.join(dir, "engine", "up_synth_wizard");
    const dates = readdirSync(cli).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    expect(dates.length).toBe(3);
    for (const d of dates)
      expect(
        readFileSync(path.join(wiz, d, "worklist.json")).equals(
          readFileSync(path.join(cli, d, "worklist.json")),
        ),
      ).toBe(true);
    const idx = await getIndex();
    const ds = idx.datasets.find((x) => x.name === "up_synth_wizard")!;
    expect(ds.uploaded).toBe(true);
    const rm = await signedIn("rm");
    const sum = await routes.summary(rm.req("/s"), { dataset: ds.name, asOf: ds.default_as_of });
    expect(sum.status).toBe(200);
    const events = (await store.listAudit()).map((e) => e.event);
    for (const e of [
      "upload_created",
      "upload_file",
      "upload_profiled",
      "upload_mapped",
      "upload_ingested",
      "upload_build_started",
    ])
      expect(events).toContain(e);
    // delete: admin only, removes everything and the dataset disappears
    expect((await routes.uploadDelete(post(sup, "/d"), id)).status).toBe(403);
    expect((await routes.uploadDelete(post(await signedIn("admin"), "/d"), id)).status).toBe(200);
    expect(existsSync(wiz)).toBe(false);
    expect(existsSync(path.join(dir, "datasets", "up_synth_wizard.yaml"))).toBe(false);
    expect((await getIndex()).datasets.some((x) => x.name === "up_synth_wizard")).toBe(false);
    expect(await store.listAudit({ event: "upload_deleted" })).toHaveLength(1);
  }, 600_000);
});

describe("failureMessage", () => {
  it("explains a killed or out-of-memory engine step in plain words", async () => {
    const { failureMessage, OUT_OF_MEMORY_MESSAGE } = await import("@/server/upload");
    expect(failureMessage({ code: null, stderr: "", signal: "SIGKILL" })).toBe(
      OUT_OF_MEMORY_MESSAGE,
    );
    expect(failureMessage({ code: 137, stderr: "", signal: null })).toBe(OUT_OF_MEMORY_MESSAGE);
    expect(
      failureMessage({
        code: 1,
        stderr: "duckdb.OutOfMemoryException: Out of Memory Error",
        signal: null,
      }),
    ).toBe(OUT_OF_MEMORY_MESSAGE);
    expect(failureMessage({ code: 1, stderr: "MemoryError", signal: null })).toBe(
      OUT_OF_MEMORY_MESSAGE,
    );
    expect(failureMessage({ code: 1, stderr: "ValueError: bad file", signal: null })).toBe(
      "ValueError: bad file",
    );
  });
});

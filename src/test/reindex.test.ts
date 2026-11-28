// @vitest-environment node
// Deleting an upload rewrites the uploads index in Node (no Python process). The result must equal what
// engine/build.py write_index produces from the same folders.
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { reindexEngine } from "@/server/upload";

const OUT = join(process.cwd(), "outputs", "engine");

function copySummaries(to: string, only?: string[]) {
  for (const d of readdirSync(OUT, { withFileTypes: true })) {
    if (!d.isDirectory() || (only && !only.includes(d.name))) continue;
    for (const date of readdirSync(join(OUT, d.name), { withFileTypes: true })) {
      const f = join(OUT, d.name, date.name, "summary.json");
      if (!date.isDirectory() || !existsSync(f)) continue;
      mkdirSync(join(to, d.name, date.name), { recursive: true });
      copyFileSync(f, join(to, d.name, date.name, "summary.json"));
    }
  }
}

describe("reindexEngine", () => {
  it("lists every dataset and date like the engine's own index.json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "signal-reindex-"));
    copySummaries(dir);
    const got = await reindexEngine(dir);
    const real = JSON.parse(readFileSync(join(OUT, "index.json"), "utf8"));
    expect(got.datasets).toEqual(real.datasets);
    expect(got.default_dataset).toBe(real.default_dataset);
    expect(JSON.parse(readFileSync(join(dir, "index.json"), "utf8")).datasets).toEqual(
      real.datasets,
    );
    rmSync(dir, { recursive: true, force: true });
  });

  it("drops a deleted dataset, skips folders without summaries, and handles an empty folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "signal-reindex-"));
    copySummaries(dir, ["demo_bank", "synthetic_alt"]);
    mkdirSync(join(dir, "half_deleted", "2026-01-01"), { recursive: true });
    const before = await reindexEngine(dir);
    expect(before.datasets.map((d: unknown) => (d as { name: string }).name)).toEqual([
      "demo_bank",
      "synthetic_alt",
    ]);
    expect(before.default_dataset).toBe("demo_bank");
    rmSync(join(dir, "demo_bank"), { recursive: true, force: true });
    const after = await reindexEngine(dir);
    expect(after.datasets.map((d: unknown) => (d as { name: string }).name)).toEqual([
      "synthetic_alt",
    ]);
    rmSync(join(dir, "synthetic_alt"), { recursive: true, force: true });
    const empty = await reindexEngine(dir);
    expect(empty.datasets).toEqual([]);
    expect(empty.default_dataset).toBeNull();
    rmSync(dir, { recursive: true, force: true });
  });
});

// Seed fictional contacts generated with the synthetic demo transactions. Re-running is safe.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { changeContactState, type FollowUp } from "../src/server/contact-state.ts";
import { catIso } from "../src/server/contact-policy.ts";
import { migrationsFromDisk } from "../src/server/db/migrate.ts";
import { PostgresSignalStore } from "../src/server/security/store-postgres.ts";
import { dbPath, SqliteSignalStore } from "../src/server/security/store.ts";

const raw = process.env.SIGNAL_DATA || "data/raw";
const selected = process.env.SIGNAL_DEMO_DATASET || "synthetic_wallet";
if (!["synthetic_wallet", "demo_bank"].includes(selected)) throw new Error("Choose a bundled synthetic demo dataset.");
const manifest = JSON.parse(
  readFileSync(join(raw, selected, "winback-scenarios.json"), "utf8"),
) as {
  dataset: string;
  simulated: boolean;
  contacts: { pid: string; contact_date: string }[];
};
const engine = process.env.SIGNAL_OUTPUTS_DIR || "outputs/engine";
const index = JSON.parse(readFileSync(join(engine, "index.json"), "utf8")) as {
  datasets: { name: string; engineering_test_only: boolean; default_as_of: string }[];
};
const ds = index.datasets.find(
  (entry) => entry.name === selected && entry.engineering_test_only,
);
if (manifest.dataset !== selected || manifest.simulated !== true || !ds)
  throw new Error("The contact seed supports only generated synthetic demos.");

const directory = JSON.parse(readFileSync(join(engine, ds.name, "directory.json"), "utf8")) as {
  pids: string[];
};
const known = new Set(directory.pids);
const records: FollowUp[] = manifest.contacts.map(({ pid, contact_date }) => {
  const at = Date.parse(`${contact_date}T10:00:00+02:00`);
  if (
    !known.has(pid) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(contact_date) ||
    !Number.isFinite(at) ||
    contact_date > ds.default_as_of
  )
    throw new Error("The generated contact does not match the synthetic engine outputs.");
  const iso = new Date(at).toISOString();
  return {
    id: `fu_simulated_${pid}_${contact_date}`,
    pid,
    as_of: ds.default_as_of,
    channel: "sms",
    outcome: "sent",
    note: "",
    campaign: null,
    next_follow_up: null,
    done: true,
    by: {
      id: "simulated-seed",
      username: "simulated-seed",
      name: "Simulated demo officer",
      role: "rm",
    },
    created_at: iso,
    contacted_at: iso,
    contacted_at_cat: catIso(at),
    simulated: true,
    message_text: "Hello, is there anything we can help you with regarding your account?",
    outside_contact_limits: [],
  };
});
const url = process.env.DATABASE_URL;
const store = url
  ? await PostgresSignalStore.open(url, null, await migrationsFromDisk())
  : await SqliteSignalStore.open(dbPath());
try {
  const added = await changeContactState(store, ds.name, (state) => {
    const existing = new Set(state.entries.map((entry) => entry.id));
    const missing = records.filter((entry) => !existing.has(entry.id));
    return {
      result: missing.length,
      ...(missing.length ? { state: { ...state, entries: [...state.entries, ...missing] } } : {}),
    };
  });
  if (added === undefined) throw new Error("The contact log changed. Run the seed again.");
  if (added) {
    await store.appendAudit({
      event: "simulated_contacts_seeded",
      pid: null,
      user_id: null,
      username: "simulated-seed",
      role: null,
      ip_hash: null,
      details: JSON.stringify({ dataset: ds.name, count: added, simulated: true }),
    });
  }
  console.log(`Added ${added} simulated contacts for ${ds.name}.`);
} finally {
  await store.close();
}

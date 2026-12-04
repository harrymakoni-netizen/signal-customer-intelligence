import type { SignalStore } from "./security/store.ts";

export const CHANNELS = ["call", "message", "email", "visit", "sms", "whatsapp"] as const;
export const OUTCOMES = [
  "reached",
  "no_answer",
  "call_back",
  "interested",
  "not_interested",
  "issue_resolved",
  "opt_out",
  "sent",
] as const;

export interface FollowUp {
  id: string;
  pid: string;
  as_of: string;
  channel: (typeof CHANNELS)[number];
  outcome: (typeof OUTCOMES)[number];
  note: string;
  campaign: string | null;
  next_follow_up: string | null;
  done: boolean;
  by: { id: string; username: string; name: string; role: string };
  created_at: string;
  contacted_at?: string;
  contacted_at_cat?: string;
  message_text?: string;
  simulated?: boolean;
  outside_contact_limits?: string[];
}

export const contactTime = (contact: FollowUp) => contact.contacted_at ?? contact.created_at;

interface ContactState {
  entries: FollowUp[];
  opted_out: Record<string, string>;
}

const key = (ds: string) => `followups:${ds}`;

function decode(raw: string | null): ContactState {
  if (!raw) return { entries: [], opted_out: {} };
  const value: ContactState | FollowUp[] = JSON.parse(raw);
  return Array.isArray(value) ? { entries: value, opted_out: {} } : value;
}

export async function readContactState(store: SignalStore, ds: string): Promise<ContactState> {
  return decode(await store.getSetting(key(ds)));
}

/** A losing concurrent writer must recheck limits against the new log before writing. */
export async function changeContactState<T>(
  store: SignalStore,
  ds: string,
  edit: (state: ContactState) => { result: T; state?: ContactState },
): Promise<T | undefined> {
  for (let i = 0; i < 5; i++) {
    const before = await store.getSetting(key(ds));
    const next = edit(decode(before));
    if (!next.state || (await store.casSetting(key(ds), before, JSON.stringify(next.state))))
      return next.result;
  }
  return undefined;
}

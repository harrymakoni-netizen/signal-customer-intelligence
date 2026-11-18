// "Data unlocks": what the data-ready modules give on this dataset, and what data would switch the rest on.
// Everything is derived from existing engine outputs (modules.json and intake.json's column mapping); no
// engine change and no customer data. Blocker kinds:
//   missing_field  the module's field is not in the dataset's column mapping
//   data_quality   the field is mapped but fails its consistency check (balance_after < 95% consistent)
//   data_recency   the field is mapped but there are too few recent or qualifying customers
import type { ModulesFile } from "./engine-data";

export type BlockerKind = "missing_field" | "data_quality" | "data_recency";

/** Fields each module needs (any one of them is enough for fee_tax). */
export const MODULE_FIELDS: Record<string, string[]> = {
  winback: [],
  onboarding: ["onboarding_date"],
  recurring: ["payee_id"],
  fee_tax: ["fee_for_txn_id", "tax_amount"],
  balance: ["balance_after"],
};

/** Plain-language business question and the data fix, per module (shown on cards and in the data request). */
export const MODULE_TEXT: Record<string, { question: string; fix: Record<BlockerKind, string> }> = {
  winback: {
    question:
      "Which customers who have been silent for 90+ days are most worth a win-back call first?",
    fix: {
      missing_field: "",
      data_quality: "",
      data_recency:
        "A longer history in which at least 200 customers came back after 90+ days of silence, so a return likelihood can be fitted and validated.",
    },
  },
  onboarding: {
    question: "Which new customers need an onboarding check-in before they go quiet?",
    fix: {
      missing_field: "Add onboarding_date (the date each customer relationship started).",
      data_quality: "Provide valid onboarding dates.",
      data_recency:
        "Provide an extract that includes customers onboarded in the last 180 days before the scoring date.",
    },
  },
  recurring: {
    question:
      "Whose recurring payments (salary, debit orders, bills) stopped while other activity continues, an early sign of moving their main banking?",
    fix: {
      missing_field:
        "Add payee_id (the payee or beneficiary of each payment), so the same recurring payee can be recognised month after month.",
      data_quality: "Provide consistent payee identifiers across months.",
      data_recency:
        "Provide enough months of payments for at least 10 customers to show a recurring payee.",
    },
  },
  fee_tax: {
    question:
      "Which customers pay the most in fees and taxes relative to their activity, and is it rising?",
    fix: {
      missing_field:
        "Add fee_for_txn_id (links each fee row to the transaction that caused it) and/or tax_amount on each transaction.",
      data_quality: "Link fee rows to existing transaction ids.",
      data_recency: "Provide fees or taxes within the last 90 days before the scoring date.",
    },
  },
  balance: {
    question:
      "Whose balance is in a sustained drawdown, an early sign of financial stress or of moving funds?",
    fix: {
      missing_field: "Add balance_after (the account balance after each transaction).",
      data_quality: "Provide balances that reconcile with transactions.",
      data_recency: "Provide balances for the 90 days before the scoring date.",
    },
  },
};

export const KIND_LABEL: Record<BlockerKind, string> = {
  missing_field: "Missing field",
  data_quality: "Data quality",
  data_recency: "Data recency or volume",
};

/** Work in the paper that is NOT built: listed separately, never with a status or a preview. */
export const ROADMAP_NOT_BUILT = [
  {
    title: "Primary-bank share",
    text: "Share of salary and debit orders that run through this bank, to tell a main-bank customer from a secondary one.",
  },
  {
    title: "Survival models and extra horizons",
    text: "Time-to-inactivity models and horizons beyond 90 days (30, 60, 180).",
  },
  {
    title: "Adaptive action selection",
    text: "Learning which action works best for which customer from recorded pilot outcomes.",
  },
];

export interface UnlockCard {
  id: string;
  title: string;
  enabled: boolean;
  question: string;
  requirement: string;
  detail: string; // the engine's own status line
  adds: string;
  blocker: null | { kind: BlockerKind; label: string; fields: string[]; fix: string };
}

export interface UnlocksSummary {
  active: number;
  total: number;
  missing_field: { id: string; fields: string[] }[];
  data_quality: { id: string; detail: string }[];
  data_recency: { id: string; detail: string }[];
  text: string;
}

/** Classifies each blocked module from the column mapping and the engine's module report. */
export function classify(modules: ModulesFile["modules"], mapped: Set<string>): UnlockCard[] {
  return modules.map((m) => {
    const fields = MODULE_FIELDS[m.id] ?? [];
    const text = MODULE_TEXT[m.id];
    let blocker: UnlockCard["blocker"] = null;
    if (!m.enabled) {
      const present = fields.filter((f) => mapped.has(f));
      const rate = (m as { consistency_rate?: number | null }).consistency_rate;
      const kind: BlockerKind =
        fields.length > 0 && present.length === 0
          ? "missing_field"
          : typeof rate === "number" && rate < 0.95
            ? "data_quality"
            : "data_recency";
      blocker = {
        kind,
        label: KIND_LABEL[kind],
        fields: kind === "missing_field" ? fields : present,
        fix: text?.fix[kind] ?? "",
      };
    }
    return {
      id: m.id,
      title: m.title,
      enabled: m.enabled,
      question: text?.question ?? m.adds,
      requirement: m.requirement,
      detail: m.detail,
      adds: m.adds,
      blocker,
    };
  });
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The summary strip, computed from the cards (never written by hand). */
export function summarize(cards: UnlockCard[]): UnlocksSummary {
  const by = (k: BlockerKind) => cards.filter((c) => c.blocker?.kind === k);
  const missing = by("missing_field").map((c) => ({ id: c.id, fields: c.blocker!.fields }));
  // short reason for the strip; the card and the data request carry the engine's full check
  const quality = by("data_quality").map((c) => ({
    id: c.id,
    detail: `${c.blocker!.fields.join("/")} fails ${c.id === "balance" ? "reconciliation" : "its consistency check"}`,
  }));
  const recency = by("data_recency").map((c) => ({ id: c.id, detail: c.detail }));
  const active = cards.filter((c) => c.enabled).length;
  const parts = [`${active} of ${cards.length} active on this extract`];
  if (missing.length)
    parts.push(
      `${plural(missing.length, "needs", "need")} new fields (${missing.map((m) => m.fields.join("/")).join("; ")})`.replace(
        /^(\d+) needs new fields/,
        "$1 needs a new field",
      ),
    );
  // data quality and data recency share one clause: "better or more recent data"
  const fixable = [...quality, ...recency];
  if (fixable.length) {
    const what =
      quality.length && recency.length
        ? "better or more recent data"
        : quality.length
          ? "better data"
          : "more recent data";
    parts.push(
      `${plural(fixable.length, "needs", "need")} ${what} (${fixable.map((x) => x.detail).join("; ")})`,
    );
  }
  return {
    active,
    total: cards.length,
    missing_field: missing,
    data_quality: quality,
    data_recency: recency,
    text: parts.join(" · "),
  };
}

/** One row per blocked module for the data request (no customer data). */
export function requestRows(cards: UnlockCard[]) {
  return cards
    .filter((c) => c.blocker && c.blocker.fix)
    .map((c) => ({
      module: c.title,
      kind: c.blocker!.label,
      fields: c.blocker!.fields.join(" / "),
      fix: c.blocker!.fix,
      why: c.detail,
      question: c.question,
    }));
}

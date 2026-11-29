// Plain-language labels for business screens. Internal codes (rm, Help, ...) stay in the API and in exports.
import type { Role } from "./api-client";
import { ROLE_NAMES } from "./role-names";

export const ROLE_LABEL: Record<Role, string> = ROLE_NAMES; // edit src/lib/signal/role-names.ts to rename a role
/** The order roles are listed in ("View as", user forms): Relationship, Marketing, Branch, IT, Head Office. */
export const ROLE_ORDER: Role[] = ["rm", "viewer", "supervisor", "admin", "executive"];

/** The five actions in words a relationship manager would use. */
export const ACTION_LABEL: Record<string, string> = {
  Help: "Check in: gone quiet",
  "Service first": "Fix an issue first",
  Sell: "Offer a product (needs approval)",
  Investigate: "Account control check",
  Wait: "No action needed yet",
};
export const ACTION_HELP: Record<string, string> = {
  Help: "Silent much longer than their own usual rhythm. A service call, not a sales call.",
  "Service first":
    "There is a product that fits, but their KYC or account status needs fixing first.",
  Sell: "A healthy, valuable customer with a product gap. A Branch Manager approves before anyone offers it.",
  Investigate: "The account is restricted but still transacting. Check the restriction is applied.",
  Wait: "Nothing to do yet, or not enough history to say.",
};
export const actionLabel = (a: string | null | undefined) => (a ? (ACTION_LABEL[a] ?? a) : "—");

export const STAGE_STYLE: Record<string, string> = {
  "At risk": "bg-destructive/10 text-destructive",
  "Early warning": "bg-warning-soft text-warning",
  Dormant: "bg-muted text-foreground",
};
export const STAGE_HELP: Record<string, string> = {
  "Early warning": "Silent for a third of their dormancy threshold (30 days on a 90-day account).",
  "At risk": "Silent for two-thirds of their dormancy threshold (60 days on a 90-day account).",
  Dormant: "Went dormant in the last 30 days.",
};
export const TIER_HELP =
  "Value tier by estimated fee revenue: High is the top 10% of active customers, Mid the next 30%, Standard the rest.";
export const REVENUE_LABEL = "Estimated fee revenue; excludes interest, balances and float.";
export const AT_RISK_HELP =
  "Estimated yearly fee revenue × the share of similar customers (same risk level) who were still silent 90 days later.";
export const LOST_HELP =
  "Estimated yearly fee revenue of customers who went dormant in the last 12 months.";
export const ARPU_HELP = "Average estimated yearly fee revenue per active customer.";

export const usd = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined
    ? "—"
    : `US$${v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
export const usdCell = (c: { value: number | null; suppressed: boolean } | undefined) =>
  !c ? "—" : c.suppressed ? "<10 customers" : usd(c.value);
export const countCell = (c: { value: number | null; suppressed: boolean } | undefined) =>
  !c ? "—" : c.suppressed ? "<10" : c.value!.toLocaleString("en-US");

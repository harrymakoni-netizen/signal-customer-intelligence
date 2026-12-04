export const CONTACT_LIMITS = {
  timezone: "CAT",
  quiet_start: "21:00",
  quiet_end: "07:00",
  days_between_contacts: 7,
} as const;

const CAT_OFFSET_MS = 2 * 60 * 60 * 1000;
const WEEK_MS = CONTACT_LIMITS.days_between_contacts * 24 * 60 * 60 * 1000;

export function catIso(ms: number): string {
  return new Date(ms + CAT_OFFSET_MS).toISOString().replace(/Z$/, "+02:00");
}

export function contactLimitReasons(
  at: number,
  optedOutAt: string | undefined,
  otherContacts: string[],
): string[] {
  const localTime = catIso(at).slice(11, 16);
  const reasons: string[] = [];
  if (optedOutAt && Date.parse(optedOutAt) <= at)
    reasons.push("Customer asked not to be contacted.");
  if (localTime >= CONTACT_LIMITS.quiet_start || localTime < CONTACT_LIMITS.quiet_end)
    reasons.push("Quiet hours are 21:00 to 07:00 CAT.");
  if (otherContacts.some((contact) => Math.abs(at - Date.parse(contact)) < WEEK_MS))
    reasons.push("A contact was already recorded within seven days.");
  return reasons;
}

export function containsAccountOrId(text: string, pid: string): boolean {
  const noIsoDates = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, "");
  return (
    new RegExp(`\\b${pid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text) ||
    /\b(?:[A-Z]{1,3}[- ]?)?\d(?:[- .]*\d){4,}(?:[- ]?[A-Z]{1,2})?\b/i.test(noIsoDates) ||
    /\b(?:account|national\s+id|customer\s+id|id)\s*(?:no\.?|number|#|:)?\s*(?:[A-Z]{1,5}[- ]?)?\d{3,}/i.test(noIsoDates)
  );
}

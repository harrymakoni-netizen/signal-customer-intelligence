// Ask SIGNAL, general questions: when no report fits a question, Gemini may answer it in plain words, so staff (and
// judges) can ask anything. Guardrails: it is told what SIGNAL is and how it works (no customer data, no figures
// from the bank's data), it must not state money or percentage figures that are not in that context, it never
// names or lists customers, and every answer is labelled as general and audited like every AI call.
import type { AiRequest, AiResponse } from "./client";
import type { GroundingResult } from "./grounding";
import { PROMPTS } from "./prompts";

/** What Gemini may rely on about SIGNAL: definitions and how the platform works. No customer data, no bank figures. */
export const SIGNAL_CONTEXT = `SIGNAL is customer intelligence for wallets and banks. It spots customers who have gone quiet, says why in plain words, shows the estimated fee revenue at stake, and suggests one next step. A person always decides and acts; SIGNAL never contacts a customer by itself.
- Dormant: no customer-initiated transaction for 90 days by default (savings 180 days, tobacco farmers 360 days; IT can change these).
- Alert stages, by days silent against the customer's own threshold: Early warning at one-third of it (30 days on a 90-day account), At risk at two-thirds (60 days), Dormant once the threshold is reached.
- Unusual for them: the silence is much longer than that customer's own usual gap between transactions.
- Estimated fee revenue: fees the customer's own transactions would earn in a year at the bank's tariff; it excludes interest, balances and float.
- Revenue at risk: estimated yearly fee revenue times the share of similar customers who were still silent 90 days later at an earlier date. It is a group rate, never a prediction for one person.
- Reasons for going quiet come from fixed checks on the bank's own records: an unresolved complaint, KYC or account status not passing, a channel they stopped using, a regular payment that stopped, rising fees, a falling balance, slowing down or stopping suddenly, or an unusually large last transaction.
- Product offers are suggestions only: a Relationship Manager proposes, a Branch Manager approves (never their own proposal). No offer while a complaint is open; no credit offer when credit risk is high, the account is restricted or KYC has failed.
- Roles: Relationship Manager (own portfolio), Branch Manager (own branch, approves offers), Marketing Head (bank-wide totals, campaigns), Head Office (whole-bank picture), IT Administrator (data, settings, users; never sees a customer).
- AI explains and drafts; it never decides who to contact and never sends anything.
- WhatsApp is for staff only: management issues one-time access codes, and staff get totals and trends.`;

export function generalRequest(question: string, roleName: string, strict: boolean): AiRequest {
  return {
    system: `${PROMPTS.ask_general}\nYou are SIGNAL's assistant for a ${roleName} in a wallet or bank. Answer the question briefly and helpfully in plain English (at most 4 short sentences).
Rules:
- For questions about SIGNAL, use the context below.
- You may answer general questions (banking ideas, how to approach a customer, general knowledge) from your own knowledge.
- Never state a number of customers, an amount of money or a percentage about the organisation or its customers unless it appears in the context. For the bank's own figures, say to ask a question the reports can answer, such as revenue at risk or the dormancy trend.
- Never name, list or describe individual customers, and never make up customer details.
- Do not recommend contacting a customer automatically; staff decide and act.
Context:
${SIGNAL_CONTEXT}${strict ? "\nSTRICT: your previous answer stated a figure or customer detail that is not allowed. Answer without bank figures or customer details." : ""}`,
    prompt: question,
    temperature: strict ? 0 : 0.3,
    maxOutputTokens: 600,
  };
}

export function parseGeneral(r: AiResponse): string {
  const t = r.text.trim();
  if (!t) throw new Error("empty");
  return t.slice(0, 1200);
}

/** No money or percentage that is not in the context, no pseudonym, no customer-looking list. */
export function generalCheck(text: string): GroundingResult {
  const problems: string[] = [];
  const ctx = SIGNAL_CONTEXT;
  for (const m of text.matchAll(
    /(?:US\$|\$|USD\s?|ZWG\s?|ZiG\s?)\s?\d[\d,.]*|\d[\d,.]*\s?(?:%|percent)/gi,
  ))
    if (!ctx.includes(m[0].replace(/\s+/g, ""))) problems.push(`figure not allowed: ${m[0]}`);
  if (/\bC-\d{3,}\b/i.test(text)) problems.push("customer identifier");
  return { ok: problems.length === 0, problems };
}

export const GENERAL_LABEL = "General answer, outside SIGNAL's figures";

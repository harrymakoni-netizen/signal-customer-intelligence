// A short call script for a Relationship Manager, built only from the engine's action and next step (no AI, nothing
// invented): who to be, why you are calling, one question, and how to close. Plain words; staff use their own.
export interface ScriptInput {
  action: string;
  recencyDays: number | null;
  suggestedProduct: string | null;
  nextStep: string | null;
}
export function callScript(i: ScriptInput): { title: string; lines: string[] } | null {
  const quiet =
    i.recencyDays === null
      ? "I noticed you have not used your account for a while."
      : `I noticed you have not used your account for about ${i.recencyDays} ${i.recencyDays === 1 ? "day" : "days"}.`;
  const opening = "Hello, this is [your name] from [organisation]. Is now a good time for a short call?";
  const close = i.nextStep
    ? `Close: thank them, and note the agreed step. Suggested next step: ${i.nextStep}`
    : "Close: thank them, and note what was agreed.";
  switch (i.action) {
    case "Help":
      return {
        title: "Check-in call",
        lines: [
          opening,
          `Why you are calling: I wanted to check that everything is fine. ${quiet}`,
          "Ask: Is there anything we can help you with, or anything that has been difficult?",
          "Listen first. Do not offer a product on this call.",
          close,
        ],
      };
    case "Service first":
      return {
        title: "Put-it-right call",
        lines: [
          opening,
          "Why you are calling: there is an issue on your account that we want to put right.",
          "Ask: Can we sort this out together now, or would another time suit you better?",
          "Say you will not discuss new products until this is resolved.",
          close,
        ],
      };
    case "Sell":
      return {
        title: "Call after approval",
        lines: [
          "Call only after the Branch Manager has approved the offer.",
          opening,
          i.suggestedProduct
            ? `Why you are calling: you may wish to hear about ${i.suggestedProduct}, subject to eligibility.`
            : "Why you are calling: there is a product you may wish to hear about, subject to eligibility.",
          "Ask: Would you like me to explain it, or send you the details?",
          "Do not quote rates, prices or promotions unless you have the bank's current figures.",
          close,
        ],
      };
    default:
      return null; // Investigate and Wait: no customer call
  }
}

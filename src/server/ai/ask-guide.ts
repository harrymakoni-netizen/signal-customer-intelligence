// Ask SIGNAL, the built-in guide: plain answers to "what does this mean" and "how does this work" questions about
// SIGNAL itself. They are fixed text (no AI, no figures from the bank's data), so they answer the same way whether
// Gemini is on, off or at its limit. Anything else goes to the reports or, when AI is on, to a labelled general answer.

interface Entry {
  match: RegExp;
  answer: string;
}

const ENTRIES: Entry[] = [
  {
    match: /unusual for (them|the customer|a customer)|what does .?unusual/i,
    answer:
      "“Unusual for them” means the silence is much longer than that customer's own usual gap between transactions. Someone who normally transacts every week and has been quiet for two months stands out far more than someone who always transacts once a quarter. It compares the customer with their own history, not with other customers.",
  },
  {
    match: /stopped suddenly/i,
    answer:
      "“Stopped suddenly” means the customer was transacting regularly and then went quiet for at least 30 days with no gradual slowdown. That often points to a change such as a problem with the account or channel, a move to another bank, or a change in circumstances. It is a possible reason, not a certainty: a friendly check-in call is the way to find out.",
  },
  {
    match:
      /(open|start|begin|handle).{0,40}(call|conversation|chat)|how (should|do|can) i (call|talk|speak|approach)/i,
    answer:
      "Open warmly and keep it short: say who you are, that you are checking in because you have not seen them in a while, and ask whether everything is working for them. Listen first. Mention a product only if the customer raises a need, and never read out figures or scores. The customer's profile has a short call script you can use as a guide, in your own words. Afterwards, record the call in the Contact log with the outcome and, if needed, a follow-up date.",
  },
  {
    match:
      /complaint.{0,60}(block|stop|prevent|hold|offer)|(block|stop|prevent|hold).{0,40}offer.{0,40}complaint/i,
    answer:
      "An unresolved complaint means the customer is unhappy right now. Offering a product at that moment feels tone-deaf and can make things worse. So SIGNAL holds product offers while a complaint is open and puts “Service first” instead: fix the problem, then the offer can follow.",
  },
  {
    match:
      /(what is|what are|what's|what does|explain|define|meaning of|mean by)\b.{0,40}early warning|early warning.{0,20}\bmean/i,
    answer:
      "An early warning is the first alert stage. The customer has been silent for one-third of their own dormancy threshold, which is 30 days on a 90-day account. The next stages are At risk at two-thirds (60 days) and Dormant once the threshold is reached. It is the best moment to reach out, while a call can still make a difference.",
  },
  {
    match:
      /who (approves|signs off|reviews|decides).{0,40}(offer|proposal|product)|who can approve/i,
    answer:
      "A Relationship Manager proposes a product offer and a Branch Manager approves or declines it, never their own proposal. Nothing is sent to the customer by SIGNAL: once an offer is approved, the Relationship Manager contacts the customer themselves and records it in the Contact log.",
  },
  {
    match: /before approving|before (i )?(approve|sign off)|what (should|do) i (check|look)/i,
    answer:
      "Check that the reason for the offer makes sense for this customer, that they are not already holding the product, and that the product is in the bank's catalogue. SIGNAL already holds offers when a complaint is open, the account is restricted or credit risk is high, so use your judgement on the rest: does this feel right for this person right now? You can approve or decline with a reason, and both are recorded.",
  },
  {
    match:
      /(approve|review|sign off).{0,30}(my own|own proposal)|why can.?t i approve|four.?eyes|two people|second person/i,
    answer:
      "It is the four-eyes rule: no one approves their own proposal. A Relationship Manager proposes, a different person, the Branch Manager, approves, and both steps are written to the audit log. A second pair of eyes catches mistakes and protects both the customer and the bank.",
  },
  {
    match: /(what|explain|define|mean).{0,40}revenue at risk|revenue at risk.{0,20}\bmean/i,
    answer:
      "Revenue at risk is the customer's estimated yearly fee revenue multiplied by the share of similar customers who were still silent 90 days later at an earlier date. It is a group rate, never a prediction for one person. Estimated fee revenue means the fees the customer's own transactions would earn in a year at the bank's tariff; it excludes interest, balances and float.",
  },
  {
    match:
      /(when|what).{0,40}(counted as|considered|is a customer|does a customer|make a customer).{0,30}dormant|what is dormant|define dormant|what does dormant/i,
    answer:
      "A customer is dormant when they have made no transaction of their own for 90 days by default: 180 days for savings accounts and 360 days for tobacco farmers, because their patterns are slower. IT can change these thresholds. Fees and interest the bank charges do not count as activity.",
  },
  {
    match: /what happens (after|when|once).{0,30}approv/i,
    answer:
      "The offer shows as approved on the customer's profile and the decision is written to the audit log. SIGNAL contacts no one: the Relationship Manager contacts the customer themselves, by phone, message or email, and records the contact and any follow-up date in the Contact log.",
  },
];

/** A fixed guide answer for "what does this mean / how does this work" questions, or null when none fits. */
export function guideAnswer(question: string): string | null {
  const q = question.trim();
  for (const e of ENTRIES) if (e.match.test(q)) return e.answer;
  return null;
}

export const GUIDE_LABEL = "From SIGNAL's built-in guide";

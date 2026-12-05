# SIGNAL — see who went quiet and plan the next contact

Wallet and bank retention officers need to decide which customers to check on and when. A common workaround is to export a ledger, compare activity in a spreadsheet, build a call list and track responses separately. That makes a simple question hard to answer consistently. Who should I contact today, and how will I know whether they came back?

SIGNAL gives a retention officer three things on one screen. They can see how many customers crossed their inactivity threshold this month, the estimated monthly fee revenue at risk, and the ten customers to call first. Open a customer, draft a message, then review it and send a **simulation**. Staff can also log a call they already made. The engine checks whether each contacted customer made a completed customer-initiated transaction within 30 days. The dashboard shows how many were contacted, how many returned and their estimated yearly fees. Campaign reporting can show the corresponding control-group return rate.

We built the demo with a fictional Zimbabwe wallet in USD and ZWG. It includes urban and rural customers, agents, merchants, airtime, bills, person-to-person transfers, cash-in, cash-out and merchant purchases. In **Impact**, staff can see which customers in their scope stopped buying from a simulated merchant. The contact seed, ledger, exchange rates and fee estimates are synthetic or simulated. They demonstrate the workflow and measurement method. They establish no real commercial impact.

CAIMEX is SIGNAL's default AI provider. The adapter calls CAIMEX's chat-completions API and routes shorter work, such as service-message drafts, to a smaller model (mistral-small-2603). Longer work, such as report narratives, uses a stronger one (mistral-large-4-0). IT sees a routing table, the provider in use, and token counts and estimated cost by task. Every AI output is labelled, checked against the supplied figures, and falls back to plain template text if CAIMEX is slow or down. A deterministic simulator exercises the prompts and checks offline in tests.

The Python engine makes the recommendations. The AI explains the evidence and drafts words for a person to check. Customers can opt out. Server rules stop simulated sends between 21:00 and 07:00 CAT or within seven days of another contact. Relationship and Branch Managers see the customers in their assigned portfolios or branches. Management sees rounded aggregates and IT can inspect service status without opening profiles. Real use would require an organisational data-protection review.

Next we would benchmark both CAIMEX model tiers on real task quality and cost. An organisation could then run a controlled pilot to measure whether the outreach changes return rates, also tracking cost and opt-outs. SIGNAL builds on an existing codebase. The neutral wallet, provider adapter, win-back flow and presentation work are documented in the branch history.

## Screenshots to capture

1. **My customers** at 390 pixels wide, including the synthetic tag, monthly figures and ranked list.
2. A fictional customer’s editable simulated AI draft and visible contact rules.
3. The simulated send confirmation and the contact-history entry.
4. **Impact** with simulated contact and return counts plus estimated yearly fees.
5. The simulated merchant purchase-gap selector.
6. IT **AI usage** and **System status**, with the provider state visible and no credentials in frame.


7. Marketing Head’s **What your data supports** panel, with the clearly labelled synthetic dataset and a mix of active and unavailable features.
8. An RM customer profile showing the exact blocked field under **Risk now**.

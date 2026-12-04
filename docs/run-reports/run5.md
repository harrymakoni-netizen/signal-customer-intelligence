# Run 5: what the judges asked for, plus one sign-in for the demo

Branch `claude/practical-cori-z6h2we` (not merged). Each step below is its own commit.

## What changed

1. **Demo role switch ("View as").**
   - You sign in once with any demo account and switch between the four roles from the header.
   - The switch happens on the server: SIGNAL issues a real session for that role's demo account, so every
     role rule and portfolio still applies. The IT Administrator still can't open a customer.
   - It is off unless `SIGNAL_DEMO_SWITCH=true`. `npm run demo` turns it on locally; on Render, set it in the
     environment. Every switch is written to the audit log.
   - Also fixed: "Data quality" was on the Marketing Head's menu but the server refused it. It is now on the
     Branch Manager's menu.
2. **An unresolved complaint comes first** (engine rule 6, `SVC_OPEN_ISSUE`).
   - When the customer has an unresolved complaint or service issue from the last 180 days, a check-in or a
     product offer becomes "Fix an issue first", with no offer.
   - On the demo bank, 52 customers moved: 49 from check-in and 3 from offer. the historical bank is unchanged, because
     its extract has no complaints.
   - "What would change this" now says "Becomes … once the complaint is resolved".
3. **The customer profile explains the silence.**
   - "Possible reasons in the data", built only from records up to the scoring date:
     - an unresolved complaint;
     - KYC or account status not passing;
     - a main channel stopped;
     - a regular payment stopped;
     - fees up;
     - the balance falling.
   - When none apply, it says "No warning signs in the data." It never guesses about the customer's life.
   - It also shows the channels used in the last 90 days and before, "Not on internet banking", products
     held, and the product that fits (for an offer, with "a Branch Manager approves").
4. **Suggested next step.**
   - The engine picks one concrete step that follows the action, for example "Resolve the open complaint
     first. No product offer yet.", "Call to check in and ask about Internet Banking (last used 19 March
     2026)." or "Propose Fixed Deposit for Branch Manager approval".
   - It is shown at the top of "Next best actions", with or without AI.
   - The AI case note always ends with the same step, word for word. AI text that pushes an offer when the
     action is not "Offer a product" is rejected.
5. **Demo scenarios page** (Relationship and Branch Manager menus, synthetic data only).
   - Four story customers, each picked from SIGNAL's own results by a fixed rule, inside the demo Relationship
     Manager's portfolio:
     - gone quiet with an open complaint;
     - stopped paying a regular bill;
     - valuable and stable, with a product gap;
     - left internet banking.
   - Each opens the full profile: reasons, next step, AI note and WhatsApp.

Tests: pytest 282 passed; vitest 321 passed (7 skipped); type-check, lint and build clean. The browser run
covered: sign in once, load the demo bank, open all four scenarios at 1440 px and 390 px, then switch to
Branch Manager. There were no errors and no horizontal scroll.

## Still not done (from the old stage plan)

- The alert inbox (bell icon) and the "open complaint on a high-value customer" alert.
- The historical bank product catalogue and product-fit rules: they need `docs/historical-bank_products.txt`.
- The first-login guided tour.
- A call script in the drafts.
- Uploading service events through the wizard.
- The product-gap scenario offers a Fixed Deposit. No customer in the demo Relationship Manager's portfolio is
  suggested a Foreign Currency Account, and the scenario picks real engine output rather than forcing one.

## A 10-minute click path

Before you start: on Render, set `SIGNAL_DEMO_SWITCH=true` (and AI on if you want the case note). Sign in as
`rm.demo`.

1. **Marketing Head (1.5 min).** View as → Marketing Head.
   - The overview: the fee-income line, then the churn trend by month and currency ("2.4% in November 2025
     rising to 25.6% by October 2026").
   - Revenue at risk and revenue lost.
2. **Reports (1 min).** Reports → Revenue at risk and lost → Branch: Harare Main → CSV. With AI on, ask
   SIGNAL "How much fee revenue is at risk in Harare Main?"; the answer matches the report.
3. **Campaign (30 s).** Campaign lists → Segment SME → name it → Send as leads.
4. **Relationship Manager (4 min).** View as → Relationship Manager → Load demo bank.
   - My customers: today's alerts, campaign leads, and the ranked list with revenue at stake.
   - Demo scenarios → Scenario 1, "Gone quiet with an open complaint", → Open customer. Show:
     - Risk now: "Fix an issue first", and the reason "Unresolved complaint since …";
     - Suggested next step: "Resolve the open complaint first. No product offer yet.";
     - money, how long similar customers stay quiet, channels and products;
     - the AI case note;
     - WhatsApp: send the check-in template, tap "Please call me" as the customer, reply with a quick reply,
       then "Done: record contact note".
   - Back → Scenario 3 (product gap) → propose the offer.
5. **Branch Manager (1.5 min).** View as → Branch Manager: branch overview, approve the offer, Audit log
   (every switch, message and decision is there).
6. **IT Administrator (1 min).** View as → IT Administrator:
   - Settings: dormancy thresholds by account type, the tariff table and the ZiG rate.
   - Users: who sees which branch or portfolio.
   - Point out that IT cannot open a customer.

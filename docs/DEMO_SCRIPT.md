# Econet demo run of show

The 2026 public Devpost page gives the deadline as **Tuesday 8 December at 14:00 CAT**. The public rules and overview do not specify a video length, repository visibility, how prior work is handled, or whether a person can enter with multiple teams. The three- and five-minute versions below are rehearsal lengths. Confirm submission details with the organisers and disclose SIGNAL’s prior work. [2026 event overview](https://econet-e-novate-hackathon-2026.devpost.com/) · [Official rules](https://econet-e-novate-hackathon-2026.devpost.com/rules)

## Prepare once

Install dependencies with `bun install --frozen-lockfile` and `make venv`. Start the local presentation with `DEMO_MODE=1 npm run demo`. Stop the running demo and use `npm run demo:reset` before another full rehearsal to restore the synthetic contacts and clear the local demo log. Open the sign-in page and select **Enter demo**. Leave **Synthetic wallet** selected.

Record during the permitted contact window, 07:00 up to 21:00 CAT. A contact in the last seven days will block another simulation on the same customer. Use another customer from the ranked list when rehearsing without a reset. Keep quiet hours and opt-out handling in effect during the demonstration.

For the data walkthrough, switch to **Marketing Head** and show **What your data supports**. On the synthetic wallet, channel shift and merchant purchase gaps are active. The other four features explain the field or history they need. Switch back to **Relationship Manager**, open a customer, and show the `onboarding_date` note under **Risk now**. In the longer walkthrough, switch to **IT Administrator → Data requirements** and open the printable request.

## Three minutes

| Time | Show and say |
|---|---|
| 0:00–0:25 | Introduce a wallet or bank retention officer. They may have to compare transaction exports in a spreadsheet, prioritise calls by hand and track responses separately. |
| 0:25–1:05 | Click **Enter demo**. Point to customers who went quiet, estimated monthly fees at risk, and the ten customers to call. Open the first eligible customer. |
| 1:05–1:40 | Click **Draft message**. Read the **AI draft, check before use** and **Simulated** labels. Explain the CAIMEX adapter’s small and strong tiers and point out that this rehearsal uses the offline simulator. Edit the draft if needed and click **Send simulated message**. Show it in the contact log. |
| 1:40–2:10 | Show the opt-out, quiet hours and seven-day contact limit. Explain who can open a profile and which figures are rounded for management. |
| 2:10–3:00 | Open **Impact**. Show contacted, returned and estimated yearly fee revenue for returned customers. Explain the 30-day window and why these synthetic results cannot establish incremental lift. |

## Five minutes

| Time | Show and say |
|---|---|
| 0:00–0:45 | Introduce the officer and their manual process. Explain why a missed check-in and a missed fee estimate matter to daily prioritisation. |
| 0:45–1:35 | Enter the synthetic wallet. Show the two measures, the month and the top-ten order. Open a customer at phone width, then point to the activity facts behind the alert. |
| 1:35–2:30 | Draft, review, edit and send the simulated message. Switch to IT and show **AI usage** and **System status**. Explain what a small model handles, what a stronger model handles and which test uses the simulator. |
| 2:30–3:30 | Show quiet hours, opt-out and the seven-day limit in the contact flow. Show that manually logging a contact still records the event and flags a violation. Demonstrate the management view with aggregate figures. |
| 3:30–5:00 | Open **Impact**. Show the win-back figures, the merchant purchase-gap view and the campaign comparison if a control group is configured. Explain that yearly fee estimates are not realised revenue and review the next steps for a deployment. |

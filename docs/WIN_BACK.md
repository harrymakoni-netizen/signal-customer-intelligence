# Customer returns

Relationship and Branch Managers use the existing Contact log to record a call, visit or message, or to edit and send a simulated SMS or WhatsApp draft. Each row shows the staff member, the contact time in CAT and the outcome. A contact marked “Spoke to the customer” or “Interested” shows as responded. The audited event carries operational details. Message and note text stay in the role-scoped contact log.

The server blocks simulator sends after an opt-out, from 21:00 inclusive to 07:00 exclusive CAT (UTC+2), and when fewer than 168 hours have elapsed since another contact. At exactly seven elapsed days a new contact is allowed. The rolling interval gives a full seven-day gap even when the two contacts occur at different times of day. An RM records “Customer asked not to be contacted” through the contact outcome. Contacts that already happened can be logged and are flagged with the reasons. IT Settings displays the fixed limits.

## How returns and revenue are measured

The engine indexes dates with a completed, customer-initiated transaction. Fees, interest and failed attempts do not count. The return window starts the day after the CAT contact date and ends after day 30. Some sources have only a transaction date, so same-day events cannot establish that the transaction followed the contact. An observed return can be shown immediately. With no observed return, the result stays pending while the data has less than 30 days of coverage after contact. An activity file missing from an older engine build produces an unavailable result.

The dashboard counts unique customers for Contacted and Returned. **Revenue from customers who returned** is the sum of estimated yearly fees in the selected engine snapshot for those customers. A missing estimate leaves the total unavailable. The metric describes a return observed after contact. Campaign results reuse the same engine calculation and measure both groups from the campaign launch date. The comparison applies the same window to each group.

Relationship and Branch Managers see outcomes for customers in their scope and can open the contact list. Marketing and Head Office see counts rounded to the nearest 5, with groups under 10 hidden. Estimated USD totals are rounded to the nearest 1,000 when the group meets the disclosure threshold.

## Simulated scenario

The seeded wallet preset and demo bank contain fictional customers. The generator adds completed synthetic bill payments for part of a quiet cohort after a fictional contact date. The fixture publishes the observation dates through the normal engine build. The seed command creates the matching contact records, marked **Simulated**, in the configured app store. It adds each record once and checks the dataset and customer IDs against the synthetic engine outputs.

```sh
.venv/bin/python scripts/gen_synthetic_wallet.py
.venv/bin/python -m engine ingest --dataset datasets/synthetic_wallet.yaml
.venv/bin/python -m engine build --dataset datasets/synthetic_wallet.yaml
npm run demo:seed-winback
```

In the synthetic demo, select the test scoring date. Open Impact as a Relationship Manager on the synthetic wallet, or use the Branch Manager, Marketing or Head Office home for the Customer returns card. On the staff view, open the contact list and then an individual customer to see the CAT timestamp, simulated status and return outcome. Create a campaign with a historical launch date to show its comparison beside the card.

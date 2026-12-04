# Fifteen questions judges may ask

1. **Who needs SIGNAL?** Wallet and bank staff who monitor customer inactivity and decide when a service check-in is useful.
2. **What do they do today?** The workflow we address is manual review of exported transactions, spreadsheets for priority lists and a separate record of calls or messages.
3. **Why CAIMEX?** We designed one provider adapter and routing tiers so we can choose between the provider’s actual models after access is supplied. The current demonstration uses the simulator.
4. **Why two model tiers?** The short draft has a constrained brief. A portfolio narrative combines several tables. We will test both tiers against the same prompt checks before selecting actual models.
5. **Has the CAIMEX API been tested live?** No. We need the endpoint, authentication, actual model IDs, and request and response schemas. The simulator verifies our side of the workflow.
6. **Which parts of the demo are real?** The ingestion, engine calculations, role checks and contact log are working code. The customers, transactions, live delivery, fees and exchange rates are demo data or simulations.
7. **Can AI approve a credit offer?** No. The engine provides the recommendation, the server checks offer eligibility and any required approval is a separate human action.
8. **Can it message a real customer?** Customer send writes a simulated contact log entry after a person clicks and passes the contact rules. Staff WhatsApp uses a separate gateway.
9. **How is a customer protected from repeat contact?** The server checks opt-out, the CAT quiet window and the most recent contact in the rolling seven-day interval. An already-made contact can be logged and flagged.
10. **Whose data can staff see?** A Relationship Manager has a portfolio, a Branch Manager has a branch, management uses rounded aggregate reporting, and IT manages settings without opening profiles.
11. **How do you count returns?** A completed customer-initiated transaction on days 1 through 30 after contact counts. Fees and interest do not count. Incomplete windows stay pending.
12. **Did SIGNAL cause that revenue?** We estimate a year’s fees for returned customers. A control-group comparison helps assess incremental impact. The seeded wallet cannot demonstrate a causal lift.
13. **What if the provider or internet fails?** The demo runs with the offline simulator and packaged synthetic outputs. An enabled live provider has a timeout, one retry and a standard text fallback.
14. **How do you scale?** Python and DuckDB do the batch calculations. The Node API serves versioned outputs and scopes access. Render Postgres can hold users and audit events. We have not load-tested production wallet traffic.
15. **What comes next?** Obtain CAIMEX access, benchmark model quality and price, complete a data-protection review, then measure impact and opt-outs in a controlled pilot.

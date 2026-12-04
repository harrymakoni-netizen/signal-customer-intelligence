# Synthetic wallet preset

A retention officer at a wallet provider may combine transaction exports, a spreadsheet and separate call notes to find customers who have stopped using the service. SIGNAL gives the officer a scoped worklist, the corresponding estimate of fee revenue at risk, and a contact log with measured returns.

The preset is a fictional Zimbabwe wallet. It uses USD and ZWG, personal customers, agents and merchants, and urban and rural areas. The ledger includes airtime, bill payments, person-to-person transfers, cash-in, cash-out and merchant purchases. The exchange rates and fees are simulation inputs.

In **Impact**, staff can select one simulated merchant and see customers they are allowed to review who last purchased there at least 30 days ago. The engine uses completed purchases from the previous year. The Impact metrics use the selected dataset and date. Revenue from returned customers uses the simulated contacts when the seed has been run.

```sh
.venv/bin/python scripts/gen_synthetic_wallet.py
.venv/bin/python -m engine ingest --dataset datasets/synthetic_wallet.yaml
.venv/bin/python -m engine build --dataset datasets/synthetic_wallet.yaml
npm run demo:seed-winback
```

Generated raw inputs stay under `data/`. Deployable data comes from the normal engine build. The evidence is the preset, merchant endpoint, Impact screen and deck-ready figures. The simulation does not establish a real retention or revenue effect.

## Relationship Manager landing

The synthetic wallet opens on **My customers**. It shows customers who reached their inactivity threshold during the selected scoring month and are still quiet, estimated monthly fee revenue at risk, and up to ten customers in the engine’s existing alert order. Monthly risk uses the yearly estimate divided by twelve where the engine has a historical rate for that group. The screen identifies unavailable risk figures.

Open a customer, select **Draft message**, then review, optionally edit, and select **Send simulated message**. The same contact log lets staff record a call that already happened. Use **Impact** to see the scoped win-back card and contact list.

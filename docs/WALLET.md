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

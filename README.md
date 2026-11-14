# Signal Customer Intelligence

Create a complete beautifully art-directed interactive desktop dashboard named "SIGNAL – Adaptive Customer Intelligence" for BancABC relationship managers and analysts, by Team OutlierX. This is a DESIGN DEMO ONLY using synthetic data. Build the UI now, do not stop at a plan. No database, no backend integration, no authentication, no sign-in, no real banking/customer data, no external API calls, no messages sent to anyone. All demo interactions run client-side in memory.

VISUAL DIRECTION
Premium institutional banking software with calm editorial hierarchy. Navy #0E2A47 sidebar, blue #0B4EA2 figures and active controls, gold #D9A23A ONLY for selected customers / important highlights, pale #F7F8FA workspace, white content panels, fine #E4E8EE borders, Inter font. No gradients, no glass, no heavy shadows, no decorative charts or hero marketing. Substantial 28–30px page titles, 14px minimum table text, 11px uppercase secondary labels with good contrast, tabular numbers. Thoughtful spacing; white space around dense tables. Rounded corners 8–10px, no pill/card grid overload. Build for 1440px desktop and 1280px without page-wide overflow; drawer overlays rather than squashing tables. Responsive compact sidebar on tablets. A polished bank internal application, not a generic SaaS landing page.

LOGO
Use attached SVG artwork EXACTLY. SIGNAL_Logo_White.svg for the navy sidebar, SIGNAL_Logo.svg for a light background if needed, SIGNAL_Icon.svg as the favicon. The brand is real designed vector artwork, never replace it with a letter S, a stock icon or a generated logo. Full wide logo at sidebar top at ~190px (its embedded tiny descriptor may be visually supplemented by readable text beneath). Use proper aspect ratio.

APP SHELL
Fixed sidebar ~232px: logo, divider, small "BANCABC / CUSTOMER INTELLIGENCE", navigation for Currency audit, Rhythm & risk, Next actions, bottom "Team OutlierX" and "Simulated data cutoff / 30 Oct 2026", legend "Features implemented • Analytics illustrative".
Main area has refined header breadcrumb "Workspace / Customer intelligence", persistent "Design demo · Synthetic data" badge, date control/label, and functional Reset demo button. No fake user avatar/login. Page title, succinct purpose sentence, and horizontal 01 / 02 / 03 tabs can mirror sidebar navigation. Use exactly 3 main views. State persists when moving tabs; selected customer persists too. Analyst opens on Currency audit.

DATA & TRUTHFULNESS
Create one deterministic synthetic dataset with >=600 fictional pseudonym customers (e.g. C-12836), five currencies USD/EUR/GBP/ZAR/ZWG, sample transaction histories, branches/segments, evidence levels and synthetic future outcomes. All customer names/phones/emails absent. Put 'Illustrative, not measured BancABC results' beside metrics. Do not copy claimed real audit percentages. Derive counts, top-K overlap, mix, rank movements, totals, metrics and confidence counts from coherent same seed data. FX rates are conspicuously 'synthetic example rates' denominated native units per USD. Compute USD = native / example rate. Include one excluded missing-rate example shown in data-quality exceptions. Stable sorting. 90-day model scores are synthetic demonstration scores, not trained ML predictions. Customer with <4 qualifying events has null model risk and 'Insufficient evidence'; never display 0%.

TAB 1 / CURRENCY NORMALISATION AUDIT
Title "Currency normalisation audit", headline "Currency correction changes who appears in the top-value list." Subtitle comparability, not wealth/profit.
An elegant horizontal KPI strip: Customers compared; Common in top K; Top-K membership replaced (%); FX exceptions. Below: "Review capacity · Top K" slider 20–500 plus buttons 20, 50, 100, 500; default20. Controls update ALL relevant counts/mix/list selection.
Main panel 2/3 width: rank-shift slope chart with 10–15 chosen customers from selected K only, left Unadjusted native rank, right USD-equivalent rank. Navy/grey lines, selected mover gold, clearly legible IDs/ranks; tooltip/click selects customer. Do not render500 lines.
Beside: compact 2 horizontal stacked bars currency composition raw/USD, currency labels plus percentages, restrained blue tones and neutral patterning; palette distinct enough but gold only highlight selection.
Below two linked side-by-side ranking tables, headers "Unadjusted native amounts / Comparison baseline" and "USD-equivalent transaction activity"; rank, customer, amount/currency chip and change. For K>20 paginate20 rows, display how many topK entries shown, common IDs indicated. Customer search works. Clear method footer "Measures transaction activity, not wealth or profit."
Data-quality audit accordion: check/result/affected rows/status, not allgreen; sample missing-rate issue explained and excluded. Conversion formula and rate-direction/date visible.
Click customer -> polished right-side Evidence drawer shared across tabs, with rank before/after, transaction rows date/type/native amount/example rate/USD, view activity evidence and view next action cross-links.

TAB 2 / PERSONAL RHYTHM & 90-DAY RISK
Title "Personal rhythm & 90-day risk", subtitle "Is the silence unusual—and is there enough evidence?"
Separate evaluation period selector Training/Validation/Test, actual scoring date label, observation window, outcome end. Default a complete synthetic historical snapshot 31 Jul 2026, outcome end29 Oct2026. Include Live demo 30Oct2026 whose outcome end is after extract cutoff: mark incomplete and disable outcome metrics (Unavailable), not invent outcomes.
KPI strip scoring date/outcome end/eligible customers/inactivity prevalence.
Visible restrained banner "Personal-rhythm model awaiting validation. Worklist uses the recency rule." Example model curves can still be inspected but not operationally validated.
Customer selector follows cross-tab selection. Large timeline with transaction dots, dashed expected-next-activity marker, usual interval variability band, elapsed silence highlight. Median gap, current gap, event count, observed-history span, evidence confidence readable; make no salary/biller/primary-bank claims.
Precision@K line chart primary recency vs illustrative model, render from seeded fixture outcomes/scores; Evaluation details expands raw value/USD value comparisons and small calibration chart. Metric table all4 methods: sampleN,K,Precision@K,lift and coverage; consistent eligible cohort. All marked synthetic. Completeness excludes unfinished outcomes. Evidence adequate/limited/insufficient horizontal counts bar plus abstention percentage, no donut needed.
Download metrics CSV (client-side, labelled synthetic), tooltip explanations K/lift/confidence. Missing/sparse customer has visible "Not estimated" model result, no misleading baseline band.

TAB 3 / RANKED NEXT-ACTION LIST
Title "Next actions", subtitle "A clear reason for every recommendation." Compact action count chips Help/Sell/Investigate/Wait act as filters. Filter toolbar action, recency priority, USD activity tier, evidence, branch, segment; searchCustomer; clear filters.
Currency comparison toggle "Unadjusted / USD-corrected value priority" changes ONLY value ordering within fixed recency/service policy; never invent a new action because currency changed. Explain under control "Action eligibility and evidence rules stay fixed."
Table customer, action(with icon+text), Recency priority (not validated model risk), Days silent, Usual gap, USD activity tier, Evidence, Reason. Sticky header, 12–15 rows/page, pagination, hover, full reasons tooltip. Sort headers work. Highlight entered review capacity/top20 in gold with rankbefore->after; choose demonstration seed such that at least one real row moves.
Ensure a clearly visible example "Wait · Insufficient evidence"; risk not estimated.
Row opens Evidence drawer (same customer): why flagged, supporting history, raw/USD value positions, recency priority vs unvalidated illustrative model score clearly separate, evidence factors, exact action rule. Actions Accept recommendation, Revise, Dismiss; required reason; revise can choose another next-action; save appends local decision log and toast "Decision recorded locally. No customer contacted." Closing/keyboardEsc works.
Decision log table below with timestamp/customer/decision/action/reason; CSV export works (synthetic data only). Empty and populated states. Reset clears logs and resets filters.

FINISH AND QUALITY
Prefer Lucide line icons, no emojis. Gentle 150ms interactions, clear keyboard focus, accessible tooltips/dropdown labels, readable chart axes, no clipped content. Every displayed control must work. CSVs are real generated downloads. No upload-real-data affordance, no 'Connect bank', no infrastructure/debug UI.
At least one exact customer journey: mover -> conversion drawer -> rhythm -> action -> record decision. Include another abstention. Keep synthetic/demo labelling present in every view and export.
Implement, run build checks, and check the complete UI and interactions. Return a finished preview, not a plan. Keep it unpublished unless separately requested.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://signal-customer-intelligence.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/ea3174c9-09c1-4822-8105-77a833ee6d4a).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

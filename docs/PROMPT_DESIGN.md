# SIGNAL prompt design

The [versioned prompts](../prompts/) are loaded by the server. The text below describes SIGNAL's internal tasks. CAIMEX's wire format is awaiting provider documentation.

| Task | Design | Output and check |
|---|---|---|
| Risk explanation | Compare recent silence with the customer's own usual pattern. Pass the comparison figures and no identifier. | Two sentences. Ground the figures and reject jargon or product recommendations. |
| Message draft | Pass a service purpose and an approved product only when applicable, plus language and channel instructions. | Editable text. Reject numbers, internal terms, credit or approval promises and blocked product language. The API refuses an unapproved product before generation. |
| Report narrative | Pass suppressed management aggregates and the selected weekly or monthly report totals. | Plain text. Validate the word count and ground numbers in the supplied facts. |
| Questions about reports | Restrict the model to the available reports and filter vocabulary. | One structured call. Validate its name and arguments server-side, run the report in the user's scope, and cite the figures returned by that report. |
| Customer summary | Explain the engine's reason, gates, evidence and next step. Route to the stronger configured model. | Plain text. Ground numbers, names, rules and actions, and carry over the engine's next step. |
| Worklist search | Route a staff question to one restricted filter function. | One structured call. Validate filter names and values, apply role scoping and hide campaign holdouts. |
| Segment names | Pass only the train-date aggregate segment profiles. | JSON objects for the expected segments. Check the numbers against the aggregates. |
| General help | Explain SIGNAL and respond to general questions without customer records. | Plain text. Reject unsupported financial values and customer IDs, and label the scope of the answer. |
| Connection test | Request a one-word reply without any customer or portfolio data. | Exact `OK`, or a plain diagnostic message. |

The simulator supplies deterministic responses to the same parsing and checking path. This verifies the plumbing, labels, and configured checks. It cannot establish the language quality or safety of a live model. Tests cover the two-sentence explanation, a rejected product request, weekly and monthly narratives, and a cited aggregate answer.

Run the offline checks with `npm test -- src/test/provider-prompts.test.ts`. After the owner supplies CAIMEX's contract and the request builder is wired, set the provider credentials in the environment and run `CAIMEX_LIVE_TEST=1 npm test -- src/test/provider-prompts.test.ts`. The opt-in check uses only the bundled synthetic demo dataset and requires a successful, checked provider response for each of the four demo tasks.

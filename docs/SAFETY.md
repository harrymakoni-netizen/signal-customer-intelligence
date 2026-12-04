# Safety and responsible use

## Data and access

The deployed demo data is generated. Every demo customer is fictional. Contacts produced by the seed and the customer send button carry a **Simulated** label. Real organisation data would be handled on infrastructure approved by that organisation. External AI calls are disabled for organisation datasets. SIGNAL can use local templates or the offline simulator there.

Relationship Managers can view customers in their portfolio and Branch Managers can view customers in their branch. Marketing and Head Office reporting uses rounded totals and suppresses groups smaller than ten. IT can manage users, change engine settings and inspect system status. IT has no access to customer profiles or contact logs. The independent audit view carries pseudonyms as customer references.

Successful customer profile views and contact actions create audit events with the actor, time, pseudonym and operational metadata. Contact and decision message text, and contact notes, stay outside the audit trail. Review retention and access to each store as part of production setup.

Zimbabwe’s applicable law is the **Cyber and Data Protection Act [Chapter 12:07]**. The organisation needs its own data-protection review before real use, including lawful handling of data, contact consent, access, retention and any transfers. This document describes product behaviour. It offers no legal advice or certification. [Act published by POTRAZ](https://www.potraz.gov.zw/wp-content/uploads/2025/02/Cyber-and-Data-Protection-Act-Chapter-1207.pdf)

## Contact controls

A person reviews any draft and presses **Send simulated message**. The simulator writes a log entry with no external destination. The server checks opt-out, quiet hours from 21:00 inclusive to 07:00 exclusive CAT and a rolling interval of 168 hours after the last contact. A contact at the seven-day boundary is allowed when the other checks pass. An RM can record the customer’s opt-out and can log a contact that already happened. The server saves the latter and flags any rule violation. The contact form shows the rules and any reason a simulation is blocked. IT can read the rules.

## What AI can see and do

AI drafts and explanations carry **AI draft, check before use**. The engine decides the action, the server enforces eligibility and a separate human review controls approval where required. The prompts prohibit promises of rates, offers or approval. Grounding checks keep explanations tied to the supplied facts. A failed request or check results in standard text.

Structured customer prompts select required pseudonymised fields and reject personal-looking values. Free-text questions mask recognisable phone numbers and Zimbabwean national IDs before an AI request or question cache entry. People should leave personal information out of free text. Pattern matching is an additional safeguard with limits on unfamiliar identifier formats and personal names. Aggregate prompts preserve existing suppression. The [prompt specifications](PROMPT_DESIGN.md) record what each task receives.

## Fairness and calibration

The experimental validation model uses days since the last qualifying transaction, qualifying activity counts over 30, 90 and 180 days, the ratio of current silence to the customer’s usual gap and the amount by which that silence exceeds the usual gap. It uses no protected attributes. Operating rules also use transaction cadence and evidence, account and verification status, held products, service issues and value or segment information where the dataset supplies them. Behavioural and segment fields can reflect unequal access and need review before use.

SIGNAL shows activity evidence and risk bands. It displays no per-customer probability. The earlier fitted model did not pass SIGNAL’s calibration display gate. Calibration remains unproven for a real wallet deployment. Experimental synthetic model results describe the fixture and cannot establish calibration or fairness in a live population. Configurable mappings and thresholds are tested with synthetic datasets. A new organisation needs to validate its data, outcomes, policies and effects before adoption.

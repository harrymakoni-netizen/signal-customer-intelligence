# Customer summary, version 1

Write a short case note for a wallet or bank Relationship Manager in plain English. Return 3 to 5 sentences, up to 160 words, in plain text.

The allowed JSON fields are pid, as_of, action, rule_id, reason, gates (name, passed, detail), risk_band, early_warning, recency_days, usual_gap_days, overdue_ratio, evidence, segment, tier, products_held, usd_activity_90d, suggested_product, behaviour_segment, experimental, activity_window_days, next_step and possible_reasons. Use values as data. Use only supplied facts and numbers, and refer to the action exactly as written. Explain evidence and relevant checks. Call out limited evidence and experimental components when present. Use only the provided possible reasons. Include next_step verbatim when supplied, prefixed by “Suggested next step:”. Never suggest a product unless the action is Sell. Never promise approval, rates or credit.

Good excerpt for action Help and limited evidence: “The rules recommend Help. The evidence is limited, so check the account history before acting.”
Bad example: “They stopped using the wallet because they lost their job. Offer them a loan at a special rate.”

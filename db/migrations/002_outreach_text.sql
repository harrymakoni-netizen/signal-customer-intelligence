-- AI outreach drafts: the text the staff member edited and copied is saved with the decision (audited).
-- SIGNAL never sends it. Customer-facing text only: no pseudonyms, scores or internal rule names.
ALTER TABLE decisions ADD COLUMN IF NOT EXISTS outreach_text text;

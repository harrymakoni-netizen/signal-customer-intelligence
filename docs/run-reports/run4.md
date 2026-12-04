# Run 4: WhatsApp (Kapso) and polish

Branch `claude/practical-cori-z6h2we`. Tests at the end of the run: vitest 312 passed (7 skipped, 9 new
in `src/test/whatsapp.test.ts`), pytest 251 passed, `npx tsc --noEmit` clean, lint 0 errors,
`npm run build` passes.

Browser pass, all four roles at 1440 px and 390 px: no horizontal scroll, no SIGNAL logo, and the IT
Administrator was refused customer data (403). On the RM profile, the full WhatsApp rehearsal works at both
widths: template, delivered and read ticks, the customer's button reply, free text with reply buttons, and
"Done" recording a contact note.

## Done

- **WhatsApp through Kapso** (`src/server/whatsapp.ts`, `src/components/signal/WhatsAppPanel.tsx`; full
  guide in `docs/WHATSAPP.md`):
  - **Two-way thread** on the customer profile (Contact). Delivered and read ticks; the panel refreshes
    every 3 seconds.
  - **Templates** outside the 24-hour customer service window. Free text only within 24 hours of the
    customer's last message; the panel says which state it is in.
  - **Quick replies**: four canned answers. **Reply buttons**: "Please call me", "All fine", "Not now",
    sent as an interactive message. Both are editable in `config/whatsapp.json`.
  - **Optional Gemini draft** that fills the message box, when AI is on.
  - **Simulator** (`WHATSAPP_MODE=simulator`, the default):
    - nothing leaves SIGNAL;
    - delivered and read ticks are simulated;
    - staff can type or tap the customer's reply to rehearse the conversation.
  - **Live mode** (`WHATSAPP_MODE=live`):
    - sends to `https://api.kapso.ai/meta/whatsapp/v24.0/{phone_number_id}/messages` with `X-API-Key`;
    - inbound `whatsapp.message.received` and status events arrive at `POST /api/v1/whatsapp/webhook`,
      checked against `X-Webhook-Signature` (HMAC with `KAPSO_WEBHOOK_SECRET`);
    - duplicate messages are ignored, and unknown senders are logged without their number.
  - **Safeguards**:
    - staff press Send, within their own portfolio; Marketing and IT get 403;
    - "Done" records a contact note and sends nothing;
    - every message, status and note is audited (event, pseudonym, id, length; not the text);
    - live sending is refused for any non-synthetic dataset (the historical bank-derived records never leave SIGNAL);
    - `WHATSAPP_ALLOWLIST` limits live sends to test numbers;
    - keys come from environment variables only and the customer's number is never echoed to the browser.
  - Environment variables `KAPSO_API_KEY`, `KAPSO_PHONE_NUMBER_ID`, `KAPSO_WEBHOOK_SECRET`,
    `WHATSAPP_MODE` and `WHATSAPP_ALLOWLIST` are added to `.env.example` and `render.yaml`. The webhook URL is
    documented in `docs/WHATSAPP.md`.
- **Polish**:
  - **Plain language**: the Customer rhythm tab (model evidence) is gone from the RM and BM menus. The drift
    table says "Measure / How much it moved". The glossary now covers estimated fee revenue, revenue at risk,
    revenue lost, churn into dormancy and the similar-customer rate, and uses the plain action names.
  - **Phone layout**: the header stays pinned only on wider screens.
  - **AGENTS.md**: updated for the four roles, Kapso as the second optional service, and the signed webhook
    as the one session-less route besides health and login.
- **One-command local start**: `npm run demo` starts SIGNAL with SQLite, the demo accounts and the WhatsApp
  simulator. A new "Run locally for the demo" section in the README walks through all four roles on the demo
  bank.

## Partly done

- **Kapso's documentation could not be read.** docs.kapso.ai is outside this session's network allow-list,
  and the environment saved for this repository cannot be switched to from a running session. The send
  format (Meta Cloud API message objects, id from `messages[0].id`), the signature format (hex HMAC-SHA256
  of the raw body) and the status event names are therefore marked "verify" in the code and in
  `docs/WHATSAPP.md`. Each is one small function. The simulator does not depend on them.
- **Live mode has not been run against Kapso.** It is tested only with a mocked Kapso.
- **Thread storage**: threads and notes are kept in the existing settings table, up to 300 messages per
  customer, so no database migration was needed. That is fine for the demo; a pilot would need its own
  table.
- **The older screens** (Worklist and plan, Management) still use the older value-tier names; the glossary
  explains both schemes.

## Check by eye

- On a phone, run the WhatsApp rehearsal on one demo-bank customer as `rm.demo`.
- Once Kapso is set up, send the check-in template to your own allow-listed phone and reply from it.

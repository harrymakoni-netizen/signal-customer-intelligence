> **Change (this batch):** SIGNAL no longer messages customers. The customer WhatsApp routes (thread, send, simulate and
> contact notes) answer 410 Gone, the Contact panel and the AI "WhatsApp draft" buttons are removed, and a message from a
> customer's phone is ignored, not recorded or answered. WhatsApp is for staff only: the staff bot (access codes issued by
> management, totals only) is the one WhatsApp feature left. The Kapso webhook still serves that bot.

# WhatsApp in SIGNAL (Kapso)

SIGNAL can hold a two-way WhatsApp conversation with a customer from the customer profile (Contact).
Staff always press Send. Nothing is sent automatically, and "Done" records a contact note and sends nothing.

## Modes (`WHATSAPP_MODE`)

| Mode | What happens |
|---|---|
| `simulator` (default) | Nothing leaves SIGNAL. Sends are stored in the thread. Delivered ticks appear after 2 seconds and read ticks after 6. Staff can type or tap the customer's reply to rehearse the whole flow. This is the mode for the demo. |
| `live` | Messages go through Kapso's Meta proxy. Replies and delivery/read updates arrive at the webhook. |
| `off` | The Contact panel shows that WhatsApp is off; every WhatsApp route answers 503. Contact notes still work. |

## Safeguards

- **Staff send.** Every message is a button press by a signed-in Relationship or Branch Manager, within their
  own portfolio. Marketing and IT cannot open a thread.
- **The 24-hour window.** Free text is allowed only within 24 hours of the customer's last message.
  Otherwise SIGNAL offers only the approved templates in `config/whatsapp.json`.
- **Synthetic data only in live mode.** Live sending is refused for any dataset that is not
  engineering-test (synthetic) data. the historical bank-derived records never leave SIGNAL.
- **Allow-list in testing.** When `WHATSAPP_ALLOWLIST` is set (comma-separated numbers in international
  format), live messages go only to those numbers.
- **Logged.** Every message sent or received, every status change and every contact note is written to the
  audit log (event, customer pseudonym, message id and length; not the text). The thread itself holds the
  text.
- **Keys from the environment only.** They are never logged, never sent to the browser, and never in the
  repository.

## Environment variables

| Variable | Purpose |
|---|---|
| `WHATSAPP_MODE` | `simulator` (default), `live` or `off`. |
| `KAPSO_API_KEY` | Kapso project API key, sent as `X-API-Key`. |
| `KAPSO_PHONE_NUMBER_ID` | The WhatsApp phone number id in Kapso. |
| `KAPSO_WEBHOOK_SECRET` | The secret Kapso signs webhooks with. |
| `WHATSAPP_ALLOWLIST` | Optional during testing: the only numbers live mode may message. |

## Kapso set-up (live mode)

1. In Kapso, connect the WhatsApp Business number, or use the Kapso sandbox number while testing.
2. Copy the API key and the phone number id into Render as `KAPSO_API_KEY` and `KAPSO_PHONE_NUMBER_ID`.
3. Create a webhook for the events `whatsapp.message.received` and the message status events.
   - URL: `https://<your Render service>/api/v1/whatsapp/webhook`
   - Copy its signing secret into `KAPSO_WEBHOOK_SECRET`.
4. Submit the templates in `config/whatsapp.json` (`signal_checkin`, `signal_service_followup`) for Meta
   approval under exactly those names, or change the names in that file to templates you already have.
5. Set `WHATSAPP_ALLOWLIST` to your test phone, then `WHATSAPP_MODE=live`, and redeploy.
6. On the demo bank, open a customer and send the check-in template to your phone. Reply from the phone; the
   reply appears in the thread within about 3 seconds.

## What to verify against Kapso's documentation

Kapso's documentation site could not be reached from the build environment, so these points come from the
SIGNAL plan and from Meta's WhatsApp Cloud API format. Each one is a single function in
`src/server/whatsapp.ts`:

- Send: `POST https://api.kapso.ai/meta/whatsapp/v24.0/{phone_number_id}/messages` with `X-API-Key`. The
  body is Meta's message object (`messaging_product: "whatsapp"`, `to`, `type` text, interactive button or
  template), and the message id is read from `messages[0].id` (`metaPayload`, `send`).
- Webhook signature: HMAC-SHA256 of the raw body with the webhook secret, compared as hex. A `sha256=`
  prefix is accepted (`verifySignature`).
- Webhook events: `X-Webhook-Event: whatsapp.message.received` carries `message.id`, `message.from` and
  `message.text.body`, or a button reply. Status events are recognised by an event name ending in `sent`,
  `delivered`, `read` or `failed`, or by a `status` field (`webhook`).

## The staff bot (final round)

Relationship Managers, Marketing Heads and Branch Managers can ask SIGNAL questions on WhatsApp.

1. They message the SIGNAL number. The bot asks them to choose a role (1 Relationship Manager, 2 Marketing Head,
   3 Branch Manager) and then for an access code.
2. **Management issues the codes**: IT Administrator menu → WhatsApp bot → Create code, next to the person's name.
   A code is for one person and one role, works once, binds to one phone number, expires after 7 days, and a new
   code replaces the old one. Cancelling a code signs that person out of WhatsApp at once.
3. Signed in, they ask in their own words ("How much fee revenue is at risk?"). The answer is built from the same
   reports as Ask SIGNAL, limited to their portfolio or branch, and says so. The chat ends after 12 hours or when
   they send STOP.

Safeguards:
- Staff always start the conversation; the bot never contacts anyone. Replies stay inside WhatsApp's 24-hour window.
- **Totals and trends only.** Customer names, IDs and lists are never sent over WhatsApp.
- It reads the **synthetic demo bank** only, never the historical bank extract.
- Five wrong codes lock a number for an hour. Every login, wrong attempt, question (length only) and sign-out is
  written to the audit log; the phone number is stored only as a hash plus its last three digits.
- Head Office and the IT Administrator are not on the bot.
- `WHATSAPP_BOT=off` switches it off. `WHATSAPP_ALLOWLIST`, when set, limits which numbers may use it.

**Try it without WhatsApp:** the "Try the bot" box on the same IT screen runs the identical conversation in the app.
In live mode the webhook (`/api/v1/whatsapp/webhook`) hands any message from a number that is not a customer thread
to the bot.

### If the bot does not answer

Open **IT Administrator → WhatsApp bot**. The top box is a checklist of what is still needed (live mode, Kapso keys,
webhook secret). Below the code list, **Recent calls from WhatsApp** shows every call that reached SIGNAL and what it
did with it, in plain words, without message text or phone numbers:

| What the log says | What to do |
|---|---|
| Nothing has arrived | Kapso is not reaching SIGNAL: check the webhook address and that it is switched on in Kapso. |
| Ignored: WHATSAPP_MODE is not live | Set `WHATSAPP_MODE` to `live` in Render and redeploy. |
| Rejected: KAPSO_WEBHOOK_SECRET is not set | Add the secret from the Kapso webhook to Render. |
| Rejected: the signature does not match | The secret in Render is not the one Kapso shows for this webhook. |
| Bot answered but WhatsApp refused the reply | Check `KAPSO_API_KEY` and `KAPSO_PHONE_NUMBER_ID`; the log shows Kapso's error. |
| A message arrived but could not be read | Kapso's message format differs from what SIGNAL expects; send the field names shown in the log. |

SIGNAL accepts Kapso's own message shape and Meta's `entry / changes / value` shape, and signatures in hex or base64
with an optional `sha256=` or `v1=` prefix.


## Reports as files (staff bot)

After the bot answers with a report, it asks: "Would you like this as a PDF or a CSV file? Reply PDF or CSV, or NO." The
file is the same report, built with the signed-in person's own scope, and it is totals only: no customer names or lists.
PDF uses a small built-in writer (src/server/simple-pdf.ts, no extra library); CSV is the report's own CSV. The file is
uploaded to Kapso's media endpoint and sent by id (src/server/whatsapp.ts `sendBotDocument`). That Kapso upload and send
path is written to the Meta Cloud API shape and has not been tested against a live Kapso account: if it is refused, the
Recent calls screen says which step failed. Files come from the demo bank only, like every other bot answer.

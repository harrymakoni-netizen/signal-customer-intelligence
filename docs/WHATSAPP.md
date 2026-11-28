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
  engineering-test (synthetic) data. BancABC-derived records never leave SIGNAL.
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

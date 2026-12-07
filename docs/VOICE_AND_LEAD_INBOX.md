# AI phone calls and the marketplace lead inbox

Two ways customers reach a dealership without typing into its own website:

1. **AI phone calls (inbound).** A voice agent answers the dealership's number in Hindi and English. It answers questions about cars from live stock, takes the caller's details, and hands the caller to the team. Every call is logged on a lead with a call-back task.
2. **Marketplace lead inbox.** OLX, CarDekho, CarWale, Quikr and other marketplaces email each enquiry to the dealer. Those emails go to a private inbox address, and each one becomes a lead.

Neither feature copies data from the marketplaces or scrapes them. None of these marketplaces offers a public dealer API. The inbox reads only the enquiry emails they already send to the dealer.

## What the deployment needs

| Variable | What it is |
|---|---|
| `VOICE_TOOL_SECRET` | 24+ random characters. The voice agent sends it in the `x-vandlabs-voice-key` header on every tool call. |
| `VOICE_WEBHOOK_SECRET` | The provider's signing secret for post-call webhooks. |
| `INBOUND_EMAIL_SECRET` | 24+ random characters. The inbound email service sends it as `Authorization: Bearer …`. |
| `INBOUND_EMAIL_DOMAIN` | The domain whose mail the inbound service receives, for example `leads.vandlabs.in`. |

Keep all four in the hosting provider's secret store, never in code or `.env` files in the repository. Apply migration `0030_intelligence_voice_and_lead_inbox.sql`, which is additive. Until both voice secrets are set, Settings → Customer messaging shows phone calls as "Not available yet". The lead inbox works the same way with its two settings.

## AI phone calls

### How it works

- The voice agent runs at the voice provider. The design follows ElevenLabs Agents; another provider works if it can call webhook tools and send a signed post-call webhook.
- During a call, the agent calls `POST {APP_ORIGIN}/api/voice/{agent_id}/tools/{tool}` for `find_cars`, `car_details`, `dealership_info`, `search_dealership_info` and `hand_to_team`. These are the same tools the website and WhatsApp assistant use, so answers come only from the dealership's records.
- The URL contains the agent id. The app answers only if a dealership has switched phone calls on with that agent id. It refuses with 401 when the key is wrong, and with 404 when the tool is unknown or the agent is not switched on.
- When the call ends, the provider sends the transcript to `POST {APP_ORIGIN}/api/webhooks/voice`. The app checks the signature (`t=<unix>,v0=<HMAC-SHA256 hex of "t.body">`, with a 30-minute tolerance) and then:
  - stores the transcript and the provider's summary in Conversations, under the "Phone call" channel;
  - for a new caller, creates a lead with source Phone, assigns it with the dealership's assignment rule, records consent evidence, and adds the task "Call back after the AI call";
  - for a caller who already has a lead, logs a Call interaction and adds a call-back task due in an hour.
- Redelivered webhooks are recognised and are not recorded twice.
- The team cannot reply to a phone conversation in Conversations. It shows a call-back link instead.

### Setting up an agent (ElevenLabs)

1. **Create an agent.** Settings:
   - Language: English, with Hindi as an additional language and language detection on.
   - First message: it must say that this is an AI assistant and that the call is recorded. For example: "Namaste, this is the AI assistant at {dealership}. This call is recorded. How can I help you?"
   - System prompt: answer only from the tools; never quote a price, finance or booking terms that the tools did not return; offer a transfer when asked.
2. **Add five webhook tools**, one per tool name. For each:
   - Method `POST`; URL `{APP_ORIGIN}/api/voice/{agent_id}/tools/<tool>`.
   - Header `x-vandlabs-voice-key`, stored as an ElevenLabs secret.
   - Body parameters:
     - The tool's own parameters (see `TOOLS` in `apps/intelligence/lib/server/customer-ai.ts`).
     - `caller` = `{{system__caller_id}}`.
     - `call_id` = `{{system__conversation_id}}`.
3. **Add the `transfer_to_number` system tool** with the branch phone numbers, so the agent can transfer a caller to a person.
4. **Data collection:** add `customer_name` (string, "the caller's name, if given").
5. **Post-call webhook:**
   - URL `{APP_ORIGIN}/api/webhooks/voice`.
   - Event: transcription.
   - Copy the signing secret into `VOICE_WEBHOOK_SECRET`.
6. **Phone number:** connect an Indian number to the agent by SIP trunk from an Indian provider (for example Exotel or Plivo). The dealership's existing number can forward to it.
7. **Switch it on:** in the dealership's workspace, go to Settings → Customer messaging → Phone call → Connect. Enter the agent id and the number customers call.
8. Before taking live calls, run the agent's own tests and make a test call. Then check that the call appears in Conversations and on a lead.

### Compliance (India)

- **Recording and AI disclosure:** both are announced at the start of every call. The consent evidence on the lead records this.
- **Inbound calls:** the customer calls the dealer. Outbound AI calling is not built. Under TRAI rules, outbound automated calls are commercial (A2P) and need DLT registration, DND scrubbing, calling hours and recorded consent. Confirm the current rules before adding outbound calls.
- **DPDP:** transcripts are personal data. They are stored per dealership under row-level security, and the voice provider holds call audio under its own retention settings. Set that retention to the shortest period the dealership needs.

## Marketplace lead inbox

### How it works

- An Owner or Manager switches it on under Settings → Customer messaging → Lead inbox. The dealership gets a private address, `<20 hex characters>@{INBOUND_EMAIL_DOMAIN}`. Plus-addressing also works, for example `<token>+olx@…`.
- The dealer sets that address as the lead email on each marketplace, or sets up automatic forwarding from their own mailbox.
- The inbound email service posts each email to `POST {APP_ORIGIN}/api/webhooks/lead-email` authenticated with `INBOUND_EMAIL_SECRET`, either as a bearer token or as the basic-auth password. The service can send either format:
  - Postmark's inbound JSON (`To`, `From`, `Subject`, `TextBody`, `HtmlBody`, `MessageID`, `OriginalRecipient`);
  - a plain JSON body (`to`, `from`, `subject`, `text`, `html`, `messageId`).
- The parser reads each email:
  - **Marketplace:** from the sender and the text (OLX, CarDekho or Gaadi, CarWale or CarTrade, Quikr, otherwise "Other marketplace").
  - **Customer's contact details:** the name, the mobile number and the email address. The dealership's own numbers are ignored, as are the platform's and no-reply addresses.
  - **Car:** a stock reference (`V-123`), else a registration number, else a make and model that matches exactly one car in stock.
- **When the email has a phone number or an email address:** the app creates a lead with that source and assigns it with the dealership's rule. It adds the task "First response to marketplace enquiry".
- **When the email has neither:** it is kept as "Needs a look", with its text, in the inbox's recent-emails list.
- The same email delivered twice is ignored.
- **When the address is unknown or switched off:** the app answers 200 and does nothing, so the service doesn't retry.
- "Issue a new address" retires the old one at once.

### Setting up the inbound service (Postmark example)

1. Add `INBOUND_EMAIL_DOMAIN` as an inbound domain in Postmark. Point its MX record at Postmark's inbound server.
2. Set the inbound webhook URL to `https://inbox:{INBOUND_EMAIL_SECRET}@{APP_HOST}/api/webhooks/lead-email`. Postmark sends the credentials as basic auth, and the app accepts the secret as the password. Services that can set headers send `Authorization: Bearer {INBOUND_EMAIL_SECRET}` instead.
3. Set `INBOUND_EMAIL_SECRET` and `INBOUND_EMAIL_DOMAIN` in the deployment, then switch the inbox on for a dealership and send it a test enquiry.

## Tests

`tests/intelligence-prod/voice-and-inbox.test.ts` runs both features against PostgreSQL with row-level security:

- the tool key, signature, freshness and redelivery checks;
- leads created and updated from calls and emails, with assignment, consent and tasks;
- parsing of OLX, CarDekho, CarWale and Quikr emails;
- address renewal;
- isolation between dealerships.

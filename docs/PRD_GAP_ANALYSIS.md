# PRD v1.0 gap analysis and implementation record

This maps VandLabs Automotive Intelligence PRD v1.0 against the system in this repository, following Section 30 (instructions 1–7). It records what was already in place, what this change built, and what is still open, with the test that proves each claim.

Status key:
- **Complete**: the requirement works end to end (UI, action, persistence, permissions, audit) and a test covers it.
- **Partial**: the core works, but named parts of the PRD section are missing or unverified.
- **Missing**: not built.

## Appendix A: module status

| Capability | Section | Priority | Result | Notes and evidence |
|---|---|---|---|---|
| Main dashboard | 3 | P1 | Complete | Existing overview and stock metrics. Expenses recorded in this change flow into landed cost, so dashboard and capital figures stay consistent (`tests/product-ui/prd-workflows.test.ts`, Scenario A). |
| Vehicle inventory and profiles | 4 | P1 | Complete (this change) | **New:** itemised vehicle expenses with category, vendor, payment method, receipt and void-with-reason (4.4); per-vehicle financial statement (purchase, acquisition, repair, preparation, documentation, total investment, final price, gross profit, margin, days in stock, marketing spend shown separately); full lifecycle history (status log, inspections, expenses, price approvals, campaigns, enquiries, offers, booking, sale). Drawer tabs: Expenses, Inspection, History. |
| Vehicle inspection | 5 | P1 | Complete (this change) | **New:** assign an inspector (an Active member of the branch); 12-category checklist; "Needs repair" requires notes and a repair estimate; overall condition; approve or reject by a Manager or Owner (`inspection.approve`); with distinct approval on, the inspector cannot approve their own work. A pending or rejected inspection blocks the move to Available. Live test: `tests/intelligence-prod/prd-workflows.test.ts`. |
| Customer management | 6 | P1 | Complete | Leads store contact, consent and duplicate links (never merged silently). **New:** Customer profiles page (`/app/customers`, a tab under Customers) groups enquiries into one profile per customer by phone (then email), keeps each enquiry separate, shows sources, branches, purchases and consent, and searches by name, email or phone digits. Branch-scoped; email hidden from roles that may not contact customers; the profile id is a hash, not the phone number. Live test: `prd-remaining.test.ts`. |
| Lead management, follow-ups | 7 | P1 | Complete | Existing stages, tasks, appointments, outcomes and chronology. **New:** assignment history with reason (7.5), and reassignment limited to Active members of the lead's branch. A "Schedule a follow-up" action (`addFollowUp`) adds a dated task and sets the next action. |
| Lead auto-creation | 7.2 | P2 | Complete | Existing website enquiry path creates the lead with source, vehicle and consent. Live test now also asserts automatic assignment for website enquiries. |
| Lead auto-assignment | 7.5 | P2 | Complete (this change) | **New:** Manual, Round-robin, Workload, Vehicle-based (responsible person per make) and Branch-based methods; set under Automations by Owners and Managers (`automations.manage`). The round-robin position persists. Under scoped server execution, workload is computed from the lead index. Assignee, reason and method are recorded on the lead, in its interactions and in the audit log. |
| Communication records and inbox | 8 | P1 | Complete | Existing conversations and lead message log, with consent checks on marketing messages. **New (8.4):** 11 message templates (acknowledgement, availability, specifications, price, finance, test drive, location, follow-up, negotiation, booking confirmed, purchase complete). They fill only from the lead, vehicle and branch records; any value the records lack is named, never guessed. Price fills only for an Available or Reserved car, and booking values only for a Confirmed booking. |
| Communication automation | 8.5 | P2 | Partial | Automation rules create follow-up tasks on lead-added and stage events. Messages are queued, never reported as sent without an integration acknowledgement. Open: automatic outbound template sends need a live messaging integration to verify. |
| AI messaging agents | 9 | P2 | Complete | The customer AI on website chat, WhatsApp and Instagram answers only from tools over live data (`find_cars`, `car_details`, dealership info and knowledge), creates the lead, and hands over. Scenario C runs end to end in `prd-remaining.test.ts` with a scripted model: the reply is built from the live record, the customer is captured, the lead is created on the car and auto-assigned. A live Meta or website channel with a real model key still needs a production check. |
| Human handoff | 9.6 | P2 | Complete (this change) | Already present: `hand_to_team` tool, automatic handoff when the AI declines, fails or is not set up, the team’s Take over / Let AI reply / Close, and the AI stays silent while the team holds the conversation. **New:** every handoff and change of control is written into the conversation log with its reason ("Handed to the team: wants to negotiate…", "Taken over by …"). Earlier messages are preserved. These notes never reach the customer’s chat widget or the AI’s context, and they are shown in Conversations, including why a conversation needs the team. |
| AI calling (Hindi, English) | 10 | P3 | Built; production setup pending | **New:** inbound AI phone calls. The voice agent runs at the provider (ElevenLabs-compatible) and answers from the same live-data tools as the chat assistant, through `/api/voice/{agent}/tools/{tool}` (shared key; the agent must be switched on by a dealership). The signed post-call webhook (`/api/webhooks/voice`) stores the transcript and summary in Conversations (channel Phone call) and either creates an auto-assigned lead with consent evidence and a call-back task, or logs the call and a call-back on the caller's existing lead. Redeliveries are ignored. Outbound calling is not built (TRAI A2P rules). Live test: `voice-and-inbox.test.ts`. Still needed: a voice account, an Indian number by SIP, and the two secrets. See `docs/VOICE_AND_LEAD_INBOX.md`. |
| Per-vehicle marketing, campaigns | 11 | P1 | Complete (this change) | Campaigns per vehicle with approval, platform publish and history. They pause automatically when the car is booked or sold, and spend appears in the vehicle statement. **New:** a "Record platform results" import (spend, clicks, platform leads, per day and channel; re-importing a day replaces it). Enquiries can be tagged with a campaign when added; website links already tag them. Conversion is computed on the server from the CRM: enquiries, qualified, test drives, sales, revenue, cost per enquiry and per sale, and enquiry-to-sale and click-to-enquiry rates. |
| Direct ad / marketplace integrations | 11.5, 21 | P3 | Partial (lead intake built) | Existing marketplace and advertising modules (`marketplace.test.ts`, `advertising.test.ts`). OLX, CarDekho and Quikr have no public dealer API. **New:** a per-dealership lead inbox address. Marketplace enquiry emails sent to it become leads with the marketplace as source, the car matched by stock reference, registration or a unique make and model, auto-assignment and a first-response task. Emails without contact details are kept for review. Live test: `voice-and-inbox.test.ts`. Still needed: an inbound email service and domain. Listing publication to the marketplaces stays manual. |
| Sales, negotiation, booking | 12 | P1 | Complete (this change) | **New:** customer offers and counteroffers with history; agreed price; the approved minimum is `priceFloorPercent` of landed cost, and going below it needs `price.approve`. Booking: amount, date, payment method, reference and status; one confirmed booking per vehicle; the vehicle moves to Reserved and its campaigns pause. Cancellation with reason and refund (refund never more than the booking) releases the car. Sale completion: vehicle Sold, sale recorded with salesperson and lead, booking Converted, lead Won with tasks closed, and other open enquiries on that car get "Vehicle sold: offer alternatives". UI is the "Negotiation and booking" section of the lead drawer. |
| Financial intelligence | 13 | P1 | Complete | Existing capital and finance ledgers. **New:** revenue is counted once at the final sale price (the booking is part of it, not extra revenue), verified in the in-memory model and in the shared `sales` table on PostgreSQL. Expenses reach `stock_costs`. |
| Investor management | 14 | P3 | Complete (this change) | **New:** vehicle-linked investments (14.2) with per-investment terms: profit share % (optionally sharing losses), fixed return, or capital only, plus an optional allocation %. Settlement (14.3) is calculated from those terms and the car’s completed sale (gross profit = final price − total investment, expenses included). It can be paid once; capital returned and profit paid are recorded as separate transactions; everything is audited. Investor statement (14.4): capital contributed, currently allocated, completed, returns distributed, pending settlements. Owner and Finance only. Migration `0029_intelligence_investments.sql` (additive). |
| Employees and RBAC | 15 | P1 | Complete | Existing roles and capabilities. New capability `inspection.approve` (Owner, Manager). Every new command goes through `guard` and branch guards; registry tests assert 403 for a role without the capability. |
| Multi-branch | 16 | P3 | Complete | Branch scoping applies to all new commands. Assignment considers only members of the lead's branch. Tenant isolation is re-asserted in the live PRD test. Scenario H covered by the existing `security.test.ts` and `workspace.test.ts`. |
| Reports | 17 | P1 / P3 | Partial | Existing reports and schedules. Per-vehicle statement and history are new; dealership-level reports were not changed. |
| Automation engine | 18 | P2 | Partial | As in 8.5: rules create tasks and are audited. The new sale flow creates the "offer alternatives" follow-up directly. |
| Intelligence roadmap | 19 | P4 | Not in launch scope | Unchanged. |

## Section 25 scenarios

| Scenario | Covered by | Result |
|---|---|---|
| A: Vehicle registration | `tests/product-ui/prd-workflows.test.ts`; `tests/intelligence-prod/prd-workflows.test.ts` (PostgreSQL with RLS) | Pass |
| B: Incoming enquiry | Both PRD workflow tests | Pass |
| C: AI customer enquiry (live stock lookup, capture, lead, auto-assignment, handoff with reason, history kept) | `tests/intelligence-prod/prd-remaining.test.ts`, `engagement.test.ts` | Pass (scripted model; production model and channel to be checked on deployment) |
| D: Follow-up automation | `automations.test.ts`; assignment and follow-up tasks in the PRD tests | Pass (task creation); outbound sends not verified |
| E: Marketing campaign (create, results import, attributed enquiries, sale, conversion) | `prd-remaining.test.ts`, product PRD tests | Pass. Publishing to an ad platform needs a connected account; the harness marks the campaign as run |
| F: Vehicle sale | Both PRD workflow tests | Pass |
| G: Investor settlement (contribution to a car, expenses, sale, profit, settlement from terms, payment, statement) | `prd-remaining.test.ts`; loss cases in product PRD tests | Pass |
| H: Multiple branches | Cross-branch refusals and tenant isolation in the PRD tests; `security.test.ts`, `workspace.test.ts` | Pass |

## Test run for this change

| Suite | Result |
|---|---|
| `pnpm lint` | 0 errors (2 warnings, both pre-existing) |
| `pnpm typecheck` | Pass |
| `pnpm test:security` | 36/36 |
| `pnpm test:database` | 39/39 |
| `pnpm test:intelligence` | 39/39 |
| `pnpm test:product` | 49/49 |
| `pnpm test:intelligence-prod` | 123/123 (voice and lead inbox added) |
| `pnpm test:cloudflare` | 6/6 |
| `next build` (intelligence) | Pass |
| `pnpm test:browser` (Playwright) | Desktop (Chromium) 12/12. Mobile 0/12: the "iPhone 13" profile needs WebKit, which is not installed in this container. These specs do not exercise the new screens. |

## Recommended next items

1. AI calling and lead inbox in production: set the four secrets, apply migration 0030, create the voice agent, and connect an Indian number and an inbound email domain (`docs/VOICE_AND_LEAD_INBOX.md`). Then make one real call and send one real marketplace email.
2. Production checks of Scenario C and outbound template sends on a connected WhatsApp number with the configured model key.
3. Direct marketplace APIs (listing publication): stays manual until a marketplace offers dealer API access (Appendix B item 4).
4. Install WebKit in CI so the mobile Playwright project runs, and add browser specs for the lead drawer’s negotiation section, vehicle inspection and expenses tabs, customer profiles and investor settlement.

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
| Customer management | 6 | P1 | Partial | Leads already store contact, consent and duplicate links (never merged silently). **New:** `customerDirectory` groups enquiries into one customer profile by phone (then email) and keeps each enquiry separate. Open: there is no dedicated Customers page yet; the profile is a library function plus the lead drawer's "other leads" section. |
| Lead management, follow-ups | 7 | P1 | Complete | Existing stages, tasks, appointments, outcomes and chronology. **New:** assignment history with reason (7.5), and reassignment limited to Active members of the lead's branch. |
| Lead auto-creation | 7.2 | P2 | Complete | Existing website enquiry path creates the lead with source, vehicle and consent. Live test now also asserts automatic assignment for website enquiries. |
| Lead auto-assignment | 7.5 | P2 | Complete (this change) | **New:** Manual, Round-robin, Workload, Vehicle-based (responsible person per make) and Branch-based methods; set under Automations by Owners and Managers (`automations.manage`). The round-robin position persists. Under scoped server execution, workload is computed from the lead index. Assignee, reason and method are recorded on the lead, in its interactions and in the audit log. |
| Communication records and inbox | 8 | P1 | Complete | Existing conversations and lead message log, with consent checks on marketing messages. **New (8.4):** 11 message templates (acknowledgement, availability, specifications, price, finance, test drive, location, follow-up, negotiation, booking confirmed, purchase complete). They fill only from the lead, vehicle and branch records; any value the records lack is named, never guessed. Price fills only for an Available or Reserved car, and booking values only for a Confirmed booking. |
| Communication automation | 8.5 | P2 | Partial | Existing automation rules create follow-up tasks on lead-added and stage events. Messages are queued, never sent without an integration acknowledgement. Open: automatic outbound template sends need a live messaging integration to verify. |
| AI messaging agents | 9 | P2 | Partial | The existing AI engine and knowledge retrieval answer from live workspace data (`ai-engine.test.ts`, `knowledge.test.ts`). Open: PRD Scenario C (an AI agent on a customer channel creating a lead) needs a live channel integration to verify. |
| Human handoff | 9.6 | P2 | Missing | No explicit AI-to-human handoff state. Recommended next item. |
| AI calling (Hindi, English) | 10 | P3 | Missing | No voice integration in this repository. See Appendix B item 2: this must be confirmed before commercial material promises it. |
| Per-vehicle marketing, campaigns | 11 | P1 | Partial | Existing campaigns per vehicle with history and metrics. **New:** campaigns pause automatically when a vehicle is booked or sold; spend appears in the vehicle statement. Open: Scenario E not re-tested end to end in this change. |
| Direct ad / marketplace integrations | 11.5, 21 | P3 | Partial | Existing marketplace and advertising modules (`marketplace.test.ts`, `advertising.test.ts`). No direct OLX, CarDekho or Quikr API is confirmed, so manual and import is the default (Appendix B item 4). |
| Sales, negotiation, booking | 12 | P1 | Complete (this change) | **New:** customer offers and counteroffers with history; agreed price; the approved minimum is `priceFloorPercent` of landed cost, and going below it needs `price.approve`. Booking: amount, date, payment method, reference and status; one confirmed booking per vehicle; the vehicle moves to Reserved and its campaigns pause. Cancellation with reason and refund (refund never more than the booking) releases the car. Sale completion: vehicle Sold, sale recorded with salesperson and lead, booking Converted, lead Won with tasks closed, and other open enquiries on that car get "Vehicle sold: offer alternatives". UI is the "Negotiation and booking" section of the lead drawer. |
| Financial intelligence | 13 | P1 | Complete | Existing capital and finance ledgers. **New:** revenue is counted once at the final sale price (the booking is part of it, not extra revenue), verified in the in-memory model and in the shared `sales` table on PostgreSQL. Expenses reach `stock_costs`. |
| Investor management | 14 | P3 | Partial | Existing investors module. Scenario G (settlement) not re-tested in this change. |
| Employees and RBAC | 15 | P1 | Complete | Existing roles and capabilities. New capability `inspection.approve` (Owner, Manager). Every new command goes through `guard` and branch guards; registry tests assert 403 for a role without the capability. |
| Multi-branch | 16 | P3 | Complete | Branch scoping applies to all new commands. Assignment considers only members of the lead's branch. Tenant isolation is re-asserted in the live PRD test. Scenario H covered by the existing `security.test.ts` and `workspace.test.ts`. |
| Reports | 17 | P1 / P3 | Partial | Existing reports and schedules. Per-vehicle statement and history are new; dealership-level reports were not changed. |
| Automation engine | 18 | P2 | Partial | As in 8.5: rules create tasks and are audited. The new sale flow creates the "offer alternatives" follow-up directly. |
| Intelligence roadmap | 19 | P4 | Not in launch scope | Unchanged. |

## Section 25 scenarios

| Scenario | Covered by | Result |
|---|---|---|
| A: Vehicle registration (cost, expense, inspection, approval, Available) | `tests/product-ui/prd-workflows.test.ts`; `tests/intelligence-prod/prd-workflows.test.ts` (PostgreSQL with RLS) | Pass |
| B: Incoming enquiry (website, auto-assignment, persistence to shared lead table) | Both PRD workflow tests | Pass |
| C: AI customer enquiry | Needs a live channel integration | Not verified |
| D: Follow-up automation | Existing `automations.test.ts`; assignment and follow-up tasks in the PRD workflow tests | Pass (task creation); outbound sends not verified |
| E: Marketing campaign | Existing `advertising.test.ts`; auto-pause on booking in the PRD workflow tests | Partial |
| F: Vehicle sale (offer, booking, second booking refused, sale, revenue once, other leads notified) | Both PRD workflow tests | Pass |
| G: Investor settlement | Existing investor tests; not extended | Not re-verified |
| H: Multiple branches | Cross-branch assignment refusal and tenant isolation in the PRD tests; existing security tests | Pass |

## Test run for this change

| Suite | Result |
|---|---|
| `pnpm lint` | 0 errors (2 warnings, both pre-existing) |
| `pnpm typecheck` | Pass |
| `pnpm test:security` | 36/36 |
| `pnpm test:database` | 39/39 |
| `pnpm test:intelligence` | 39/39 |
| `pnpm test:product` | 47/47 (8 new) |
| `pnpm test:intelligence-prod` | 116/116 (1 new; the scoped-commands test extended to every new command) |
| `pnpm test:cloudflare` | 6/6 |
| `next build` (intelligence) | Pass |
| `pnpm test:browser` (Playwright) | Not run in this change |

## Recommended next items

1. Human handoff state for AI conversations (9.6).
2. A Customers page built on `customerDirectory` (6).
3. Live verification of Scenario C and outbound template sends once a messaging channel is connected.
4. Re-run Scenarios E and G end to end, and run the Playwright browser suite against the new drawer sections.

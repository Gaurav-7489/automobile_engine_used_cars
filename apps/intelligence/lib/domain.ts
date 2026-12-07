export type Role = "owner" | "manager" | "inventory" | "marketing" | "sales" | "finance" | "viewer";

export type Branch = { id: string; name: string; city: string; state: string; timezone: string; isDefault?: boolean };

export type Lifecycle = "available" | "reserved" | "preparation" | "sold" | "archived";

export type CostLedger = {
  acquisition: number;
  transport: number;
  inspection: number;
  refurbishment: number;
  fees: number;
};

export type Vehicle = {
  id: string;
  branchId: string;
  make: string;
  model: string;
  variant: string;
  year: number;
  fuel: "Diesel" | "Petrol" | "Hybrid" | "Electric";
  transmission: "Automatic" | "Manual";
  km: number;
  owners: number;
  registration: string; // masked by default
  status: Lifecycle;
  acquiredAt: string; // ISO instant
  soldAt?: string;
  asking: number | null;
  costs: CostLedger;
  costComplete: boolean;
  hasImages: boolean;
  enquiries14d: number;
  cohortMedianEnquiries: number;
  version: number;
  channels: string[];
  documents: { name: string; provided: boolean }[];
  /** Public photo addresses from the shared vehicle record (live workspaces). */
  photos?: string[];
  /** Itemised expenses recorded after acquisition (PRD 4.3). Each one is also added to the matching cost-ledger bucket. */
  expenses?: VehicleExpense[];
  /** Structured inspections, newest first (PRD 5). */
  inspections?: Inspection[];
  /** Every lifecycle change, newest first (PRD 4.2). */
  statusLog?: { at: string; from: Lifecycle; to: Lifecycle; by: string; note?: string }[];
};

export const VEHICLE_EXPENSE_CATEGORIES = ["Repairs", "Mechanical work", "Painting", "Servicing", "Cleaning", "Detailing", "Transportation", "Documentation", "Insurance", "Other"] as const;
export type VehicleExpenseCategory = (typeof VEHICLE_EXPENSE_CATEGORIES)[number];
export const PAYMENT_METHODS = ["Cash", "UPI", "Bank transfer", "Card", "Cheque", "Credit (unpaid)"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Amounts are paise. `bucket` is the cost-ledger line this expense was added to, so removal reverses exactly what was added. */
export type VehicleExpense = {
  id: string; amount: number; date: string; category: VehicleExpenseCategory; description: string; vendor: string; paymentMethod: PaymentMethod;
  receipt?: string; recordedBy: string; recordedAt: string; bucket: keyof CostLedger;
  voided?: { at: string; by: string; reason: string };
};

export const INSPECTION_CATEGORIES = ["Exterior", "Interior", "Engine", "Transmission", "Suspension", "Brakes", "Tyres", "Electrical systems", "Air conditioning", "Battery", "Accident or damage history", "Documentation"] as const;
export type InspectionCategory = (typeof INSPECTION_CATEGORIES)[number];
export type InspectionCondition = "Good" | "Fair" | "Needs repair" | "Not checked";
export type InspectionItem = { category: InspectionCategory; condition: InspectionCondition; notes: string; photos: string[] };
export type InspectionStatus = "Assigned" | "Completed" | "Approved" | "Rejected";
export type Inspection = {
  id: string; status: InspectionStatus; inspector: string; assignedBy: string; assignedAt: string;
  items: InspectionItem[];
  /** Repairs the inspector found necessary, with an estimate in paise. */
  repairs: { item: string; estimate: number }[];
  overall?: "Excellent" | "Good" | "Fair" | "Poor";
  completedAt?: string; decidedBy?: string; decidedAt?: string; decisionNote?: string;
};

export type Sale = {
  id: string;
  vehicleId: string;
  branchId: string;
  label: string;
  closedAt: string;
  salePrice: number;
  landed: number;
  directCosts: number;
  state: "Completed" | "Void" | "Unreconciled";
  note?: string;
  /** Sales completed from a lead: the lead, salesperson and booking deposit already counted inside salePrice. */
  leadId?: string;
  salesperson?: string;
  bookingAmount?: number;
};

export type InventoryEvent = {
  id: string;
  branchId: string;
  type: "acquired" | "sold";
  at: string;
  label: string;
  ref: string;
};

export type Listing = {
  id: string;
  make: string;
  model: string;
  variant: string;
  year: number;
  fuel: "Diesel" | "Petrol";
  transmission: "Automatic" | "Manual";
  km: number;
  owners: number;
  city: string;
  state: string;
  region: string;
  source: "Authorised feed A" | "Authorised feed B";
  observedAt: string;
  asking: number;
  estimate: number | null;
  matched: number;
  completeness: number; // 0..1 match completeness
  freshestDays: number;
  version: string;
};

export type EvidenceTier = "High" | "Moderate" | "Insufficient";

export type RegionStat = {
  region: string;
  state: string;
  n: number;
  median: number | null;
  q1: number | null;
  q3: number | null;
  observedAt: string | null;
  completeness: number;
  freshestDays: number;
  transport: number; // estimated cost to move to the base region
  fees: number;
  status: "ok" | "unavailable";
  aggregateOnly?: boolean;
};

export type PriceRequestStatus = "Draft" | "Pending" | "Approved" | "Applying" | "Applied" | "PartiallySynced" | "Failed" | "Rejected" | "Withdrawn";

export type ChannelSync = { channel: string; status: "Applied" | "Failed" | "Queued"; at?: string; syncId?: string; error?: string };

export type PriceRequest = {
  id: string;
  vehicleId: string;
  vehicleVersion: number;
  status: PriceRequestStatus;
  currentAsking: number;
  proposedAsking: number;
  estimate: number | null;
  rangeLow: number | null;
  rangeHigh: number | null;
  landed: number;
  holdingSelling: number;
  reason: string;
  requestedBy: string;
  requestedByName: string;
  requestedAt: string;
  approverName?: string;
  approvedBy?: string;
  decidedAt?: string;
  rejectReason?: string;
  evidenceAt: string;
  evidenceN: number;
  evidenceTier: EvidenceTier;
  methodVersion: string;
  userEdited: boolean;
  belowFloor: boolean;
  floorRationale?: string;
  channelScope: string[];
  syncs: ChannelSync[];
  history: { at: string; actor: string; action: string; detail?: string }[];
};

export type CampaignStatus = "Draft" | "Pending" | "Approved" | "Publishing" | "Active" | "Pausing" | "Paused" | "Failed" | "Completed";

export type Channel = { id: "search" | "meta" | "owned" | "marketplace"; name: string; connected: boolean; reason?: string };

export type Campaign = {
  id: string;
  name: string;
  vehicleId: string;
  vehicleVersion: number;
  objective: "Enquiries" | "Test-drive requests";
  status: CampaignStatus;
  step: number; // 1..5
  region: string;
  radiusKm: number;
  startDate: string;
  endDate: string;
  channels: { id: Channel["id"]; enabled: boolean; budget: number }[];
  totalCap30d: number;
  dailyCap: number;
  headline: string;
  body: string;
  creativeApproved: boolean;
  budgetApproved: boolean;
  approvedVersion?: number;
  utm: string;
  clickWindowDays: number;
  viewWindowDays: number;
  createdBy: string;
  createdByName: string;
  note?: string;
  platformAck?: "awaiting" | "acknowledged";
  /** Set when the campaign was started from VandLabs' plan for this car; the team still reviews, adjusts and approves it. */
  recommendation?: { version: string; segment: string; angle: string; priority: string };
  /** What each ad platform created for this campaign, once it has confirmed. Absent until then. */
  platform?: { google?: { campaign: string; budget: string }; meta?: { campaign: string; adset: string; ad: string } };
  metrics?: {
    spend: number; clicks: number; leads: number; qualified: number; testDrives: number;
    byChannel: { channel: string; spend: number; clicks: number; leads: number }[];
    daily: { date: string; spend: number; leads: number }[];
  };
  history: { at: string; actor: string; action: string }[];
};

export type LeadStage = "New" | "Contacted" | "Qualified" | "Appointment" | "Visited" | "Test drive" | "Negotiation" | "Won" | "Lost" | "Nurture";
export const LEAD_STAGES: LeadStage[] = ["New", "Contacted", "Qualified", "Appointment", "Visited", "Test drive", "Negotiation", "Won", "Lost", "Nurture"];

export type Lead = {
  id: string;
  name: string;
  contactMasked: string;
  contactFull: string;
  email?: string;
  vehicleId: string | null;
  source: string;
  stage: LeadStage;
  owner: string;
  branchId: string;
  createdAt: string;
  lastTouchAt: string;
  nextAction: string;
  nextActionAt?: string;
  nextActionTone?: "warning" | "neutral";
  consent: { marketing: boolean; service: boolean; evidence: string; capturedAt: string };
  saleId?: string;
  lostReason?: string;
  campaignId?: string;
  version: number;
  expectedGross?: number;
  interactions: { id: string; at: string; type: "Call" | "Message" | "Note" | "System" | "Appointment"; actor: string; outcome?: string; detail: string; delivery?: "Queued" | "Delivered" | "Failed" }[];
  tasks: { id: string; title: string; dueAt: string; done: boolean; doneAt?: string; doneBy?: string }[];
  appointment?: { id: string; at: string; kind: "Visit" | "Test drive"; status: "Scheduled" | "Completed" | "Cancelled" | "Rescheduled"; staff: string; previousAt?: string; cancelReason?: string };
  duplicateOf?: string;
  /** Website enquiries: what the customer asked for. Absent on leads added by staff. */
  enquiry?: LeadEnquiry;
  /** Every change of the person responsible, newest first (PRD 7.5). */
  assignments?: LeadAssignment[];
  /** Offers and counteroffers on the linked vehicle (PRD 12.2). */
  negotiation?: Negotiation;
  /** The booking taken against the linked vehicle (PRD 12.3). */
  booking?: Booking;
};

export type AssignmentMethod = "manual" | "round_robin" | "workload" | "vehicle" | "branch";
export type LeadAssignment = { at: string; from: string; to: string; reason: string; method: AssignmentMethod; by: string };

/** Amounts are paise. `minApproved` is the lowest price the salesperson may agree without an approver (floor % of landed cost). */
export type Negotiation = {
  vehicleId: string; asking: number | null; minApproved: number;
  offers: { id: string; at: string; by: string; kind: "Customer offer" | "Counteroffer"; amount: number; note: string; approvedBy?: string }[];
  agreed?: { amount: number; at: string; by: string; approvedBy?: string };
};

/** A booking is a deposit held against a vehicle. It is never revenue on its own: revenue is recorded once, by the sale. */
export type Booking = {
  id: string; vehicleId: string; amount: number; date: string; paymentMethod: PaymentMethod; reference: string; paymentStatus: "Received" | "Pending";
  status: "Confirmed" | "Cancelled" | "Converted"; createdBy: string; createdAt: string;
  cancellation?: { at: string; by: string; reason: string; refund: number };
  saleId?: string;
};

export type WebsiteEnquiryType = "vehicle" | "callback" | "test_drive" | "price" | "sell" | "visit" | "general" | "whatsapp";
export type LeadEnquiry = {
  type: WebsiteEnquiryType;
  /** The customer's preferred slot. A request only: staff confirm it by scheduling an appointment. */
  requested?: { date?: string; time?: string };
  /** Sell-your-car (acquisition) enquiries: the car the customer wants to sell. */
  sell?: { make: string; model: string; variant?: string; year: number; km: number; owners?: number; city?: string; expectedPrice?: number };
  site?: string;
  websiteReference?: string;
  attribution?: { utmSource?: string; utmMedium?: string; utmCampaign?: string; referrer?: string; page?: string };
  consentAt?: string;
};

export type AlertSeverity = "Critical" | "Warning" | "Due today" | "Overdue" | "Info";
export type AlertStatus = "Open" | "Snoozed" | "Resolved";

export type Alert = {
  id: string;
  type: "Integration" | "Pricing" | "Leads" | "Documents" | "Approvals";
  severity: AlertSeverity;
  title: string;
  recordRef: string;
  recordKind: "vehicle" | "lead" | "integration" | "price-request" | "campaign";
  trigger: string;
  owner: string;
  assignee: string;
  dueAt: string | null;
  dueLabel: string;
  actionLabel: string;
  status: AlertStatus;
  waiting?: boolean;
  firstSeen: string;
  lastSeen: string;
  occurrences: number;
  acknowledgedBy?: string;
  snoozeUntil?: string;
  snoozeReason?: string;
  resolution?: { code: string; note: string; at: string; by: string };
  branchId: string;
  history: { at: string; actor: string; action: string }[];
};

export type IntegrationState = "Not configured" | "Authorising" | "Connected" | "Degraded" | "Expired" | "Disconnected";

export type Integration = {
  id: string;
  name: string;
  kind: "Licensed feed" | "Advertising account" | "Inventory publishing";
  /** Advertising account only: which providers the dealership has really connected ("google", "meta"). */
  providers?: string[];
  state: IntegrationState;
  lastSuccessAt: string | null;
  scopes: string;
  detail: string;
  branchScope: string;
  cadence: string;
  freshnessSla: string;
  received: number;
  rejected: number;
  lastJob: string;
  logs: { id: string; at: string; job: string; received: number; rejected: number; status: "Success" | "Partial" | "Failed"; rejectedRows?: { row: number; reason: string }[] }[];
};

export type TeamMember = { id: string; name: string; email: string; role: Role; branchIds: string[]; mfa: boolean; status: "Active" | "Invited" };

export type ApiKey = { id: string; name: string; scope: string; branch: string; expiresAt: string; prefix: string; revoked: boolean; createdAt: string };

export type AuditEvent = { id: string; at: string; actor: string; action: string; target: string; detail: string };

export type Scenario = {
  id: string;
  listingId: string;
  offer: number;
  transport: number;
  inspection: number;
  refurbishment: number;
  fees: number;
  holdingSelling: number;
  targetResale: number;
  savedAt: string;
  by: string;
  version: number;
};

export type AcquisitionReview = {
  id: string;
  listingId: string;
  targetOffer: number;
  scenario: Scenario;
  evidenceAt: string;
  evidenceN: number;
  evidenceTier: EvidenceTier;
  rationale: string;
  status: "Draft" | "Pending";
  createdBy: string;
  createdAt: string;
};

export type SavedSearch = { id: string; name: string; query: string; cadence: "Off" | "Daily" | "Weekly"; createdAt: string };

/** sub is the account id, tid the workspace (tenant). iat is the issue time in seconds; role and branches are re-read from the database on every request. */
/** `amr`: how this session was authenticated. "google" sessions came through verified Google sign-in; older ones carry none. */
export type Session = { sub: string; name: string; email: string; role: Role; branchIds: string[]; exp: number; tid?: string; iat?: number; amr?: "google" | "password" };

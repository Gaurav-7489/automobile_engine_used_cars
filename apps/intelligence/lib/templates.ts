import type { Branch, Lead, Vehicle } from "./domain";
import { formatExact } from "./format";

/**
 * Quick replies and templates (PRD 8.4). Placeholders are filled from the actual customer and vehicle records. A template that
 * needs a value the records do not have is not sent half-filled: renderTemplate reports what is missing instead.
 */
export type TemplateKey =
  | "acknowledge" | "availability" | "specifications" | "price" | "finance" | "test_drive" | "location" | "follow_up" | "negotiation" | "booking_confirmed" | "purchase_complete";

export type MessageTemplate = { key: TemplateKey; label: string; text: string; marketing: boolean };

export const TEMPLATES: MessageTemplate[] = [
  { key: "acknowledge", label: "Enquiry received", marketing: false, text: "Hello {customer}, thank you for your enquiry with {dealer}. {salesperson} will help you with the {vehicle}." },
  { key: "availability", label: "Vehicle availability", marketing: false, text: "Hello {customer}, the {vehicle} ({stock}) is {availability} at our {branch} branch." },
  { key: "specifications", label: "Vehicle specifications", marketing: false, text: "The {vehicle}: {year}, {fuel}, {transmission}, {km}, {owners}." },
  { key: "price", label: "Price information", marketing: false, text: "The asking price for the {vehicle} is {price}. Let us know if you would like to see it." },
  { key: "finance", label: "Financing enquiry", marketing: false, text: "Hello {customer}, we can help you with finance options for the {vehicle}. {salesperson} will share the details." },
  { key: "test_drive", label: "Test-drive scheduling", marketing: false, text: "Hello {customer}, would you like to test drive the {vehicle}? Tell us a day and time that suits you." },
  { key: "location", label: "Location sharing", marketing: false, text: "You can see the {vehicle} at {dealer}, {branch}, {city}." },
  { key: "follow_up", label: "Follow-up", marketing: false, text: "Hello {customer}, just checking whether you have any more questions about the {vehicle}." },
  { key: "negotiation", label: "Negotiation", marketing: false, text: "Hello {customer}, thank you for your offer on the {vehicle}. {salesperson} will get back to you shortly." },
  { key: "booking_confirmed", label: "Booking confirmation", marketing: false, text: "Hello {customer}, your booking {booking} of {booking_amount} for the {vehicle} is confirmed." },
  { key: "purchase_complete", label: "Purchase completion", marketing: false, text: "Congratulations {customer} on your {vehicle}! Thank you for choosing {dealer}." },
];

export type TemplateContext = { lead: Lead; vehicle: Vehicle | null; dealer: string; branch: Branch | undefined };

const AVAILABILITY: Record<Vehicle["status"], string | null> = { available: "available", reserved: "reserved for another customer", preparation: "being prepared", sold: null, archived: null };

export function templateValues(ctx: TemplateContext): Record<string, string | null> {
  const v = ctx.vehicle;
  const firstName = ctx.lead.name && ctx.lead.name !== "Unnamed lead" ? ctx.lead.name.split(" ")[0] : null;
  return {
    customer: firstName, dealer: ctx.dealer || null, branch: ctx.branch?.name ?? null, city: ctx.branch?.city ?? null,
    salesperson: ctx.lead.owner && ctx.lead.owner !== "Unassigned" ? ctx.lead.owner : null,
    vehicle: v ? `${v.year} ${v.make} ${v.model}${v.variant ? ` ${v.variant}` : ""}` : null, stock: v?.id ?? null, year: v ? String(v.year) : null, fuel: v?.fuel ?? null, transmission: v?.transmission ?? null,
    km: v ? `${v.km.toLocaleString("en-IN")} km` : null, owners: v ? `${v.owners} owner${v.owners === 1 ? "" : "s"}` : null,
    // Price is only offered for a car that is actually for sale, and never for a sold car.
    price: v && v.asking !== null && (v.status === "available" || v.status === "reserved") ? formatExact(v.asking) : null,
    availability: v ? AVAILABILITY[v.status] : null,
    booking: ctx.lead.booking?.status === "Confirmed" ? ctx.lead.booking.id : null,
    booking_amount: ctx.lead.booking?.status === "Confirmed" ? formatExact(ctx.lead.booking.amount) : null,
  };
}

export function renderTemplate(text: string, ctx: TemplateContext): { text: string; missing: string[] } {
  const values = templateValues(ctx);
  const missing = new Set<string>();
  const out = text.replace(/\{([a-z_]+)\}/g, (whole, key: string) => {
    if (!(key in values)) { missing.add(key); return whole; }
    const value = values[key];
    if (value === null || value === "") { missing.add(key); return whole; }
    return value;
  });
  return { text: out, missing: [...missing] };
}

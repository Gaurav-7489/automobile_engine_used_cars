/**
 * Reads one car listing from a dealership's website page and decides whether it can be added to stock automatically.
 *
 * A listing is added only when every field is found once and the values agree with each other. Anything missing, unusual or
 * contradictory is held for the dealer to check, with the reason written down so the dealer knows exactly what to look at.
 * Nothing here decides a price is right: it only refuses to guess when the page is unclear.
 */

export const KNOWN_MAKES = [
  "Maruti Suzuki", "Maruti", "Hyundai", "Tata", "Mahindra", "Toyota", "Honda", "Kia", "MG", "Renault", "Nissan", "Ford",
  "Volkswagen", "Skoda", "Jeep", "Volvo", "BMW", "Mercedes-Benz", "Mercedes", "Audi", "Chevrolet", "Datsun", "Fiat",
  "Jaguar", "Land Rover", "Mini", "Porsche", "Citroen", "Isuzu",
] as const;

const FUELS = ["Petrol", "Diesel", "CNG", "Electric", "Hybrid"] as const;
const THIS_YEAR = new Date().getFullYear();

export type ListingDetails = {
  make: string | null;
  model: string | null;
  year: number | null;
  priceRupees: number | null;
  km: number | null;
  fuel: string | null;
  registration: string | null;
};

export type ListingCheck = { details: ListingDetails; reasons: string[] };

/** "₹ 5.2 lakh", "Rs. 5,20,000", "₹52 lakh", "1.2 Cr" → rupees. Returns every distinct price found on the page. */
export function pricesIn(text: string): number[] {
  const found = new Set<number>();
  for (const m of text.matchAll(/(?:₹|Rs\.?|INR)\s*([\d][\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|cr)?/gi)) {
    const base = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(base)) continue;
    const unit = (m[2] ?? "").toLowerCase();
    const multiplier = unit.startsWith("lak") || unit.startsWith("lac") ? 100_000 : unit.startsWith("cr") ? 10_000_000 : 1;
    found.add(Math.round(base * multiplier));
  }
  return [...found];
}

export function checkListing(title: string, text: string, url: string): ListingCheck {
  const head = `${title} ${text}`;
  const makes = [...new Set(KNOWN_MAKES.filter((make) => new RegExp(`\\b${make.replace(/[-\s]/g, "[-\\s]")}\\b`, "i").test(head)).map((m) => (m === "Maruti" ? "Maruti Suzuki" : m === "Mercedes" ? "Mercedes-Benz" : m)))];
  const makeMatch = makes.length === 1 ? new RegExp(`\\b${makes[0].replace(/[-\s]/g, "[-\\s]")}\\b\\s+([A-Za-z][A-Za-z0-9-]*)`, "i").exec(head) : null;
  const model = makeMatch && !/^(car|cars|for|sale|used|in)$/i.test(makeMatch[1]) ? makeMatch[1] : null;

  const years = [...new Set([...head.matchAll(/\b(19[89]\d|20[0-3]\d)\b/g)].map((m) => Number(m[1])))].filter((y) => y >= 1990 && y <= THIS_YEAR + 1);
  const prices = pricesIn(head);
  const kms = [...head.matchAll(/(\d{1,3}(?:,\d{3})+|\d{4,6})\s*(?:km|kms|kilometres|kilometers)\b/gi)].map((m) => Number(m[1].replace(/,/g, "")));
  const fuel = FUELS.find((f) => new RegExp(`\\b${f}\\b`, "i").test(head)) ?? null;
  const registration = /\b([A-Z]{2})[ -]?(\d{1,2})[ -]?([A-Z]{1,3})[ -]?(\d{4})\b/.exec(head);

  const details: ListingDetails = {
    make: makes.length === 1 ? makes[0] : null,
    model,
    year: years.length === 1 ? years[0] : null,
    priceRupees: prices.length === 1 ? prices[0] : null,
    km: kms.length >= 1 ? kms[0] : null,
    fuel,
    registration: registration ? `${registration[1]}${registration[2].padStart(2, "0")}${registration[3]}${registration[4]}` : null,
  };

  const reasons: string[] = [];
  if (makes.length === 0) reasons.push("The make was not found on the page.");
  if (makes.length > 1) reasons.push(`The page names more than one make (${makes.join(", ")}).`);
  if (makes.length === 1 && !model) reasons.push("The model was not found next to the make.");
  if (years.length === 0) reasons.push("The year was not found.");
  if (years.length > 1) reasons.push(`The page shows more than one year (${years.join(", ")}).`);
  if (prices.length === 0) reasons.push("The price was not found.");
  if (prices.length > 1) reasons.push(`The page shows more than one price (${prices.map((p) => `₹${p.toLocaleString("en-IN")}`).join(", ")}).`);
  if (prices.length === 1 && (prices[0] < 50_000 || prices[0] > 20_000_000)) reasons.push(`The price (₹${prices[0].toLocaleString("en-IN")}) looks unusual for a car.`);
  if (kms.length === 0) reasons.push("The kilometres driven were not found.");
  if (kms.length > 1 && new Set(kms).size > 1) reasons.push("The page shows more than one kilometre reading.");
  if (kms.length >= 1 && kms[0] > 400_000) reasons.push(`The kilometres (${kms[0].toLocaleString("en-IN")}) look unusual.`);
  if (!/^https:\/\//.test(url)) reasons.push("The listing address is not secure.");

  return { details, reasons };
}

import type { ListingDetails } from "./server/listing-check";

/** A website listing carried into the Add vehicle form. Only what the listing states clearly is filled in. */
export const STOCK_PREFILL_KEY = "vandlabs.stockPrefill";

export type StockPrefill = {
  listingUrl: string;
  title: string;
  make: string; model: string; year: string; km: string; fuel: string; registration: string; asking: string;
};

const FUEL_OPTIONS = ["Petrol", "Diesel", "Hybrid", "Electric"];

export function prefillFromListing(listing: { url: string; title: string; details: ListingDetails }): StockPrefill {
  const d = listing.details;
  return {
    listingUrl: listing.url,
    title: listing.title,
    make: d.make ?? "",
    model: d.model ?? "",
    year: d.year ? String(d.year) : "",
    km: d.km ? String(d.km) : "",
    fuel: d.fuel && FUEL_OPTIONS.includes(d.fuel) ? d.fuel : "",
    registration: d.registration ?? "",
    asking: d.priceRupees ? String(d.priceRupees) : "",
  };
}

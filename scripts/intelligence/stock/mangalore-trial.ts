/**
 * Trial stock from the Mangalore partner dealership (received 4 December 2026), sold through VandLabs as a demonstration
 * of the platform for that dealer. Details are as the dealer sent them; photos are the dealer's own, in
 * apps/intelligence/public/stock/<ref>/ (resized, metadata removed).
 *
 * Prices are rupees and negotiable. The dealer did not send registration numbers or what they want net of commission, so
 * `floorPrice` is the asking price until the dealer confirms a lower figure.
 */
export type DealerStockCar = {
  ref: string; make: string; model: string; variant: string; year: number; price: number; floorPrice: number;
  fuel: "Petrol" | "Diesel" | "Hybrid" | "Electric"; transmission: "Automatic" | "Manual"; km: number; owners: number;
  bodyType: string; exterior: string; interior: string; registrationState: string; drive: string; seats: string;
  photos: number; highlights: string[]; description: string; featured: boolean;
};

export const MANGALORE_TRIAL_STOCK: DealerStockCar[] = [
  {
    ref: "mng-fortuner-2020", make: "Toyota", model: "Fortuner", variant: "2.8 4x2 AT", year: 2020, price: 2_990_000, floorPrice: 2_990_000,
    fuel: "Diesel", transmission: "Automatic", km: 76_000, owners: 2, bodyType: "SUV", exterior: "Pearl White", interior: "Tan leather",
    registrationState: "Karnataka", drive: "2WD (4x2)", seats: "7", photos: 9, featured: true,
    highlights: ["Automatic gearbox", "Tan leather upholstery", "7 seats", "Karnataka registration", "Price negotiable"],
    description: "2020 Toyota Fortuner 2.8 diesel automatic, two-wheel drive. Second owner, 76,000 km. White with tan leather interior and seven seats. Price negotiable.",
  },
  {
    ref: "mng-innova-crysta-2018", make: "Toyota", model: "Innova Crysta", variant: "2.4 GX MT", year: 2018, price: 1_750_000, floorPrice: 1_750_000,
    fuel: "Diesel", transmission: "Manual", km: 81_000, owners: 1, bodyType: "MUV", exterior: "Silver", interior: "Beige",
    registrationState: "Karnataka", drive: "2WD", seats: "7", photos: 9, featured: false,
    highlights: ["Single owner", "GX variant", "Beige seat covers", "Karnataka registration", "Price negotiable"],
    description: "2018 Toyota Innova Crysta GX diesel, manual. Single owner, 81,000 km. Silver with beige interior. Price negotiable.",
  },
  {
    ref: "mng-thar-2024", make: "Mahindra", model: "Thar", variant: "4x4 AT", year: 2024, price: 1_690_000, floorPrice: 1_690_000,
    fuel: "Diesel", transmission: "Automatic", km: 33_000, owners: 1, bodyType: "SUV", exterior: "Black", interior: "Black",
    registrationState: "Karnataka", drive: "4x4", seats: "4", photos: 9, featured: true,
    highlights: ["4x4 with automatic gearbox", "Single owner", "Hard top", "Karnataka registration", "Price negotiable"],
    description: "2024 Mahindra Thar 4x4 diesel automatic, hard top. Single owner, 33,000 km. Black. Price negotiable.",
  },
];

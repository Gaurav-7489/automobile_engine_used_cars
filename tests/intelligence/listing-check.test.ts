import { test } from "node:test";
import assert from "node:assert/strict";
import { checkListing, pricesIn } from "../../apps/intelligence/lib/server/listing-check";

const URL_OK = "https://dealer.example.com/cars/swift-2020";

test("prices are read in lakhs, crores and Indian commas", () => {
  assert.deepEqual(pricesIn("Price ₹ 5.2 Lakh"), [520_000]);
  assert.deepEqual(pricesIn("Rs. 5,20,000 only"), [520_000]);
  assert.deepEqual(pricesIn("₹1.2 Cr"), [12_000_000]);
  assert.deepEqual(pricesIn("EMI from Rs 12,000 per month"), [12_000]);
});

test("a complete, consistent listing is added automatically", () => {
  const check = checkListing("Maruti Suzuki Swift VXi 2020", "Maruti Suzuki Swift VXi, 2020, Petrol, 34,500 km, ₹ 5.2 Lakh, KL 07 CD 4321", URL_OK);
  assert.deepEqual(check.reasons, []);
  assert.equal(check.details.make, "Maruti Suzuki");
  assert.equal(check.details.model, "Swift");
  assert.equal(check.details.year, 2020);
  assert.equal(check.details.priceRupees, 520_000);
  assert.equal(check.details.km, 34_500);
  assert.equal(check.details.fuel, "Petrol");
  assert.equal(check.details.registration, "KL07CD4321");
});

test("a missing price is held for review, with the reason", () => {
  const check = checkListing("Hyundai Creta 2019", "Hyundai Creta 2019 Diesel 60,000 km. Call for price.", URL_OK);
  assert.ok(check.reasons.some((r) => /price was not found/.test(r)));
});

test("two different prices on one page are held for review", () => {
  const check = checkListing("Tata Nexon 2021", "Tata Nexon 2021 Petrol 20,000 km. Was ₹ 9.5 Lakh, now ₹ 8.9 Lakh", URL_OK);
  assert.ok(check.reasons.some((r) => /more than one price/.test(r)));
  assert.equal(check.details.priceRupees, null, "no price is guessed when the page disagrees with itself");
});

test("two makes on one page are held for review", () => {
  const check = checkListing("Honda City vs Hyundai Verna 2018", "Honda City 2018 and Hyundai Verna 2018, 50,000 km, ₹ 6 Lakh", URL_OK);
  assert.ok(check.reasons.some((r) => /more than one make/.test(r)));
  assert.equal(check.details.make, null);
});

test("an unusual price or mileage is flagged, not corrected", () => {
  const cheap = checkListing("Toyota Innova 2016", "Toyota Innova 2016 Diesel 90,000 km ₹ 20,000", URL_OK);
  assert.ok(cheap.reasons.some((r) => /looks unusual/.test(r)));
  const high = checkListing("Toyota Innova 2016", "Toyota Innova 2016 Diesel 900,000 km ₹ 6 Lakh", URL_OK);
  assert.ok(high.reasons.some((r) => /kilometres .* look unusual/.test(r)));
});

test("a page that is not a car listing is held for review", () => {
  const check = checkListing("About us", "Our showroom has been open since 1998. Visit us on Monday to Saturday.", URL_OK);
  assert.ok(check.reasons.some((r) => /make was not found/.test(r)));
  assert.ok(check.reasons.length >= 3);
});

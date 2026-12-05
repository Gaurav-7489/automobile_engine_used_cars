import assert from "node:assert/strict";
import { test } from "node:test";
import { photoHostAllowed } from "../../apps/intelligence/lib/server/photo-hosts";

test("post studio reads photos from the blob store and the app's own origin only", () => {
  const before = { origin: process.env.APP_ORIGIN, hosts: process.env.PHOTO_HOSTS };
  try {
    process.env.APP_ORIGIN = "https://app.example.com";
    delete process.env.PHOTO_HOSTS;
    assert.equal(photoHostAllowed("abc.public.blob.vercel-storage.com"), true);
    assert.equal(photoHostAllowed("app.example.com"), true);
    assert.equal(photoHostAllowed("APP.EXAMPLE.COM"), true);
    assert.equal(photoHostAllowed("evil.example.com"), false);
    assert.equal(photoHostAllowed("app.example.com.evil.test"), false);
    process.env.APP_ORIGIN = "not a url";
    assert.equal(photoHostAllowed("app.example.com"), false);
  } finally {
    if (before.origin === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = before.origin;
    if (before.hosts !== undefined) process.env.PHOTO_HOSTS = before.hosts;
  }
});

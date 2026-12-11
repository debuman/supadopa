// Slow staging check against actual Storage timestamps and the deployed cleanup worker.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { target } from "../test-target.mjs";
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const pub = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const guest = createClient(target.origin, pub, options);
const admin = createClient(
  target.origin,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  options,
);
const { data, error } = await guest.auth.signInAnonymously();
assert.ifError(error);
const key = data.user.id + "/" + crypto.randomUUID();
const bucket = admin.storage.from("documents");
async function cleanup() {
  const res = await fetch(target.origin + "/functions/v1/cleanup-guests", {
    method: "POST",
    headers: {
      apikey: pub,
      "x-maintenance-token": process.env.GUEST_CLEANUP_TOKEN,
    },
  });
  assert.equal(res.status, 200);
}
try {
  assert.ifError(
    (
      await guest.storage
        .from("documents")
        .upload(
          key,
          new Blob(["Unattached staging fixture"], { type: "text/plain" }),
        )
    ).error,
  );
  await cleanup();
  assert.ifError((await bucket.download(key)).error);
  console.log(
    "Fresh upload survived. Waiting for the 30-minute Storage grace period.",
  );
  await delay(30 * 60 * 1000 + 5000);
  await cleanup();
  // Listing checks object existence without reusing previously downloaded bytes.
  const { data: remaining, error: listError } = await bucket.list(
    data.user.id,
    { search: key.split("/")[1] },
  );
  assert.ifError(listError);
  assert.equal(remaining.length, 0);
  console.log(
    "Expired unreferenced Storage upload removed by the deployed worker.",
  );
} finally {
  assert.ifError((await bucket.remove([key])).error);
  assert.ifError((await admin.auth.admin.deleteUser(data.user.id)).error);
}

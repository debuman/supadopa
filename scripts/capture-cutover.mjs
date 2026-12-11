// Operator probe for the same previously public URL, without a cache-busting query.
import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
const url = new URL(process.env.VITE_SUPABASE_URL);
assert.equal(url.hostname, process.env.SUPABASE_PROJECT_REF + ".supabase.co");
const db = createClient(url.origin, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const action = process.argv[2];
assert.ok(
  ["--warm", "--make-private", "--verify", "--purge"].includes(action),
  "Choose --warm, --make-private, --verify or --purge",
);
const { data: config, error } = await db.storage.getBucket("captures");
assert.ifError(error);
if (action === "--make-private") {
  if (config.public) {
    const result = await db.storage.updateBucket("captures", {
      public: false,
      fileSizeLimit: config.file_size_limit,
      allowedMimeTypes: config.allowed_mime_types,
    });
    assert.ifError(result.error);
  }
  const confirmed = await db.storage.getBucket("captures");
  assert.ifError(confirmed.error);
  assert.equal(confirmed.data.public, false);
  console.log("Storage reports captures private. Apply migration 011 and probe the original URLs.");
} else if (action === "--purge") {
  assert.equal(config.public, false);
  const result = await db.storage.purgeBucketCache("captures");
  assert.ifError(result.error);
  console.log("Capture CDN purge accepted. Verify after propagation.");
} else {
  assert.equal(config.public, action === "--warm");
  const { data: images, error } = await db
    .from("items")
    .select("image_path")
    .eq("item_type", "image")
    .eq("is_public", true)
    .eq("is_seeded", true)
    .order("id")
    .limit(2);
  assert.ifError(error);
  assert.ok(images.length, "Expected a public seeded diagram");
  for (const [n, row] of images.entries()) {
    const raw = db.storage.from("captures").getPublicUrl(row.image_path)
      .data.publicUrl;
    const res = await fetch(raw);
    await res.body?.cancel();
    console.log(
      "Diagram",
      n + 1,
      "HTTP",
      res.status,
      "CDN",
      res.headers.get("cf-cache-status"),
      "Cache-Control",
      res.headers.get("cache-control"),
    );
    if (action === "--warm") assert.equal(res.status, 200);
    else
      assert.ok(
        [400, 401, 403, 404].includes(res.status),
        "The previously served public URL is still reachable or unavailable for verification.",
      );
  }
}

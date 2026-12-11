// Run on a disposable project. The cleanup endpoint processes a whole bounded batch.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  admin,
  target,
  createTestMembers,
  withLegacyGuest,
} from "./test-target.mjs";

const pub = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
await using fixture = await createTestMembers(2);
const [{ db: owner, id: ownerId }, { db: visitor, id: visitorId }] =
  fixture.members;
const ids = [],
  files = [];
const hostRef = target.hostname.split(".")[0];
assert.equal(hostRef, process.env.SUPABASE_PROJECT_REF);
async function rows(q) {
  const { data, error } = await q;
  assert.ifError(error);
  return data;
}
async function memory(fields = {}, writer = owner) {
  const id = crypto.randomUUID();
  ids.push(id);
  await rows(
    writer.from("items").insert({
      id,
      user_id: ownerId,
      item_type: "note",
      title: "Stage check",
      summary: "Stage check",
      ...fields,
    }),
  );
  return id;
}
async function edge(name, body, db = owner, headers = {}) {
  const { data } = await db.auth.getSession();
  return fetch(target.origin + "/functions/v1/" + name, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + data.session.access_token,
      apikey: pub,
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
const stageSql = async (query) => {
  assert.ok(
    process.env.SUPABASE_ACCESS_TOKEN,
    "Staging management token required for the cleanup queue fixture",
  );
  const res = await fetch(
    "https://api.supabase.com/v1/projects/" + hostRef + "/database/query",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + process.env.SUPABASE_ACCESS_TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query }),
    },
  );
  assert.ok(res.ok, "Test fixture SQL returned HTTP " + res.status);
  return res.json();
};
const before = process.argv.includes("--before-cutover");
const bytes = new Uint8Array(
  await readFile(new URL("./fixtures/samples/routing.png", import.meta.url)),
);
async function upload() {
  const key = ownerId + "/" + crypto.randomUUID() + ".png";
  files.push(key);
  await rows(
    owner.storage
      .from("captures")
      .upload(key, bytes, { contentType: "image/png" }),
  );
  return key;
}
const expectedRaw = before ? [200] : [400, 401, 403, 404];
try {
  // Snapshot old keys before creating a fixture. Prefer any previously served seed diagrams.
  const existing = await rows(
    admin
      .from("items")
      .select("image_path,is_seeded")
      .eq("item_type", "image")
      .not("image_path", "is", null)
      .order("is_seeded", { ascending: false })
      .order("id")
      .limit(2),
  );
  const key = await upload();
  const id = await memory({ item_type: "image", image_path: key });
  const read = async (db, expected) => {
    const r = await edge("read-capture", { item_id: id }, db);
    assert.equal(r.status, expected);
    if (expected === 200) {
      assert.equal(r.headers.get("content-type"), "image/png");
      assert.equal(r.headers.get("cache-control"), "private, no-store");
      assert.equal(r.headers.get("x-content-type-options"), "nosniff");
      assert.deepEqual(new Uint8Array(await r.arrayBuffer()), bytes);
    }
  };
  await read(owner, 200);
  await read(visitor, 404);
  await rows(
    admin
      .from("items")
      .update({ is_public: true })
      .eq("id", id)
      .select("id")
      .single(),
  );
  await read(owner, 200);
  await read(visitor, 404);
  await rows(
    admin
      .from("items")
      .update({ is_public: false })
      .eq("id", id)
      .select("id")
      .single(),
  );
  await read(visitor, 404);
  const raw = owner.storage.from("captures").getPublicUrl(key).data.publicUrl;
  const direct = await fetch(raw);
  await direct.body?.cancel();
  assert.ok(
    expectedRaw.includes(direct.status),
    "Unexpected direct capture response: HTTP " + direct.status,
  );
  if (!before)
    assert.ok((await visitor.storage.from("captures").download(key)).error);
  const priorStatuses = [];
  for (const image of existing) {
    const exact = owner.storage.from("captures").getPublicUrl(image.image_path)
      .data.publicUrl;
    const response = await fetch(exact);
    await response.body?.cancel();
    console.log(
      image.is_seeded ? "Legacy seed CDN URL" : "Existing capture CDN URL",
      "returned HTTP",
      response.status,
      response.headers.get("cf-cache-status") ?? "",
    );
    priorStatuses.push(response.status);
  }
  if (existing.length === 0)
    console.log(
      "No pre-existing capture item URL to probe. New fixture's raw URL returned HTTP",
      direct.status,
    );
  console.log(
    "PASS capture bytes, member isolation across legacy visibility changes and raw URL mode",
  );
  if (!before) {
    const work = await memory();
    const simultaneous = await Promise.all([
      edge("ingest-item", { item_id: work, curated: true }),
      edge("ingest-item", { item_id: work, curated: true }),
    ]);
    const statuses = [];
    for (const r of simultaneous) {
      assert.equal(r.status, 200);
      statuses.push((await r.json()).status);
    }
    assert.ok(statuses.includes("ready"));
    assert.ok(
      statuses.every((status) => ["ready", "processing"].includes(status)),
    );
    const [meter] = await stageSql(
      `select sum(used)::integer as used from vault_internal.usage where scope='user:${ownerId}' and class='ingest' and period='day'`,
    );
    assert.equal(
      meter.used,
      1,
      "A concurrent pair should reserve exactly one attempt",
    );
    console.log("PASS simultaneous Edge ingestion");
    const held = await memory(),
      ip = crypto.randomUUID().replaceAll("-", "").repeat(2);
    const claims = await Promise.all(
      Array.from({ length: 4 }, () =>
        rows(
          admin.rpc("claim_ingestion", {
            item_id: held,
            owner_id: ownerId,
            ip_hash: ip,
          }),
        ),
      ),
    );
    assert.equal(claims.filter((c) => c.state === "claimed").length, 1);
    assert.equal(claims.filter((c) => c.state === "busy").length, 3);
    const ticket = claims.find((c) => c.ticket).ticket;
    assert.equal(
      await rows(
        admin.rpc("reserve_vision", {
          item_id: held,
          ticket,
          ip_hash: ip,
          units: 8,
        }),
      ),
      0,
    );
    assert.ok(
      (await rows(
        admin.rpc("reserve_vision", {
          item_id: held,
          ticket,
          ip_hash: ip,
          units: 1,
        }),
      )) > 0,
    );
    assert.ok(
      (
        await owner.rpc("claim_ingestion", {
          item_id: held,
          owner_id: ownerId,
          ip_hash: ip,
        })
      ).error,
    );
    // A staging-only daily-counter fixture avoids minute-boundary timing races or paid calls.
    await stageSql(`insert into vault_internal.usage values ('user:${ownerId}','ingest','day',date_trunc('day',now(),'UTC'),100)
  on conflict(scope,class,period,starts_at) do update set used=100`);
    const limited = await edge("ingest-item", { item_id: await memory() });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    assert.match((await limited.json()).error, /retry/i);
    console.log("PASS claim isolation, vision units, HTTP 429 and Retry-After");
    const old = new Date(Date.now() - 31 * 86400000).toISOString();
    const memberMemory = await memory({ created_at: old }, admin);
    await withLegacyGuest(async ({ id: archivedGuestId }) => {
      const expired = await memory(
          { user_id: archivedGuestId, created_at: old },
          admin,
        ),
        seeded = await memory(
          { user_id: archivedGuestId, created_at: old, is_seeded: true },
          admin,
        );
      assert.ok(
        (
          await owner
            .from("items")
            .update({ is_seeded: true })
            .eq("id", memberMemory)
        ).error,
      );
      assert.ok(
        (
          await owner.from("items").insert({
            user_id: ownerId,
            item_type: "note",
            is_seeded: true,
          })
        ).error,
      );
      const recentOrphan = await upload(),
        queued = await upload();
      // Model a previous sweep's durable retry record. Only synthetic UUID keys enter SQL.
      // Direct Storage operations in this suite always go through the Storage API.
      await stageSql(
        `insert into vault_internal.orphans(bucket,name) values ('captures','${queued}')`,
      );
      assert.equal((await edge("cleanup-guests", {})).status, 401);
      const cleaned = await edge("cleanup-guests", {}, owner, {
        "x-maintenance-token": process.env.GUEST_CLEANUP_TOKEN,
      });
      assert.equal(cleaned.status, 200);
      assert.ok((await cleaned.json()).removed >= 1);
      const kept = await rows(
        admin
          .from("items")
          .select("id")
          .in("id", [seeded, expired, memberMemory]),
      );
      assert.deepEqual(
        new Set(kept.map((r) => r.id)),
        new Set([seeded, memberMemory]),
      );
      assert.ok((await owner.storage.from("captures").download(queued)).error);
      assert.ifError(
        (await owner.storage.from("captures").download(recentOrphan)).error,
      );
      await read(owner, 200);
      console.log(
        "PASS seed protection, expired guest cleanup, Storage retry and upload grace",
      );
    });
    const screenshot = crypto.randomUUID(),
      screenshotPath = visitorId + "/" + screenshot;
    files.push(screenshotPath);
    ids.push(screenshot);
    await rows(
      visitor.storage
        .from("captures")
        .upload(screenshotPath, bytes, { contentType: "image/png" }),
    );
    await rows(
      visitor.from("items").insert({
        id: screenshot,
        user_id: visitorId,
        item_type: "image",
        image_path: screenshotPath,
      }),
    );
    const indexed = await edge("ingest-item", { item_id: screenshot }, visitor);
    assert.equal(indexed.status, 200);
    assert.equal((await indexed.json()).status, "ready");
    const row = await rows(
      visitor.from("items").select("summary").eq("id", screenshot).single(),
    );
    assert.ok(row.summary?.length);
    const linked = await memory(
      { user_id: visitorId, item_type: "image", image_path: screenshotPath },
      visitor,
    );
    const erased = await edge(
      "delete-memory",
      { item_id: screenshot },
      visitor,
    );
    assert.equal(erased.status, 200);
    assert.equal(
      (await edge("read-capture", { item_id: screenshot }, visitor)).status,
      404,
    );
    assert.equal(
      (await edge("read-capture", { item_id: linked }, visitor)).status,
      200,
    );
    assert.equal(
      (await edge("delete-memory", { item_id: linked }, visitor)).status,
      200,
    );
    const remaining = await rows(
      admin.storage.from("captures").list(visitorId, { search: screenshot }),
    );
    assert.ok(!remaining.some((file) => file.name === screenshot));
    console.log(
      "PASS private screenshot Vision ingestion and shared original removed only after its last reference",
    );
  }
  for (const status of priorStatuses)
    assert.ok(
      expectedRaw.includes(status),
      "Pre-existing capture CDN URL returned HTTP " + status,
    );
} finally {
  if (files.length) await rows(admin.storage.from("captures").remove(files));
  if (ids.length) await rows(admin.from("items").delete().in("id", ids));
}

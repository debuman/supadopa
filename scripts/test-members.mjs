// Run after the member-only migration and Edge deployments on the test project.
import assert from "node:assert/strict";
import {
  admin,
  createTestClient,
  withLegacyGuest,
  withTestMembers,
} from "./test-target.mjs";

async function data(query) {
  const result = await query;
  assert.ifError(result.error);
  return result.data;
}

// Revoking table privileges yields 42501. An RLS policy hiding rows yields an empty array.
async function assertInvisible(query) {
  const result = await query;
  if (result.error)
    assert.equal(result.error.code, "42501", result.error.message);
  else assert.deepEqual(result.data, []);
}

async function edgeStatus(db, name, body) {
  const { error } = await db.functions.invoke(name, { body });
  return error?.context?.status ?? 200;
}

async function within(promise, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Timed out waiting for " + label)),
          20000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function join(channel, denied = false) {
  const result = await within(
    new Promise((resolve) => {
      channel.subscribe((status, error) => {
        if (status !== "CLOSED") resolve({ status, error });
      });
    }),
    "Realtime join",
  );
  if (denied) {
    assert.equal(result.status, "CHANNEL_ERROR");
    assert.match(
      result.error?.message ?? "",
      /authoriz|permission|access.?denied/i,
    );
  } else {
    assert.equal(result.status, "SUBSCRIBED", result.error?.message);
  }
}

// Exercise the same private Broadcast subscriptions as the browser, with a real DB change.
async function realtime(owner, other, guest) {
  const clients = [owner, other, guest];
  const channels = [];
  const messages = [];
  let received;
  const id = crypto.randomUUID();
  try {
    for (const { db, session } of clients)
      await db.realtime.setAuth(session.access_token);
    function subscribe(member, vault, listener) {
      const channel = member.db
        .channel("vault:" + vault, { config: { private: true } })
        .on("broadcast", { event: "changed" }, ({ payload }) =>
          listener(payload),
        );
      channels.push([member.db, channel]);
      return channel;
    }
    await join(
      subscribe(owner, owner.id, (p) => {
        if (p?.id === id) received?.(p);
      }),
    );
    await join(subscribe(other, other.id, (p) => messages.push(p)));
    await join(
      subscribe(other, owner.id, (p) => messages.push(p)),
      true,
    );
    await join(
      subscribe(guest, guest.id, (p) => messages.push(p)),
      true,
    );

    async function changed(operation) {
      const notification = new Promise((resolve) => {
        received = resolve;
      });
      await data(operation);
      const event = await within(notification, "owner's database broadcast");
      assert.equal(event.id, id);
      assert.ok(
        !("title" in event) && !("content" in event) && !("summary" in event),
      );
      assert.ok(
        !messages.some((p) => p?.id === id),
        "A different account received the owner's event",
      );
      return event;
    }
    const inserted = await changed(
      owner.db.from("items").insert({
        id,
        user_id: owner.id,
        item_type: "note",
        content: "private topic check",
      }),
    );
    assert.equal(inserted.status, "processing");
    assert.equal(inserted.operation, "INSERT");
    const updated = await changed(
      admin.from("items").update({ status: "ready" }).eq("id", id),
    );
    assert.equal(updated.status, "ready");
    assert.equal(updated.operation, "UPDATE");
    const deleted = await changed(owner.db.from("items").delete().eq("id", id));
    assert.equal(deleted.operation, "DELETE");
    console.log(
      "PASS owner Realtime insert/update/delete; another member and a legacy guest cannot join the owner's private feed",
    );
  } finally {
    await Promise.allSettled(
      channels.map(([db, channel]) => db.removeChannel(channel)),
    );
    await Promise.all(clients.map(({ db }) => db.realtime.disconnect()));
    await data(admin.from("items").delete().eq("id", id));
  }
}

async function access(owner, other, guest) {
  const noSession = createTestClient();
  const memberRow = crypto.randomUUID();
  const legacyRow = crypto.randomUUID();
  const attempted = crypto.randomUUID();
  const files = [];
  try {
    await data(
      admin.from("items").insert([
        {
          id: memberRow,
          user_id: owner.id,
          item_type: "note",
          is_public: true,
          title: "Historical member note",
        },
        {
          id: legacyRow,
          user_id: guest.id,
          item_type: "note",
          is_public: true,
          title: "Historical guest note",
        },
      ]),
    );
    assert.equal(
      (
        await data(
          owner.db.from("items").select("id").eq("id", memberRow).single(),
        )
      ).id,
      memberRow,
    );
    for (const db of [guest.db, noSession, other.db]) {
      await assertInvisible(
        db.from("items").select("id").in("id", [legacyRow, memberRow]),
      );
      await assertInvisible(
        db
          .from("items")
          .update({ title: "unwanted write" })
          .in("id", [legacyRow, memberRow])
          .select("id"),
      );
      await assertInvisible(
        db.from("items").delete().in("id", [legacyRow, memberRow]).select("id"),
      );
    }
    const unchanged = await data(
      admin.from("items").select("title").in("id", [legacyRow, memberRow]),
    );
    assert.deepEqual(
      new Set(unchanged.map((r) => r.title)),
      new Set(["Historical member note", "Historical guest note"]),
    );
    for (const db of [guest.db, noSession]) {
      assert.equal(
        (
          await db
            .from("items")
            .insert({ id: attempted, user_id: guest.id, item_type: "note" })
        ).error?.code,
        "42501",
      );
      for (const [name, body] of [
        ["ingest-item", { item_id: legacyRow }],
        ["search-items", { query: "Historical", semantic_weight: 0 }],
        ["read-capture", { item_id: legacyRow }],
        ["download-document", { item_id: legacyRow }],
        ["delete-memory", { item_id: legacyRow }],
      ]) {
        assert.ok(
          [401, 403].includes(await edgeStatus(db, name, body)),
          name + " must reject this caller before accessing data",
        );
      }
    }

    for (const [bucket, type] of [
      ["captures", "image/png"],
      ["documents", "text/plain"],
    ]) {
      const path = guest.id + "/" + crypto.randomUUID();
      const attemptedPath = guest.id + "/" + crypto.randomUUID();
      files.push([bucket, [path, attemptedPath]]);
      const serviceBucket = admin.storage.from(bucket);
      const legacyBucket = guest.db.storage.from(bucket);
      const bytes = Buffer.from("stored test bytes");
      await data(serviceBucket.upload(path, bytes, { contentType: type }));
      assert.ok((await legacyBucket.download(path)).error);
      assert.ok(
        (await legacyBucket.upload(attemptedPath, bytes, { contentType: type }))
          .error,
      );
      assert.ok(
        (
          await legacyBucket.update(path, Buffer.from("changed"), {
            contentType: type,
          })
        ).error,
      );
      // Storage remove may report a successful zero-row deletion under RLS.
      await legacyBucket.remove([path]);
      const remaining = await data(
        serviceBucket.list(guest.id, { search: path.split("/")[1] }),
      );
      assert.ok(remaining.some((object) => object.name === path.split("/")[1]));
      assert.deepEqual(
        Buffer.from(
          await (await data(serviceBucket.download(path))).arrayBuffer(),
        ),
        bytes,
      );
    }
    assert.equal(
      (
        await other.db.from("items").insert({
          id: attempted,
          user_id: owner.id,
          item_type: "note",
        })
      ).error?.code,
      "42501",
    );
    assert.equal(
      (
        await owner.db.from("items").insert({
          id: attempted,
          user_id: owner.id,
          item_type: "note",
          is_public: true,
        })
      ).error?.code,
      "42501",
    );
    assert.equal(
      await edgeStatus(other.db, "delete-memory", { item_id: memberRow }),
      404,
    );
    console.log(
      "PASS pre-existing anonymous session and signed-out client are denied; legacy guest cannot read, write or delete its original attachments",
    );
  } finally {
    try {
      for (const [bucket, paths] of files)
        await data(admin.storage.from(bucket).remove(paths));
    } finally {
      await data(
        admin
          .from("items")
          .delete()
          .in("id", [memberRow, legacyRow, attempted]),
      );
    }
  }
}

async function edit(owner, other) {
  const id = crypto.randomUUID();
  const revised = {
    title: "Amethyst report",
    summary: "Search after editing",
    tags: ["nightingale"],
    content: "The approved draft",
  };
  try {
    await data(
      admin.from("items").insert({
        id,
        user_id: owner.id,
        item_type: "note",
        status: "ready",
        title: "Old garnet report",
        search_context: "obsolete garnet proposal",
        embedding: [1, ...Array(383).fill(0)],
      }),
    );
    await assertInvisible(
      other.db.from("items").update(revised).eq("id", id).select("id"),
    );
    const changed = await data(
      owner.db
        .from("items")
        .update(revised)
        .eq("id", id)
        .select("status,embedding,search_context,needs_reembedding")
        .single(),
    );
    assert.deepEqual(changed, {
      status: "processing",
      embedding: null,
      search_context: null,
      needs_reembedding: true,
    });
    const indexed = await owner.db.functions.invoke("ingest-item", {
      body: { item_id: id },
    });
    assert.ifError(indexed.error);
    const ready = await data(
      owner.db
        .from("items")
        .select("status,embedding,needs_reembedding,title,summary,tags,content")
        .eq("id", id)
        .single(),
    );
    const { status, embedding, needs_reembedding, ...preserved } = ready;
    assert.deepEqual(preserved, revised);
    assert.equal(status, "ready");
    assert.equal(needs_reembedding, false);
    assert.equal(JSON.parse(embedding).length, 384);
    for (const [query, matches] of [
      ["nightingale", true],
      ["garnet", false],
    ]) {
      const result = await owner.db.functions.invoke("search-items", {
        body: { query, full_text_weight: 1, semantic_weight: 0 },
      });
      assert.ifError(result.error);
      assert.equal(
        result.data.results.some((row) => row.id === id),
        matches,
      );
    }
    console.log(
      "PASS owner edits preserve source fields, replace the embedding and update personal search",
    );
  } finally {
    await data(admin.from("items").delete().eq("id", id));
  }
}

await withTestMembers(2, async ([owner, other]) => {
  await withLegacyGuest(async (guest) => {
    await access(owner, other, guest);
    await realtime(owner, other, guest);
    await edit(owner, other);
  });
});

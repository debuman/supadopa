import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { admin, createTestMembers } from "./test-target.mjs";
function pdf(text) {
  const stream = "BT /F1 16 Tf 40 700 Td (" + text + ") Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((o, i) => {
    offsets.push(body.length);
    body += i + 1 + " 0 obj\n" + o + "\nendobj\n";
  });
  const xref = body.length;
  return Buffer.from(
    body +
      "xref\n0 6\n0000000000 65535 f \n" +
      offsets
        .slice(1)
        .map((n) => String(n).padStart(10, "0") + " 00000 n \n")
        .join("") +
      "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" +
      xref +
      "\n%%EOF",
  );
}
await using fixture = await createTestMembers(2);
const [{ db, id: uid }, { db: other }] = fixture.members;
const ids = [],
  paths = [];
async function upload(name, bytes) {
  const id = crypto.randomUUID(),
    path = uid + "/" + id;
  const mime = name.endsWith(".pdf") ? "application/pdf" : "text/plain";
  assert.ifError(
    (
      await db.storage
        .from("documents")
        .upload(path, bytes, { contentType: mime })
    ).error,
  );
  paths.push(path);
  assert.ifError(
    (
      await db.from("items").insert({
        id,
        user_id: uid,
        item_type: "document",
        document_name: name,
        title: name,
      })
    ).error,
  );
  ids.push(id);
  const result = await db.functions.invoke("ingest-item", {
    body: { item_id: id },
  });
  const { data: row, error } = await db
    .from("items")
    .select("status,content,index_note,title")
    .eq("id", id)
    .single();
  assert.ifError(error);
  return { id, path, row, result };
}
try {
  const fixtures = [
    [
      "schedule.pdf",
      pdf("The Quartzmariner shipment leaves on Monday."),
      "Quartzmariner",
    ],
    [
      "회의록.txt",
      Buffer.from("한글 회의록\nThe saffronmarker decision is approved."),
      "saffronmarker",
    ],
    [
      "notes.md",
      Buffer.from("# Notes\nThe silverledger plan."),
      "silverledger",
    ],
    [
      "budget.csv",
      Buffer.from("name,amount\nceruleanbudget,75"),
      "ceruleanbudget",
    ],
    [
      "table.tsv",
      Buffer.from("name\tamount\nquartztabulation\t5"),
      "quartztabulation",
    ],
    [
      "record.json",
      Buffer.from('{"name":"coralidentifier"}'),
      "coralidentifier",
    ],
    ["service.log", Buffer.from("INFO vermilionstatus"), "vermilionstatus"],
    [
      "utf16.txt",
      Buffer.from("\uFEFF한글 violetmarker", "utf16le"),
      "violetmarker",
    ],
  ];
  if (process.env.TEST_SCAN_PDF)
    fixtures.push([
      "scan.pdf",
      await readFile(process.env.TEST_SCAN_PDF),
      "blueprint",
    ]);
  for (const [name, bytes, keyword] of fixtures) {
    const { id, path, row, result } = await upload(name, bytes);
    if (result.error)
      throw Error(
        name +
          " indexing failed: " +
          row.index_note +
          " (" +
          result.error.context?.status +
          ")",
      );
    assert.equal(row.status, "ready");
    assert.equal(row.title, name);
    assert.ok(
      row.content.toLowerCase().includes(keyword.toLowerCase()),
      name + " extracted text",
    );
    const found = await db.functions.invoke("search-items", {
      body: {
        query: keyword,
        item_type: "document",
        only_public: false,
        semantic_weight: 0,
        full_text_weight: 1,
      },
    });
    assert.ifError(found.error);
    assert.ok(found.data.results.some((r) => r.id === id));
    const original = await db.functions.invoke("download-document", {
      body: { item_id: id },
    });
    assert.ifError(original.error);
    assert.deepEqual(Buffer.from(await original.data.arrayBuffer()), bytes);
    assert.ok((await other.storage.from("documents").download(path)).error);
    console.log(
      "PASS",
      name,
      "content, search, original bytes and private access",
    );
  }
  for (const [name, bytes] of [
    ["bad.pdf", Buffer.from("not a pdf")],
    ["binary.txt", Buffer.from([1, 0, 2])],
    ["empty.txt", Buffer.from(" \n")],
  ]) {
    const { row, result } = await upload(name, bytes);
    assert.ok(result.error);
    assert.equal(row.status, "failed");
    assert.ok(row.index_note);
    console.log("PASS", name, "rejected");
  }
  const id = ids[0],
    path = paths[0];
  for (const visible of [false, true, false]) {
    assert.ifError(
      (
        await admin
          .from("items")
          .update({ is_public: visible })
          .eq("id", id)
          .select("id")
          .single()
      ).error,
    );
    assert.ok((await other.storage.from("documents").download(path)).error);
    const hidden = await other.functions.invoke("download-document", {
      body: { item_id: id },
    });
    assert.equal(hidden.error?.context?.status, 404);
    const own = await db.functions.invoke("download-document", {
      body: { item_id: id },
    });
    assert.ifError(own.error);
    assert.deepEqual(Buffer.from(await own.data.arrayBuffer()), fixtures[0][1]);
  }
  console.log(
    "PASS only the owner can download a document across legacy visibility changes",
  );
  const deletion = await db.functions.invoke("delete-memory", {
    body: { item_id: id },
  });
  assert.ifError(deletion.error);
  const remaining = await admin.storage
    .from("documents")
    .list(uid, { search: id });
  assert.ifError(remaining.error);
  assert.ok(
    !remaining.data.some((file) => file.name === id),
    "delete-memory must remove the original file",
  );
  for (const name of ["download-document", "ingest-item"]) {
    const unavailable = await db.functions.invoke(name, {
      body: { item_id: id },
    });
    assert.equal(unavailable.error?.context?.status, 404);
  }
  console.log(
    "PASS deleting a document removes its original file and rejects further reads and ingestion",
  );
} finally {
  if (paths.length)
    assert.ifError((await db.storage.from("documents").remove(paths)).error);
  if (ids.length)
    assert.ifError((await db.from("items").delete().in("id", ids)).error);
}

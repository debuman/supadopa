import assert from "node:assert/strict";
import { PDFDocument } from "npm:pdf-lib@1.17.1";
import { selectPdfPages } from "../../supabase/functions/ingest-item/pdf-pages.ts";
import { PGlite } from "npm:@electric-sql/pglite@0.6.3";

Deno.test("OCR transmits only the eight selected pages, in order", async () => {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 60; i++) pdf.addPage([300 + i, 450]);
  const selected = [2, 3, 8, 19, 22, 45, 49, 60];
  const sliced = await selectPdfPages(await pdf.save(), selected);
  const actual = await PDFDocument.load(sliced);
  assert.deepEqual(
    actual.getPages().map((p) => p.getWidth()),
    selected.map((n) => 299 + n),
  );
  await assert.rejects(selectPdfPages(new Uint8Array(4), [1]));
});

async function testDatabase() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth; create schema storage;
      create table auth.users(id uuid primary key,is_anonymous boolean);
      create function auth.uid() returns uuid language sql as 'select null::uuid';
      create table storage.objects(bucket_id text,name text,created_at timestamptz,updated_at timestamptz);
      create table public.items(id uuid primary key,user_id uuid,item_type text,image_path text,
        status text,is_public boolean default false,document_name text,created_at timestamptz default now(),index_note text,
        content text,source_url text,title text,summary text,tags text[]);`);
  await db.exec(
    await Deno.readTextFile(
      new URL(
        "../../supabase/migrations/010_ingestion_controls.sql",
        import.meta.url,
      ),
    ),
  );
  return db;
}

Deno.test(
  "cleanup discovers aged orphans, preserves current references, young uploads, members and seeds",
  async () => {
    // Private in-memory PostgreSQL. The metadata fixtures have no backing Storage objects.
    const db = await testDatabase();
    const owner = crypto.randomUUID(),
      member = crypto.randomUUID(),
      seed = crypto.randomUUID(),
      stale = crypto.randomUUID();
    try {
      await db.exec(`insert into auth.users values ('${owner}',true),('${member}',false);
      insert into storage.objects select 'captures','${owner}/'||k,now()-age,now()-age from
        (values ('old',interval '31 minutes'),('new',interval '29 minutes'),('seed',interval '1 year')) v(k,age);
      insert into public.items(id,user_id,item_type,created_at,image_path,is_seeded) values
        ('${seed}','${owner}','image',now()-interval '1 year','${owner}/seed',true),
        ('${stale}','${owner}','note',now()-interval '31 days',null,false),
        (gen_random_uuid(),'${member}','note',now()-interval '1 year',null,false);`);
      const {
        rows: [{ batch }],
      } = await db.query<{ batch: { expired: number; objects: unknown[] } }>(
        "select public.prepare_guest_cleanup() as batch",
      );
      assert.equal(batch.expired, 1);
      assert.deepEqual(batch.objects, [
        { bucket: "captures", name: owner + "/old" },
      ]);
      assert.equal(
        (await db.query("select id from items where id=$1", [stale])).rows
          .length,
        0,
      );
      assert.equal(
        (
          await db.query("select id from items where id=$1 or user_id=$2", [
            seed,
            member,
          ])
        ).rows.length,
        2,
      );
      const second = await db.query<{ objs: unknown[] }>(
        "select public.prepare_guest_cleanup()->'objects' as objs",
      );
      assert.deepEqual(second.rows[0].objs, []);
    } finally {
      await db.close();
    }
  },
);

Deno.test(
  "public, per-IP and daily budgets roll back rejected reservations",
  async () => {
    const db = await testDatabase();
    async function reserve(
      uid: string,
      ip: string,
      shared: boolean,
      units: number,
    ) {
      const { rows } = await db.query<{ wait: number }>(
        "select vault_internal.reserve($1,$2,$3,'vision',$4) as wait",
        [uid, ip, shared, units],
      );
      return rows[0].wait;
    }
    try {
      await db.exec("begin"); // Fixed clock across all window assertions.
      const ip = "a".repeat(64),
        uid = crypto.randomUUID();
      assert.equal(await reserve(crypto.randomUUID(), ip, true, 8), 0);
      assert.equal(await reserve(crypto.randomUUID(), ip, true, 4), 0);
      assert.ok((await reserve(uid, ip, true, 1)) > 0);
      assert.equal(await reserve(uid, ip, false, 8), 0);
      assert.equal(await reserve(crypto.randomUUID(), ip, false, 4), 0);
      assert.ok((await reserve(crypto.randomUUID(), ip, false, 1)) > 0);
      const ip2 = "b".repeat(64),
        guest = crypto.randomUUID();
      await db.query(
        "insert into vault_internal.usage values ($1,'vision','day',date_trunc('day',now(),'UTC'),32)",
        ["user:" + guest],
      );
      assert.ok((await reserve(guest, ip2, false, 1)) > 0);
      assert.equal(
        (
          await db.query("select * from vault_internal.usage where scope=$1", [
            "ip:" + ip2,
          ])
        ).rows.length,
        0,
      );
      await db.exec("rollback");
    } finally {
      await db.close();
    }
  },
);

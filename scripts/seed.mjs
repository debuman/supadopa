import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const origin = new URL(process.env.VITE_SUPABASE_URL).origin;
// This utility belongs to the pre-member storage rehearsal, through migration 011.
if (process.env.ALLOW_LEGACY_SEED !== "1")
  throw new Error("Legacy fixture loader: use only on a pre-012 test project with ALLOW_LEGACY_SEED=1");
if (new URL(origin).hostname === "zixoxvfbqdwtlaixzbqu.supabase.co")
  throw new Error("The legacy fixture loader cannot target production");
const db = createClient(origin, process.env.VITE_SUPABASE_PUBLISHABLE_KEY);
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!serviceKey)
  throw new Error(
    "Set the seed project's server-only SUPABASE_SERVICE_ROLE_KEY",
  );
const admin = createClient(origin, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const directory = ".seed-session/" + new URL(origin).host;
await mkdir(directory, { recursive: true, mode: 0o700 });
const sessionFile = directory + "/session.json";
let session;
for (const path of [sessionFile, ".seed-session/session.json"]) {
  try {
    const candidate = JSON.parse(await readFile(path, "utf8"));
    const claims = JSON.parse(
      Buffer.from(candidate.access_token.split(".")[1], "base64url"),
    );
    if (claims.iss === origin + "/auth/v1") {
      session = candidate;
      break;
    }
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
}
const auth = session
  ? await db.auth.setSession(session)
  : await db.auth.signInAnonymously();
if (auth.error) throw auth.error;
await writeFile(sessionFile, JSON.stringify(auth.data.session), {
  mode: 0o600,
});
db.auth.onAuthStateChange((_event, current) => {
  if (current)
    void writeFile(sessionFile, JSON.stringify(current), { mode: 0o600 });
});
const uid = auth.data.user.id;
const records = JSON.parse(await readFile("scripts/fixtures/catalog.json", "utf8"));
for (const record of records) {
  const { data: existing, error } = await db
    .from("items")
    .select("status,user_id,is_seeded")
    .eq("id", record.id)
    .maybeSingle();
  if (error) throw error;
  if (existing && existing.user_id !== uid)
    throw new Error(
      "Seed owner differs. Restore this project's original seed session.",
    );
  if (existing && !existing.is_seeded) {
    const marked = await admin
      .from("items")
      .update({ is_seeded: true })
      .eq("id", record.id)
      .eq("user_id", uid)
      .select("id")
      .single();
    if (marked.error) throw marked.error;
  }
  if (existing?.status === "ready") continue;
  if (!existing) {
    let image_path = null;
    if (record.image_path) {
      image_path = uid + "/" + record.id + ".png";
      const uploaded = await db.storage
        .from("captures")
        .upload(image_path, await readFile("scripts/fixtures" + record.image_path), {
          contentType: "image/png",
          cacheControl: "0",
        });
      if (uploaded.error && uploaded.error.statusCode !== "409")
        throw uploaded.error;
    }
    const inserted = await admin.from("items").insert({
      ...record,
      image_path,
      is_seeded: true,
      user_id: uid,
      status: "processing",
      content: [record.title, record.summary, record.content].join("\n"),
    });
    if (inserted.error) throw inserted.error;
  }
  const indexed = await db.functions.invoke("ingest-item", {
    body: { item_id: record.id, curated: true },
  });
  if (indexed.error) throw indexed.error;
  console.log("Indexed", record.title);
}
await db.auth.stopAutoRefresh();

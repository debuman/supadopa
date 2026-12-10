import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const db = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
);
const directory = ".seed-session";
await mkdir(directory, { recursive: true, mode: 0o700 });
const sessionFile = directory + "/session.json";
let session;
try {
  session = JSON.parse(await readFile(sessionFile, "utf8"));
} catch (err) {
  if (err.code !== "ENOENT") throw err;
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
const records = JSON.parse(await readFile("src/data/catalog.json", "utf8"));
for (const record of records) {
  const { data: existing, error } = await db
    .from("items")
    .select("status")
    .eq("id", record.id)
    .maybeSingle();
  if (error) throw error;
  if (existing?.status === "ready") continue;
  if (!existing) {
    let image_path = null;
    if (record.image_path) {
      image_path = uid + "/" + record.id + ".png";
      const uploaded = await db.storage
        .from("captures")
        .upload(image_path, await readFile("public" + record.image_path), {
          contentType: "image/png",
        });
      if (uploaded.error && uploaded.error.statusCode !== "409")
        throw uploaded.error;
    }
    const inserted = await db
      .from("items")
      .insert({
        ...record,
        image_path,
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

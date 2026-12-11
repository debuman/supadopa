// Integration tests create users, rows and Storage objects only in the test project.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

if (!process.env.VITE_SUPABASE_URL)
  throw new Error("Set the test project URL in .env.test.local");
export const target = new URL(process.env.VITE_SUPABASE_URL);
if (target.hostname === "zixoxvfbqdwtlaixzbqu.supabase.co")
  throw new Error(
    "Select a test project in .env.test.local before running integration tests.",
  );
if (!["localhost", "127.0.0.1", "[::1]"].includes(target.hostname))
  assert.equal(
    target.hostname,
    process.env.SUPABASE_PROJECT_REF + ".supabase.co",
    "Test project ref and URL must agree",
  );

export function createTestClient(
  key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
) {
  return createClient(target.origin, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

if (!process.env.SUPABASE_SERVICE_ROLE_KEY)
  throw new Error("Set the test project's service role key in .env.test.local");
export const admin = createTestClient(process.env.SUPABASE_SERVICE_ROLE_KEY);

// Register deletion as soon as each user is created, including during partial setup.
export async function createTestMembers(count) {
  await using cleanup = new AsyncDisposableStack();
  const members = [];
  for (let i = 0; i < count; i++) {
    const email = "supadopa-test-" + crypto.randomUUID() + "@example.com";
    const password = crypto.randomUUID() + "aA1!";
    const result = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    assert.ifError(result.error);
    const id = result.data.user.id;
    cleanup.defer(async () => {
      assert.ifError((await admin.auth.admin.deleteUser(id)).error);
    });
    const db = createTestClient();
    const auth = await db.auth.signInWithPassword({ email, password });
    assert.ifError(auth.error);
    assert.equal(auth.data.user.is_anonymous, false);
    members.push({ db, id, email, password, session: auth.data.session });
  }
  const lifetime = cleanup.move();
  return { members, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

export async function withTestMembers(count, check) {
  await using fixture = await createTestMembers(count);
  return await check(fixture.members);
}

// A pre-cutover session lets staging exercise an authentic legacy JWT after anonymous
// signups close. Keep the file private and separate from the seed owner's session.
export async function withLegacyGuest(check) {
  const file =
    process.env.TEST_LEGACY_SESSION_FILE ??
    ".seed-session/" + target.hostname + "/legacy-test-session.json";
  const saved = await readFile(file, "utf8").catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const db = createTestClient();
  const result = saved
    ? await db.auth.setSession(JSON.parse(saved))
    : await db.auth.signInAnonymously();
  assert.ifError(result.error);
  const { user, session } = result.data;
  try {
    assert.equal(user.is_anonymous, true);
    if (saved) await writeFile(file, JSON.stringify(session), { mode: 0o600 });
    return await check({ db, id: user.id, session });
  } finally {
    if (!saved)
      assert.ifError((await admin.auth.admin.deleteUser(user.id)).error);
  }
}

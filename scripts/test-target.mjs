// Integration tests write disposable users, rows and files.
if (!process.env.VITE_SUPABASE_URL)
  throw new Error("Set the test project URL in .env.test.local");
export const target = new URL(process.env.VITE_SUPABASE_URL);
if (target.hostname === "zixoxvfbqdwtlaixzbqu.supabase.co")
  throw new Error(
    "Select a test project in .env.test.local before running integration tests.",
  );

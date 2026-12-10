import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const supabase = url && key ? createClient(url, key) : null;

async function establishSession() {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (data.session) return data.session;
  const guest = await supabase.auth.signInAnonymously();
  if (guest.error) throw guest.error;
  return guest.data.session;
}
let pending: ReturnType<typeof establishSession> | undefined;
export function ensureSession() {
  pending ??= establishSession().finally(() => {
    pending = undefined;
  });
  return pending;
}

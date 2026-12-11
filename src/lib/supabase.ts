import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
// Complete any implicit links issued before the switch. New links use PKCE.
const legacy = new URLSearchParams(location.hash.slice(1)).has("access_token");
export const supabase =
  url && key
    ? createClient(url, key, {
        auth: { flowType: "pkce", detectSessionInUrl: !legacy },
      })
    : null;

export async function ensureSession() {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session && !data.session.user.is_anonymous ? data.session : null;
}

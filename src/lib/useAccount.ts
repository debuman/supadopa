import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { cleanEntryUrl } from "./routing";

export function useAccount() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [error, setError] = useState("");
  const [recovery, setRecovery] = useState(false);
  useEffect(() => {
    const db = supabase;
    if (!db) {
      cleanEntryUrl();
      return;
    }
    let active = true;
    let guestLogout = false;
    const recoveryKey = "supadopa-password-recovery";
    const { data } = db.auth.onAuthStateChange((event, next) => {
      if (!active) return;
      if (next?.user.is_anonymous) {
        setSession(null);
        if (!guestLogout) {
          guestLogout = true;
          // Auth callbacks run under the SDK lock.
          setTimeout(() => {
            if (active) void db.auth.signOut({ scope: "local" });
          }, 0);
        }
        return;
      }
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") setError("");
      if (event === "PASSWORD_RECOVERY" && next)
        sessionStorage.setItem(recoveryKey, next.user.id);
      if (!next || event === "USER_UPDATED")
        sessionStorage.removeItem(recoveryKey);
      setRecovery(
        Boolean(next && sessionStorage.getItem(recoveryKey) === next.user.id),
      );
      setSession(next);
    });
    const url = new URL(location.href);
    const hasError =
      url.searchParams.has("error") ||
      new URLSearchParams(url.hash.slice(1)).has("error");
    void (async () => {
      try {
        const init = await db.auth.initialize();
        if (!active) return;
        const type = url.searchParams.get("type");
        const token_hash = url.searchParams.get("token_hash");
        let emailError = false;
        if (token_hash) {
          if (type === "signup" || type === "email" || type === "recovery") {
            const verified = await db.auth.verifyOtp({ type, token_hash });
            emailError = Boolean(verified.error);
          } else emailError = true;
        }
        if (active && (hasError || init.error || emailError))
          setError("This sign-in link could not be used. Please try again.");
        const { data } = await db.auth.getSession();
        if (active && data.session && !data.session.user.is_anonymous)
          setSession(data.session);
      } catch {
        if (active)
          setError("We couldn’t open your session. Please sign in again.");
      } finally {
        if (active) {
          cleanEntryUrl();
          setLoading(false);
        }
      }
    })();
    window.addEventListener("popstate", cleanEntryUrl);
    return () => {
      active = false;
      data.subscription.unsubscribe();
      window.removeEventListener("popstate", cleanEntryUrl);
    };
  }, []);
  return { session, loading, error, setError, recovery };
}

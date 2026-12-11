import { useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { supabase } from "./lib/supabase";
import { siteOrigin } from "./lib/site";
import { Modal } from "./Modal";

type Mode = "signin" | "signup" | "forgot" | "recover";
export const minPassword =
  Number(import.meta.env.VITE_AUTH_MIN_PASSWORD_LENGTH) || 8;
const headings: Record<Mode, string> = {
  signin: "Sign in",
  signup: "Create account",
  forgot: "Reset your password",
  recover: "Set a new password",
};
function message(cause: unknown) {
  const error = (cause && typeof cause === "object" ? cause : {}) as {
    code?: string;
    status?: number;
  };
  if (error.status === 429)
    return "Too many attempts. Please wait a few minutes and try again.";
  if (error.code === "email_not_confirmed")
    return "Check your inbox to confirm your email before signing in.";
  if (error.code === "invalid_credentials")
    return "That email and password didn’t match. Try again or reset your password.";
  if (error.code === "weak_password" || error.code === "same_password")
    return "Choose a longer, different password and try again.";
  return "We couldn’t complete that request. Please try again.";
}
export function AuthForm({
  initial,
  close,
}: {
  initial: Mode;
  close: () => void;
}) {
  const [mode, setMode] = useState(initial);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const redirect = new URL("/", siteOrigin).href;
  function change(next: Mode) {
    setMode(next);
    setPassword("");
    setVisible(false);
    setFeedback("");
    setSent(false);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || busy) return;
    setBusy(true);
    setFeedback("");
    try {
      if (mode === "forgot") {
        const { error } = await supabase.auth.resetPasswordForEmail(
          email.trim(),
          { redirectTo: redirect },
        );
        if (error) throw error;
        setSent(true);
      } else if (mode === "recover") {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
        close();
      } else if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: redirect },
        });
        if (error && error.code !== "user_already_exists") throw error;
        if (!data.session || data.user?.identities?.length === 0) {
          setPassword("");
          setSent(true);
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
      }
    } catch (error) {
      setFeedback(message(error ?? {}));
    } finally {
      setBusy(false);
    }
  }
  async function oauth(provider: "github" | "google") {
    if (!supabase || busy) return;
    setBusy(true);
    setFeedback("");
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo: redirect },
      });
      if (error) throw error;
    } catch (error) {
      setFeedback(message(error ?? {}));
      setBusy(false);
    }
  }
  return (
    <Modal label={headings[mode]} close={close}>
      <h2>{headings[mode]}</h2>
      {sent ? (
        <div role="status">
          <p>
            {mode === "forgot"
              ? "If an account uses this address, a password reset link will arrive in your inbox."
              : "Check your email to confirm your account. If you’ve signed up before, you can sign in or reset your password."}
          </p>
          <button className="header-btn" onClick={() => change("signin")}>
            Back to sign in
          </button>
        </div>
      ) : (
        <>
          {(mode === "signin" || mode === "signup") && (
            <div className="providers">
              <button
                className="header-btn"
                disabled={busy}
                onClick={() => oauth("google")}
              >
                Continue with Google
              </button>
              <button
                className="header-btn"
                disabled={busy}
                onClick={() => oauth("github")}
              >
                Continue with GitHub
              </button>
            </div>
          )}
          <form className="account-form" onSubmit={submit}>
            {mode !== "recover" && (
              <label>
                Email
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
            )}
            {mode !== "forgot" && (
              <label>
                {mode === "recover" ? "New password" : "Password"}
                <span className="password-field">
                  <input
                    aria-label={
                      mode === "recover" ? "New password" : "Password"
                    }
                    type={visible ? "text" : "password"}
                    autoComplete={
                      mode === "signin" ? "current-password" : "new-password"
                    }
                    required
                    minLength={mode === "signin" ? undefined : minPassword}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    aria-label={visible ? "Hide password" : "Show password"}
                    onClick={() => setVisible((v) => !v)}
                  >
                    {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </span>
                {mode !== "signin" && (
                  <small>Use at least {minPassword} characters.</small>
                )}
              </label>
            )}
            {feedback && <p role="alert">{feedback}</p>}
            <button className="primary" disabled={busy || !supabase}>
              {busy
                ? "Please wait…"
                : mode === "forgot"
                  ? "Send reset link"
                  : mode === "recover"
                    ? "Save new password"
                    : headings[mode]}
            </button>
            {!supabase && (
              <p role="alert">Sign-in is temporarily unavailable.</p>
            )}
          </form>
          <div className="form-links">
            {mode === "signin" ? (
              <>
                <button disabled={busy} onClick={() => change("forgot")}>
                  Forgot password?
                </button>
                <button disabled={busy} onClick={() => change("signup")}>
                  Create account
                </button>
              </>
            ) : (
              mode !== "recover" && (
                <button disabled={busy} onClick={() => change("signin")}>
                  Back to sign in
                </button>
              )
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

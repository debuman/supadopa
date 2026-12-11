import { useState } from "react";
import { useAccount } from "./lib/useAccount";
import { Landing, Brand } from "./Landing";
import { AuthForm } from "./AuthForm";
import Vault from "./Vault";
import { supabase } from "./lib/supabase";

export default function App() {
  const account = useAccount();
  if (account.loading)
    return (
      <main className="wrap top" aria-busy="true">
        <Brand />
      </main>
    );
  if (account.session && account.recovery)
    return (
      <AuthForm
        initial="recover"
        close={() => {
          // Cancelling recovery ends this local session. A successful update clears
          // recovery in the USER_UPDATED auth event before the dialog unmounts.
          if (sessionStorage.getItem("supadopa-password-recovery"))
            void supabase?.auth.signOut({ scope: "local" });
        }}
      />
    );
  if (account.session)
    return (
      <>
        {account.error && (
          <p className="notice wrap" role="alert">
            {account.error}
            <button onClick={() => account.setError("")}>Dismiss</button>
          </p>
        )}
        <Vault key={account.session.user.id} user={account.session.user} />
      </>
    );
  return <Visitor error={account.error} />;
}
function Visitor({ error }: { error: string }) {
  const [auth, setAuth] = useState(false);
  return (
    <>
      <Landing error={error} start={() => setAuth(true)} />
      {auth && <AuthForm initial="signin" close={() => setAuth(false)} />}
    </>
  );
}

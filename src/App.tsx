import { useAccount } from "./lib/useAccount";
import { Landing, Brand } from "./Landing";
import Vault from "./Vault";
import { supabase } from "./lib/supabase";
import { siteOrigin } from "./lib/site";

export default function App() {
  const account = useAccount();
  if (account.loading) return <main className="wrap top" aria-busy="true"><Brand/></main>;
  if (account.session) return <Vault key={account.session.user.id}/>;
  return <Landing error={account.error} start={async () => {
    if (!supabase) { account.setError("Sign-in is temporarily unavailable."); return; }
    const { error } = await supabase.auth.signInWithOAuth({provider:"github", options:{redirectTo:siteOrigin + "/"}});
    if (error) account.setError("Sign-in could not be started. Please try again.");
  }}/>;
}

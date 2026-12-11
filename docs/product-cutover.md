# Member service rollout

Use the same reviewed commit and numbered migrations in both projects. Staging is `ubtrcwourxshmfjplhko`. Production is `zixoxvfbqdwtlaixzbqu`. These instructions upgrade the private-storage release (migrations 001–011). Review the prior storage cutover for an older installation. The two private buckets and the existing cleanup worker remain prerequisites.

## 1. Configure Auth and Vercel

- In **Authentication → URL Configuration**, set production Site URL to `https://supadopa-app.vercel.app/` and allow that exact root as a redirect. Set the staging URL independently and allow `http://127.0.0.1:5188/` for its browser tests. Keep provider secrets in Supabase. Use production's canonical origin for `VITE_SITE_URL` in Vercel Production and a staging origin in Preview.
- In Google Cloud, configure the OAuth consent screen and a Web application client. Add the app origin as an authorized JavaScript origin and `https://zixoxvfbqdwtlaixzbqu.supabase.co/auth/v1/callback` as a redirect URI. Under **Authentication → Sign In / Providers → Google**, enable Google and enter the client ID and secret. Configure publishing status/test users for the intended audience. Use the test project's callback and its own authorized credentials on staging. [Supabase Google sign-in guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
- Keep the current **GitHub** provider and callback for existing accounts. Verify a returning GitHub member sees the same vault. For local rehearsals use staging OAuth credentials and the staging project's Auth callback.
- Under **Sign In / Providers → Email**, enable email/password signup, turn on **Confirm email** for production, and choose the password length and strength policy. Set `VITE_AUTH_MIN_PASSWORD_LENGTH` in the matching Vercel environment to the same integer (default 8). The backend enforces additional strength requirements. Immediate-confirmation projects enter the vault directly. [Password-based Auth](https://supabase.com/docs/guides/auth/passwords)
- Configure **Authentication → Emails → SMTP** with your sender address, provider host, port and credentials. Verify the sender domain in the mail provider, its SPF/DKIM records, delivery limits, and actual delivery to an external mailbox. Disable link tracking that rewrites authentication links. Configure separate staging and production senders as needed. [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
- On each project, test confirmation and recovery emails. Default PKCE links should be opened in the initiating browser. For links that also work in a different browser, set the confirmation template's href to `{{ .SiteURL }}?token_hash={{ .TokenHash }}&type=email` and recovery to `{{ .SiteURL }}?token_hash={{ .TokenHash }}&type=recovery`. The app exchanges the single-use token before cleaning the URL.
- Verify Vercel Production's `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` and callback origin. Put the test project's public settings in Vercel Preview when using a hosted preview. Keep the service role, provider secrets, management token and SMTP credentials out of all `VITE_*` variables.

## 2. Apply and verify on staging

Use Supabase CLI v3 with a CLI login or a locally exported management token. Keep `.env.test.local` owner-readable (chmod 600) and Git-ignored. It needs `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PROJECT_REF` and the **test project's** `SUPABASE_SERVICE_ROLE_KEY`. The hardening suite also needs the staging `GUEST_CLEANUP_TOKEN` and a management token in the shell. Confirm `cleanup-guests`, ingestion secrets, and the existing cleanup schedule are configured. A new installation can install its schedule using [the maintenance SQL](../supabase/maintenance/schedule_guest_cleanup.sql) after provisioning its Vault URL and token.

```sh
npm ci
npm run lint
npm run build
npm run test:unit
npm run test:edge
export REF=ubtrcwourxshmfjplhko
supabase db push --remote="$REF" --dry-run
supabase db push --remote="$REF"
supabase functions deploy ingest-item search-items read-capture download-document delete-memory --remote="$REF" --use-api
npm run test:search
npm run test:documents
npm run test:members
npm run test:hardening
npx playwright install chromium
npm run dev -- --mode test --host 127.0.0.1 --port 5188 --strictPort --bypass-lock
# In a second terminal
npm run test:board
```

Set `TEST_SIGNUP_MAILBOX` to an owned staging mailbox that accepts plus aliases to exercise the signup and reset send requests. Read the delivered messages in that mailbox to verify delivery. The automated callback checks also use real single-use credentials minted by the staging Admin API. OAuth provider consent is a separate manual check.

Set `TEST_SCAN_PDF` to an image-only fixture PDF containing “blueprint” to exercise real provider OCR. Search and document suites need email/password enabled and create confirmed temporary members using the Admin API. Owner and second-user reads use normal member JWTs. Only the staging service role can change legacy public flags; both flag states must deny other members. Protect production from these data-writing suites.

The member-denial and browser regressions use a legacy disposable guest session. On an isolated staging project, the tests can create a guest when anonymous signups are enabled. To rehearse with anonymous signups disabled, retain a staging guest session JSON in an owner-readable file **before** disabling them and set `TEST_LEGACY_SESSION_FILE` to it. Use a dedicated guest for this purpose. Access to rows, files, Realtime, and member Edge endpoints is rejected even if the credential still exists.

For an upgrade, probe the **exact** formerly public screenshot URLs, including previously cached URLs, from the same client/region. Fresh file IDs and cache-busting query strings exercise different cache entries. Record all responses; verify the original public paths deny access while the owner reader still works. If an original URL still returns HTTP 200, capture the time, CDN location and cache status. Request a Storage CDN purge; if the project denies it, request invalidation through Supabase support. Retest the same URL. A private bucket setting or a successful authenticated reader check alone cannot attest to revocation of an old cached response.

## 3. Production cutover

1. Record the count of existing public rows owned by members and the seed count. Verify that the private Storage cutover is complete and that a current database backup is available. An upgrade from 011 should preview only 012, 013 and 014. Migration 012 retains IDs, files, timestamps and embeddings.
2. Schedule the short transition between backend and frontend releases. Existing demo clients will lose their public feed when the new policies take effect. Run from the tested commit in this repository, with the production Vercel project linked.
3. Apply the same migration files and deploy the five member-facing functions. Publish the tested frontend. The Vercel Git integration also deploys `main`; coordinate merging with the backend rollout.

```sh
export REF=zixoxvfbqdwtlaixzbqu
supabase db query --remote="$REF" --read-only "select count(*) from public.items i join auth.users u on u.id=i.user_id where i.is_public and u.is_anonymous is not true"
supabase db query --remote="$REF" --read-only "select count(*) from public.items where is_seeded"
supabase db push --remote="$REF" --dry-run
supabase db push --remote="$REF"
supabase functions deploy ingest-item search-items read-capture download-document delete-memory --remote="$REF" --use-api
vercel deploy --prod
supabase db query --remote="$REF" --read-only "select count(*) from public.items i join auth.users u on u.id=i.user_id where i.is_public and u.is_anonymous is not true"
```

4. Confirm the last count is zero. In a clean browser verify the landing page, sample search and both footer links. Open an old `?board=live` link and one ending in `?board=mine#`. Confirm both resolve to the product root. Test one existing GitHub member and one new Google member. With a real mailbox, complete signup, confirmation, sign-out, reset and sign-in with the new password. Check that no credentials remain in the address bar. An old guest browser should return silently to the landing page.
5. In a member's vault, save a disposable note and attachment, verify private search and original download, edit the note, and search for the changed text. Confirm a second account cannot open the original. Confirm deletion removes the item and its last attached file. Verify the cleanup schedule still receives HTTP 200. The existing cron can retry failed Storage removal.
6. **Final production lock-down** — go to **Supabase Dashboard → Authentication → Sign In / Providers** and turn **Allow anonymous sign-ins OFF**. Verify the setting has persisted and that a fresh visitor receives no auth session. Confirm known pre-existing guest JWTs cannot use member APIs. Keep data-writing tests on the separate staging project. The repository's local Auth default also disables anonymous sign-ins.

If the frontend release fails, keep owner-only RLS and private buckets active and redeploy the last working member build or serve the landing page while repairing the release. Reopening the old public board would expose data.

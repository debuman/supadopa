# Historical hardening deployment and cutover

This document describes versions 001–011 and the retired public-board client. For the current member service, follow the [product cutover](product-cutover.md).

Use a dedicated Supabase test project for the rehearsal. Production starts at step 2 **after review**. The Vercel project auto-deploys `main`, so keep the hardening branch off `main` until the new API is available. Use Supabase CLI v3 from the repository root.

## 1. Test locally

```sh
npm ci
npm run lint
npm run build
npm run test:unit
npm run test:edge
deno check --node-modules-dir=none --lock=deno.lock supabase/functions/{ingest-item,read-capture,cleanup-guests,backfill-search-context}/index.ts
```

The Edge tests use Deno 2 and an in-memory PostgreSQL instance. They exercise page slicing and cleanup with an aged object, a recent upload, a member account and a protected seed.

## 2. Select the target and install the ingestion migration

Set `REF` to the intended project ref. Enable anonymous sign-ins. Set up two owner-readable, Git-ignored files, using fresh secrets for each project.

- `TARGET_ENV` holds `SUPABASE_PROJECT_REF`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` and the target's server-only `SUPABASE_SERVICE_ROLE_KEY`. Use `.env.test.local` for the rehearsal and include `GUEST_CLEANUP_TOKEN` for its maintenance test.
- `EDGE_ENV` holds `INGEST_IP_SALT`, `GUEST_CLEANUP_TOKEN`, and the AI provider secret/model. Generate each new secret separately with `openssl rand -hex 32`. For hosted ingress that overwrites the Cloudflare client IP header, set `INGEST_IP_HEADER=cf-connecting-ip`. An unconfigured header shares one IP budget.
- The CLI needs a login or `SUPABASE_ACCESS_TOKEN`. The staging hardening test also uses this token to set up a disposable quota counter and a cleanup retry record. Keep all administration credentials out of Vite variables.

Use the **same shell** for the two migration steps. The temporary CLI directory physically excludes migration 011 from the first push.

```sh
export REF=ubtrcwourxshmfjplhko     # rehearsal project
export TARGET_ENV=.env.test.local
export EDGE_ENV=.env.edge.test.local
STAGE_DIR=$(mktemp -d)
mkdir -p "$STAGE_DIR/supabase/migrations"
cp supabase/config.toml "$STAGE_DIR/supabase/"
cp supabase/migrations/00*.sql supabase/migrations/010_ingestion_controls.sql "$STAGE_DIR/supabase/migrations/"
supabase link --workdir "$STAGE_DIR" --project-ref "$REF"
supabase db push --workdir "$STAGE_DIR" --remote="$REF" --dry-run
supabase db push --workdir "$STAGE_DIR" --remote="$REF"
supabase secrets set --remote="$REF" --env-file "$EDGE_ENV"
```

## 3. Deploy the readers and producers while original URLs still work

```sh
supabase functions deploy read-capture download-document ingest-item search-items cleanup-guests --remote="$REF" --use-api
node --env-file="$TARGET_ENV" scripts/seed.mjs
node --env-file="$TARGET_ENV" scripts/capture-cutover.mjs --warm
```

Restore the original seed session when upgrading an existing project. The script verifies ownership before marking an existing catalog row. All catalog rows must be protected before enabling guest cleanup.

For the **test project**, exercise the old and new paths and run the browser with staging settings. Export its management token before running the post-cutover hardening suite.

```sh
npm run test:hardening -- --before-cutover
npm run test:search
npm run test:documents
npx playwright install chromium
npm run dev -- --mode test --host 127.0.0.1 --port 5187 --strictPort
# In a second terminal
npm run test:board
```

Set `TEST_SCAN_PDF` to an image-only PDF containing “blueprint” to include real provider OCR. Before production cutover, keep the new browser bundle serving while old clients refresh. In the linked Vercel project, verify the two production `VITE_SUPABASE_*` values target **production**, then deploy the reviewed commit and smoke-test a card and its detail image in Live Board and My Vault.

```sh
vercel deploy --prod
```

## 4. Apply the private bucket migration last

After the new frontend and authenticated readers pass the smoke test, switch the bucket to private through the Storage API. This preserves its file-size and MIME restrictions. Then apply migration 011 to align direct read policies and record the change in migration history. The SQL-only rehearsal continued to serve a warmed URL from the CDN. The production cutover used the Storage API first and denied all five original screenshot URLs at verification.

```sh
cp supabase/migrations/011_private_captures.sql "$STAGE_DIR/supabase/migrations/"
supabase db push --workdir "$STAGE_DIR" --remote="$REF" --dry-run
node --env-file="$TARGET_ENV" scripts/capture-cutover.mjs --make-private
supabase db push --workdir "$STAGE_DIR" --remote="$REF"
if ! node --env-file="$TARGET_ENV" scripts/capture-cutover.mjs --verify; then
  node --env-file="$TARGET_ENV" scripts/capture-cutover.mjs --purge
  node --env-file="$TARGET_ENV" scripts/capture-cutover.mjs --verify
fi
```

The dry run should list **only 011**. A CDN can still serve previously cached public responses after Storage starts denying fresh public URLs. The probe uses the original seeded URLs warmed in step 3. If the project does not support bucket purge (HTTP 403), leave the bucket private, allow the previous cache lifetime to elapse, and repeat `--verify`. Require an access-denied response on the exact old URL. Also check a known previously served private capture wherever its old URL was used. A new query string or a fresh object misses the old cache entry. Copies already saved by a browser or user cannot be withdrawn. [Supabase CDN behavior](https://supabase.com/docs/guides/storage/cdn/smart-cdn)

After the rehearsal cutover, run the following only against the disposable test project. If a reader fails, redeploy the last working **authenticated reader** and repeat the checks with the bucket private.

```sh
npm run test:board
npm run test:search
npm run test:documents
npm run test:hardening
# Optional real-time Storage grace-period check (30 minutes)
node --env-file=.env.test.local scripts/tests/guest-grace.mjs
```

## 5. Schedule guest retention and retire maintenance access

In the target's Supabase Vault, create `guest_cleanup_url` with `https://<ref>.supabase.co/functions/v1/cleanup-guests`, and `guest_cleanup_token` with the same value as the Edge secret `GUEST_CLEANUP_TOKEN`. Install the explicit 15-minute schedule after verifying the seed count. Review Cron history and HTTP results after its first run. Each call has a 50-item and 50-object batch limit.

```sh
supabase db query --remote="$REF" --read-only "select count(*) from public.items where is_seeded"
supabase db query --remote="$REF" --file supabase/maintenance/schedule_guest_cleanup.sql
```

If a context backfill is pending, deploy it only for that maintenance window. Put the temporary token in a private env file for the CLI and export it locally for the request. Repeat the POST until `failed` is zero and `empty` is true. Then delete the deployed function before removing its secret.

```sh
supabase secrets set --remote="$REF" --env-file .env.backfill.local
supabase functions deploy backfill-search-context --remote="$REF" --use-api
curl --fail-with-body -X POST "https://$REF.supabase.co/functions/v1/backfill-search-context" \
  -H "x-maintenance-token: $CONTEXT_BACKFILL_TOKEN" -H 'Content-Type: application/json' -d '{}'
supabase functions delete backfill-search-context --remote="$REF"
supabase secrets unset CONTEXT_BACKFILL_TOKEN --remote="$REF"
```

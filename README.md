# supadopa

Save links, notes, screenshots and documents in supadopa, then find them with a keyword or a question. [Open the supadopa live board](https://supadopa-app.vercel.app/?board=live).

## Demo

1. Open the Live Demo Board. A guest session starts in the background.
2. Click **Postgres routing**, then move the slider between keyword and semantic search. Each result shows its ranks. Open the routing diagram to explore connected memories.
3. Paste a screenshot in Quick capture and press Ctrl+Enter (⌘+Enter on macOS). Open the board in a second browser to see the indexing update.
4. Choose **Share QR** for the audience or **My Vault** for owner-scoped memories. Screenshots and document originals use private Storage after cutover. Their readers authorize each request against the current item visibility.

## Run locally

Use Node 24.12+ and npm. Copy `.env.example` to `.env.local` and set the Supabase URL and publishable key. Run `npm ci` and `npm run dev`. With these settings absent, the app displays a labeled, read-only sample board with local text filtering.

## Backend

The SQL migration creates the items table, its row and storage policies, HNSW and GIN indexes, the Realtime publication entry, and both search RPCs. Each Edge Function authenticates the caller and uses the same JWT for database access.

Using Supabase CLI v3 with an authenticated account:

```sh
supabase link --project-ref <project-ref>
supabase db push --remote
supabase functions deploy ingest-item search-items --remote --use-api
npm run seed
```

Enable anonymous sign-ins on the hosted project. Configure the GitHub provider with its client ID and secret, the deployed site URL and a production redirect allowlist. Use the project's `/auth/v1/callback` URL for the GitHub OAuth application.

Configure `GEMINI_API_KEY` or `OPENAI_API_KEY` as an Edge Function secret. The deployed project uses `GEMINI_MODEL=gemini-3.5-flash-lite`. The database stores `vector(384)`. Both Supabase `gte-small` and OpenAI `text-embedding-3-small` must return 384 dimensions. Stored items and incoming queries must use the same provider and model before semantic search is served. To switch embedding models, set `EMBEDDING_PROVIDER=openai`, supply an OpenAI key, and re-embed the corpus before serving queries with the new model.

Set the target project’s server-only `SUPABASE_SERVICE_ROLE_KEY` in the seed process. The seed command protects the catalog rows from guest cleanup, uploads two original diagrams and indexes twelve curated memories using the same embedding helper as visitor captures. It saves a guest session under the project hostname in the ignored `.seed-session/` directory so interrupted runs can resume.

## Deploy

The Vercel project is `supadopa`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in its production environment. Run `npm run lint`, `npm run build` and `vercel deploy --prod`.

## Searching the vault

Keyword and Hybrid modes search titles, tags, source addresses, and indexed text. Try a partial title such as `php2 vul`, a misspelled word such as `vulnerabilty`, an exact tag such as `#architecture`, or a source hostname. Word-prefix and spelling recovery use titles, tags and URLs. Searchable screenshot text participates in full-text retrieval.

Use double quotes for ordered phrases, `-word` for exclusions, and `OR` for alternatives. These constraints also apply to semantic candidates. Use the Links, Notes and Images tabs to filter before ranking. The keyword endpoint of the slider skips query embedding.

Run `npm run test:search` with a disposable project URL and publishable key in `.env.test.local`. It exercises the deployed search and ingestion functions with two fresh anonymous sessions, creates private fixtures, and removes the fixture rows on exit. The checks cover retrieval, false positives, rank evidence, top-24 filtering, and cross-vault isolation.

Characters, works and landmarks with clear identifying evidence receive searchable context alongside their original captions. For recognized screen works this can include canonical title, medium, production country and genres. In supadopa, you can describe what you remember in your own words, such as “Help me find an American TV show I watched.” The UI shows the interpreted search subject and context behind matching cards. Quotes, explicit tags, OR and exclusions keep their usual search syntax. The stored television tag also matches `tv` without an AI call.

For a context index upgrade, deploy the migrations and Edge Functions. The maintenance-only `backfill-search-context` function takes a POST with `x-maintenance-token` matching the server-side `CONTEXT_BACKFILL_TOKEN`. After the final batch returns `empty: true`, delete the deployed function with `supabase functions delete backfill-search-context`, then remove `CONTEXT_BACKFILL_TOKEN` from the project secrets. It works in bounded batches and returns counts only.

## Document capture

Choose **Attach file** or drop a PDF, TXT, Markdown, CSV, TSV, JSON, or LOG file into Quick capture. Each file may be up to 5 MiB. Text files support UTF-8 and BOM-marked UTF-16. supadopa indexes embedded PDF text and uses the configured vision provider for pages without a text layer. Unlock encrypted PDFs first.

The **Documents** tab filters search results. A document keeps its original filename as its title. Open a card to read the extracted text or download the original bytes. Original documents use a private Storage bucket. Other visitors can read an original only while its matching memory is public.

The search index covers up to 60,000 document characters, the first 60 PDF pages, and up to eight pages requiring OCR. The detail view reports partial indexing. Run `npm run test:documents` to exercise extraction, keyword search, downloads, error handling and Storage permissions on temporary files. Set `TEST_SCAN_PDF` to an image-only PDF containing the word “blueprint” to include an OCR check.

## Ingestion and guest retention

Each indexing attempt acquires a ten-minute item lease before paid work. PostgreSQL reserves UTC minute/day budgets for the user (24/100 attempts), ingress IP (60/300) and all public-board visitors combined (20/160). Vision has separate minute/day budgets of 8/32, 24/96 and 12/48 units respectively. A screenshot costs one vision unit. PDF OCR costs one unit per selected page and sends at most eight copied pages. A rejected reservation returns HTTP 429 and a Retry-After value in seconds.

Set a random server-only `INGEST_IP_SALT`. Configure `INGEST_IP_HEADER=cf-connecting-ip` only behind a gateway that overwrites that header, or `x-forwarded-for` when the last trusted hop appends the validated client address. Unconfigured or unavailable addresses share a single conservative bucket. The ledger stores salted IP digests.

The scheduled `cleanup-guests` function expires up to 50 non-seeded items older than 30 days belonging to currently anonymous users per call. It removes up to 50 unreferenced attachments via the Storage API after a 30-minute upload grace period. It retries unfinished Storage batches on lease expiry. Set a separate `GUEST_CLEANUP_TOKEN` and enable scheduling after marking the catalog seeds.

Follow the [deployment and private-storage cutover runbook](docs/hardening-cutover.md) to rehearse on a test project, deploy the authenticated reader first, verify CDN revocation, and schedule guest cleanup.

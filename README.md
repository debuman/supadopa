# supadopa

Save links, notes, screenshots and documents in one private vault. Find them again with a keyword or a description of what you remember. [Open supadopa](https://supadopa-app.vercel.app/)

## Use the app

Visitors at `/` can search three local example memories. The preview makes no database, Realtime or AI requests. Members return to their own vault at the same URL. Sign in with Google, email and password, or GitHub.

Paste a link or note, paste a screenshot with Ctrl+V (⌘V on macOS), or attach a file. Ctrl+Enter saves a draft. Supported files are PNG, JPEG, WebP, PDF, TXT, Markdown, CSV, TSV, JSON and LOG, up to 5 MiB each. Open a memory to read the original, edit its title, summary, tags or note text, explore related memories, or confirm deletion.

Smart search combines meaning and words. Keyword mode uses the lexical engine, including prefixes, spelling recovery and tags. Use quoted phrases, `OR`, `-word`, or an exact tag such as `#travel`. Type filters apply before ranking. Document search covers up to 60,000 characters and the first 60 PDF pages, with OCR for up to eight selected pages. PDF downloads preserve the original bytes.

## Development

Use Node 24.12+, npm and Deno 2. Copy `.env.example` to `.env.local` and set the project URL and publishable key. Set `VITE_AUTH_MIN_PASSWORD_LENGTH` to the Auth project's minimum (the repository default is 8). `VITE_SITE_URL` optionally pins the callback origin. With the public project settings omitted, the landing preview still works and sign-in displays an availability message.

```sh
npm ci
npm run dev
npm run lint
npm run build
npm run test:unit
npm run test:edge
```

## Architecture

- PostgreSQL owns the content and search index. `hybrid_search` combines English full-text search, lexical recovery, and cosine-ranked HNSW candidates with reciprocal rank fusion. `find_related_items` runs under the caller's RLS. Default requests from the search function use private scope.
- The SQL column is `vector(384)`. Both Supabase `gte-small` and OpenAI `text-embedding-3-small` must output **384 dimensions**. To switch, set `EMBEDDING_PROVIDER=openai`, configure a server-side `OPENAI_API_KEY`, and re-embed existing rows with that same provider/model before serving semantic queries. Equal dimensions alone do not align model spaces.
- New member rows are private. Migration 012 converts existing members' public rows in place and restricts item CRUD to the owner with a member JWT. Realtime sends an ID and status on an authorized private `vault:<user-id>` channel. Screenshots and documents live in private buckets. Their Edge readers check the item under the caller's JWT before reading bytes with server credentials.
- Configure `GEMINI_API_KEY` or `OPENAI_API_KEY` as an Edge secret for descriptions and OCR. Ingestion acquires a ten-minute processing lease. The user and salted ingress IP have UTC minute/day allowances of 24/100 and 60/300 attempts. Vision is metered separately at 8/32 and 24/96 units. Keep `INGEST_IP_SALT` server-only. Configure `INGEST_IP_HEADER` only for a header overwritten by the trusted gateway. HTTP 429 includes `Retry-After`.
- Owner edits invalidate the stored vector and search context in the same transaction. The normal metered worker re-embeds the edited text, preserving edits and original bytes. An interrupted update can be retried in the detail view. A version check prevents a stale editor from overwriting another save.
- Deletion removes the row and reserves its last unreferenced attachment for deletion in one transaction. The Edge Function deletes the object through the Storage API. The scheduled cleanup worker retries failed deletions, sweeps orphan uploads after 30 minutes, and expires non-seeded legacy guest items after 30 days. Each cleanup batch handles up to 50 items and 50 files.
- The optional `backfill-search-context` endpoint requires its own maintenance token. After the final empty batch, delete the deployed function with `supabase functions delete backfill-search-context --remote="$REF"`, then remove `CONTEXT_BACKFILL_TOKEN`.

## Staging and release

`npm run test:search` and `npm run test:documents` use two disposable **email/password members** created and removed with the staging Admin API. Both work with anonymous sign-ins disabled. The separate guest-denial regressions exercise a real legacy guest credential. Test clients reject the production hostname. Server-only credentials belong in the ignored test environment, outside the frontend.

Use the [member-service cutover runbook](docs/product-cutover.md) for exact commands, auth and SMTP setup, staging regressions, production verification and the final anonymous sign-in lock-down. The [previous storage hardening runbook](docs/hardening-cutover.md) records the earlier public-to-private bucket cutover.

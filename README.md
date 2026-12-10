# Recall · supadupa

Capture links, notes and screenshots, then search by what you remember. [Open the live board](https://supadupa-pied.vercel.app/?board=live).

## Demo

1. Open the Live Demo Board. A guest session starts in the background.
2. Click **Postgres routing**, then move the slider between keyword and semantic search. Each result shows its ranks. Open the routing diagram to explore connected memories.
3. Paste a screenshot in Quick capture and press Ctrl+Enter (⌘+Enter on macOS). Open the board in a second browser to see the indexing update.
4. Choose **Share QR** for the audience or **My Vault** for owner-scoped memories. Capture attachments use a public bucket. Anyone holding an image URL can view that image.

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

Configure `GEMINI_API_KEY` or `OPENAI_API_KEY` as an Edge Function secret. The deployed project uses `GEMINI_MODEL=gemini-3.5-flash-lite`. The embedding helper uses Supabase `gte-small`. To switch embedding models, set `EMBEDDING_PROVIDER=openai`, supply an OpenAI key, and re-embed the corpus before serving queries with the new model.

The seed command uploads two original diagrams and indexes twelve curated memories using the same embedding helper as visitor captures. It saves a guest session in the ignored `.seed-session/` directory so interrupted runs can resume.

## Deploy

The Vercel project is `supadupa`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in its production environment. Run `npm run lint`, `npm run build` and `vercel deploy --prod`.

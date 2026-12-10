create schema if not exists extensions;
create extension if not exists vector with schema extensions;
set search_path = public, extensions;
create table public.items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_type text not null check (item_type in ('note','url','image')),
  status text not null default 'processing' check (status in ('processing','ready','failed')),
  is_public boolean not null default false,
  title text, summary text, content text, source_url text, image_path text,
  tags text[] not null default '{}', tags_text text not null default '',
  embedding vector(384),
  fts tsvector generated always as (
    setweight(to_tsvector('english',coalesce(title,'')), 'A') ||
    setweight(to_tsvector('english',tags_text), 'A') ||
    setweight(to_tsvector('english',coalesce(summary,'')), 'B') ||
    setweight(to_tsvector('english',coalesce(content,'')), 'C')
  ) stored,
  created_at timestamptz not null default now()
);
create index items_embedding_idx on items using hnsw (embedding vector_cosine_ops);
create index items_fts_idx on items using gin (fts);
create index items_board_idx on items (is_public, user_id, created_at desc);
alter publication supabase_realtime add table items;
alter table items enable row level security;
grant select on items to anon, authenticated;
grant insert, update, delete on items to authenticated;
create policy read_items on items for select using (is_public or (select auth.uid()) = user_id);
create policy add_items on items for insert to authenticated with check ((select auth.uid()) = user_id);
create policy edit_items on items for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy remove_items on items for delete to authenticated using ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('captures','captures',true,5242880,array['image/jpeg','image/png','image/webp']);
create policy upload_capture on storage.objects for insert to authenticated with check
  (bucket_id = 'captures' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy read_own_capture on storage.objects for select to authenticated using
  (bucket_id = 'captures' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy delete_capture on storage.objects for delete to authenticated using
  (bucket_id = 'captures' and (storage.foldername(name))[1] = (select auth.uid())::text);

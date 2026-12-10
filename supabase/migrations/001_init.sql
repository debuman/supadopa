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

create function public.hybrid_search(
  query_text text, query_embedding vector(384), match_count int default 24,
  full_text_weight real default 1, semantic_weight real default 1,
  rrf_k int default 60, only_public boolean default true
) returns table (
  id uuid, item_type text, status text, is_public boolean, title text, summary text,
  content text, source_url text, image_path text, tags text[], created_at timestamptz,
  semantic_rank bigint, keyword_rank bigint, rrf_score double precision
) language sql stable security invoker set search_path = public, extensions as $$
  with scope as not materialized (
    select i.* from items i where i.status = 'ready' and i.is_public = only_public
      and (only_public or i.user_id = (select auth.uid()))
  ), kw as (
    select s.id, row_number() over (order by ts_rank_cd(s.fts,q) desc,s.id) as pos
    from scope s, websearch_to_tsquery('english',query_text) q
    where full_text_weight > 0 and s.fts @@ q order by pos limit least(greatest(match_count,1),100)*3
  ), nearest as (
    select s.id, s.embedding <=> query_embedding as distance from scope s
    where semantic_weight > 0 and s.embedding is not null
    order by s.embedding <=> query_embedding limit least(greatest(match_count,1),100)*3
  ), sem as (
    select id,row_number() over (order by distance,id) as pos from nearest
  ), scores as (
    select coalesce(k.id,v.id) as id, v.pos as sr,k.pos as kr,
      coalesce(full_text_weight::float8/(greatest(rrf_k,1)+k.pos),0) +
      coalesce(semantic_weight::float8/(greatest(rrf_k,1)+v.pos),0) as score
    from kw k full join sem v on k.id=v.id
  )
  select i.id,i.item_type,i.status,i.is_public,i.title,i.summary,i.content,i.source_url,
    i.image_path,i.tags,i.created_at,s.sr,s.kr,s.score from scores s join items i on i.id=s.id
  order by s.score desc,i.id limit least(greatest(match_count,1),100)
$$;

create function public.find_related_items(target_item_id uuid, match_count int default 2)
returns table (id uuid,title text,similarity double precision)
language sql stable security invoker set search_path = public, extensions as $$
  select i.id,i.title,1-(i.embedding <=> t.embedding)
  from items t join items i on i.is_public=t.is_public and (t.is_public or i.user_id=t.user_id)
  where t.id=target_item_id and t.status='ready' and i.status='ready' and i.id<>t.id
    and i.embedding <=> t.embedding < 0.45
  order by i.embedding <=> t.embedding limit least(greatest(match_count,1),20)
$$;

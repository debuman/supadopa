set search_path = public, extensions;

-- Keep unstemmed title words for prefix lookup, including prefixes longer
-- than the English stem (e.g. "vulnerabili" in "vulnerability").
create index items_title_prefix_idx on public.items using gin
  (to_tsvector('simple', coalesce(title, ''))) where status = 'ready';

create or replace function public.hybrid_search(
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
  ), terms as (
    select websearch_to_tsquery('english', query_text) as exact,
      case when btrim(query_text) ~ '^[[:alnum:]]{3,128}$'
        then to_tsquery('simple', btrim(query_text) || ':*')
      end as prefix
  ), kw as (
    select s.id, row_number() over (order by
      (s.fts @@ q.exact) desc, ts_rank_cd(s.fts, q.exact) desc, s.id
    ) as pos
    from scope s cross join terms q
    where full_text_weight > 0 and (
      s.fts @@ q.exact or to_tsvector('simple', coalesce(s.title, '')) @@ q.prefix
    )
    order by pos limit least(greatest(match_count,1),100)*3
  ), nearest as (
    select s.id, s.embedding <=> query_embedding as distance from scope s
    where semantic_weight > 0 and s.embedding is not null
    order by s.embedding <=> query_embedding limit least(greatest(match_count,1),100)*3
  ), sem as (
    select id,row_number() over (order by distance,id) as pos from nearest
    -- RRF uses rank alone, so reject weak neighbors before fusion.
    -- Cosine distance <= 0.16 corresponds to similarity >= 0.84.
    where distance <= 0.16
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

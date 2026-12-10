set search_path = public, extensions;

-- NULL marks pre-upgrade records or a retryable provider failure.
alter table public.items add column search_context text;
alter table public.items add column context_fts tsvector generated always as
  (to_tsvector('english',coalesce(search_context,'')) ||
   case when to_tsvector('english',tags_text) @@ to_tsquery('english','tv | television')
     then to_tsvector('english','TV television') else ''::tsvector end) stored;
create index items_context_fts on public.items using gin(context_fts) where status='ready';

create or replace function public.hybrid_search(
  query_text text, query_embedding vector(384), match_count int default 24,
  full_text_weight real default 1, semantic_weight real default 1,
  rrf_k int default 60, only_public boolean default true, filter_type text default null
) returns table (
  id uuid, item_type text, status text, is_public boolean, title text, summary text,
  content text, source_url text, image_path text, tags text[], created_at timestamptz,
  semantic_rank bigint, keyword_rank bigint, rrf_score double precision, match_reason text
) language sql stable security invoker set search_path = public, extensions
set pg_trgm.word_similarity_threshold = '0.40'
set hnsw.iterative_scan = 'strict_order' as $$
  with input as (
    select lower(trim(query_text)) as raw, websearch_to_tsquery('english',query_text) as exact,
      trim(query_text) ~* '("|(^|[[:space:]])-[^[:space:]]|[[:space:]]or[[:space:]])' as structured,
      case when trim(query_text) ~ '^#[[:alnum:]_-]+$' then lower(substr(trim(query_text),2)) end as tag
  ), words as (
    select distinct m[1] as word from input,
      regexp_matches(raw,'([[:alnum:]]+)','g') m
  ), terms as (
    select input.*,
      (select array_agg(word order by length(word) desc,word) from words) as tokens,
      (select to_tsquery('simple',string_agg(quote_literal(word) ||
         case when length(word)>=3 then ':*' else '' end,' & '))
       from words having count(*) between 1 and 12) as prefix
    from input
  ), scope as not materialized (
    select i.* from items i where i.status='ready' and i.is_public=only_public
      and (only_public or i.user_id=(select auth.uid()))
      and (filter_type is null or i.item_type=filter_type)
  ), exact_hits as (
    select s.id,
      case when lower(s.title)=q.raw then 0 when q.tag is not null then 1
           when to_tsvector('english',coalesce(s.title,'')) @@ q.exact then 2
           when to_tsvector('english',s.tags_text) @@ q.exact then 3 else 4 end as tier,
      ts_rank_cd(s.fts,q.exact) as strength
    from scope s cross join terms q
    where full_text_weight>0 and
      ((q.tag is null and s.fts @@ q.exact) or (q.tag is not null and exists
       (select from unnest(s.tags) tag where lower(tag)=q.tag)))
  ), context_hits as (
    select s.id,8 as tier, ts_rank_cd(s.context_fts,q.exact) as strength
    from scope s cross join terms q
    where full_text_weight>0 and q.tag is null and not q.structured and s.context_fts @@ q.exact
  ), prefix_hits as (
    select s.id, case when strpos(lower(s.source_url),q.raw)>0 then 5 else 6 end as tier,
      ts_rank_cd(to_tsvector('simple',s.search_metadata),q.prefix) as strength
    from scope s cross join terms q
    where full_text_weight>0 and not q.structured and q.tag is null
      and to_tsvector('simple',s.search_metadata) @@ q.prefix
  ), fuzzy_hits as (
    -- Use the trigram index for candidates. Check every query word so a single
    -- coincidental near-match cannot satisfy a longer request.
    select s.id,7 as tier,word_similarity(q.tokens[1],s.search_metadata) as strength
    from scope s cross join terms q
    where full_text_weight>0 and not q.structured and q.tag is null
      and cardinality(q.tokens) between 1 and 5 and length(q.tokens[1]) between 5 and 48
      and s.search_metadata %> q.tokens[1]
      and not exists (
        select from unnest(q.tokens) t(word) where not exists (
          select from unnest(string_to_array(s.search_metadata,' ')) w(word)
          where w.word=t.word or (length(t.word)>=3 and starts_with(w.word,t.word))
          or (cardinality(q.tokens)>1 and length(t.word) between 3 and 4
              and length(w.word)=length(t.word) and left(t.word,1)=left(w.word,1)
              and exists(select from unnest(q.tokens) anchor
                where length(anchor)>=5 and anchor=any(string_to_array(s.search_metadata,' ')))
              and case when length(t.word)<=4 and length(w.word)<=4 then levenshtein_less_equal(w.word,t.word,1)<=1 else false end)
          or case when length(t.word) between 5 and 48 and length(w.word) between 3 and 50
             then levenshtein_less_equal(w.word,t.word,case when length(t.word)>=8 then 2 else 1 end)
                  <= case when length(t.word)>=8 then 2 else 1 end else false end))
  ), best as (
    select distinct on (id) id,tier,strength from (
      select * from context_hits union all select * from exact_hits union all select * from prefix_hits union all select * from fuzzy_hits
    ) hits order by id,tier,strength desc
  ), kw as (
    select id,tier,row_number() over (order by tier,strength desc,id) as pos
    from best order by pos limit least(greatest(match_count,1),100)*3
  ), nearest as (
    select s.id,s.embedding <=> query_embedding as distance
    from scope s cross join terms q
    where semantic_weight>0 and s.embedding is not null and q.tokens is not null
      and (not q.structured or s.fts @@ q.exact)
      and (q.raw !~ '\m(tv|television)\M' or
           (s.fts || s.context_fts) @@ to_tsquery('english','tv | television'))
      and (q.tag is null or exists(select from unnest(s.tags) tag where lower(tag)=q.tag))
    order by s.embedding <=> query_embedding limit least(greatest(match_count,1),100)*3
  ), sem as (
    select id,row_number() over(order by distance,id) as pos from nearest where distance<=0.16
  ), scores as (
    select coalesce(k.id,v.id) as id,k.tier,k.pos as kr,v.pos as sr,
      coalesce(full_text_weight::float8/(greatest(rrf_k,1)+k.pos),0) +
      coalesce(semantic_weight::float8/(greatest(rrf_k,1)+v.pos),0) as score
    from kw k full join sem v on k.id=v.id
  )
  select i.id,i.item_type,i.status,i.is_public,i.title,i.summary,i.content,i.source_url,
    i.image_path,i.tags,i.created_at,s.sr,s.kr,s.score,
    case s.tier when 0 then 'Exact title' when 1 then 'Tag' when 2 then 'Title'
      when 3 then 'Tag' when 4 then 'Full text' when 5 then 'Source URL'
      when 6 then 'Word prefix' when 7 then 'Similar spelling' when 8 then 'Related context' else 'Semantic' end
  from scores s join items i on i.id=s.id
  order by coalesce(s.tier=0,false) desc,s.score desc,i.id limit least(greatest(match_count,1),100)
$$;

create schema if not exists vault_internal;
revoke all on schema vault_internal from public, anon, authenticated;
alter table public.items
  add column is_seeded boolean not null default false,
  add column ingest_claim uuid,
  add column ingest_until timestamptz;

create function vault_internal.guard_item() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon','authenticated') then
    if tg_op='INSERT' then
      new.created_at := now();
      if new.is_seeded or new.ingest_claim is not null or new.ingest_until is not null then
        raise insufficient_privilege using message='Reserved item fields';
      end if;
    else
      if old.is_seeded then raise insufficient_privilege using message='Protected seed'; end if;
      if tg_op='UPDATE' and (
        new.is_seeded or new.ingest_claim is distinct from old.ingest_claim
        or new.ingest_until is distinct from old.ingest_until or new.created_at is distinct from old.created_at
        or new.id <> old.id or new.user_id <> old.user_id
        or (old.ingest_until > now() and (new.item_type,new.status,new.image_path,new.document_name,new.content,new.source_url,new.title,new.summary,new.tags)
          is distinct from (old.item_type,old.status,old.image_path,old.document_name,old.content,old.source_url,old.title,old.summary,old.tags))
        or (old.ingest_until > now() and new.is_public and not old.is_public)
      ) then raise insufficient_privilege using message='Reserved or processing item'; end if;
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger guard_item before insert or update or delete on public.items
for each row execute function vault_internal.guard_item();

create table vault_internal.usage (
  scope text not null, class text not null, period text not null,
  starts_at timestamptz not null, used integer not null,
  primary key(scope,class,period,starts_at)
);
create index usage_expiry on vault_internal.usage(starts_at);

-- Each reservation locks its counters in a consistent order. On rejection the
-- inner transaction rolls back every increment, including earlier scopes.
create function vault_internal.reserve(uid uuid, ip_hash text, shared boolean, kind text, units integer)
returns integer language plpgsql set search_path='' as $$
declare
  b record; window_start timestamptz; window_length interval; retry integer;
begin
  if ip_hash is null or ip_hash !~ '^[0-9a-f]{64}$' or kind not in ('ingest','vision')
    or units not between 1 and 8 then raise exception 'Invalid reservation'; end if;
  begin
    for b in
      select scope, period, cap from (values
        ('user:'||uid,24,100,8,32), ('ip:'||ip_hash,60,300,24,96),
        ('board:live',20,160,12,48)
      ) s(scope,im,id,vm,vd)
      cross join lateral (values
        ('minute',case when kind='vision' then vm else im end),
        ('day',case when kind='vision' then vd else id end)
      ) w(period,cap)
      where shared or scope <> 'board:live' order by scope,period
    loop
      window_start := date_trunc(b.period,now(),'UTC');
      window_length := case b.period when 'minute' then interval '1 minute' else interval '24 hours' end;
      insert into vault_internal.usage as u values(b.scope,kind,b.period,window_start,units)
        on conflict(scope,class,period,starts_at) do update set used=u.used+excluded.used
        where u.used+excluded.used <= b.cap;
      if not found then
        retry := greatest(1,ceil(extract(epoch from window_start+window_length-now()))::integer);
        raise sqlstate 'P0429';
      end if;
    end loop;
  exception when sqlstate 'P0429' then return retry;
  end;
  return 0;
end $$;

create function public.claim_ingestion(item_id uuid, owner_id uuid, ip_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r public.items; ticket uuid := gen_random_uuid(); retry integer;
begin
  select * into r from public.items where id=item_id and user_id=owner_id for update;
  if not found then return '{"state":"missing"}'; end if;
  if r.status='ready' then return '{"state":"ready"}'; end if;
  if r.ingest_until > now() then return '{"state":"busy"}'; end if;
  retry := vault_internal.reserve(owner_id,ip_hash,r.is_public,'ingest',1);
  if retry > 0 then
    update public.items set status='failed', index_note='Indexing limit reached. Please retry later.',
      ingest_claim=null, ingest_until=null where id=item_id;
    return jsonb_build_object('state','limited','retry_after',retry);
  end if;
  update public.items set status='processing', ingest_claim=ticket,
    ingest_until=now()+interval '10 minutes', index_note=null where id=item_id;
  return jsonb_build_object('state','claimed','ticket',ticket);
end $$;

create function public.reserve_vision(item_id uuid, ticket uuid, ip_hash text, units integer)
returns integer language plpgsql security definer set search_path='' as $$
declare r public.items;
begin
  select * into strict r from public.items where id=item_id and ingest_claim=ticket and ingest_until>now() for update;
  return vault_internal.reserve(r.user_id,ip_hash,r.is_public,'vision',units);
end $$;
revoke all on function public.claim_ingestion(uuid,uuid,text), public.reserve_vision(uuid,uuid,text,integer)
  from public,anon,authenticated;
grant execute on function public.claim_ingestion(uuid,uuid,text), public.reserve_vision(uuid,uuid,text,integer) to service_role;

create table vault_internal.orphans (
  bucket text not null, name text not null, batch uuid, lease_until timestamptz,
  primary key(bucket,name)
);
create index items_image_key on public.items(image_path) where item_type='image';

-- Serialize attachment binding and sweeping on the same key. A queued key
-- cannot be uploaded again or attached while the Storage API removes it.
create function public.attachment_available(bucket text, object_key text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if split_part(object_key,'/',1) is distinct from auth.uid()::text then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(bucket||'/'||object_key,0));
  return not exists(select from vault_internal.orphans o where o.bucket=$1 and o.name=$2);
end $$;
revoke all on function public.attachment_available(text,text) from public,anon;
grant execute on function public.attachment_available(text,text) to authenticated;
create policy skip_pending_removals on storage.objects as restrictive for insert to authenticated
with check (bucket_id not in ('captures','documents') or public.attachment_available(bucket_id,name));

create function vault_internal.check_attachment() returns trigger language plpgsql security definer set search_path='' as $$
declare b text; k text;
begin
  if new.item_type='document' then b:='documents'; k:=new.user_id||'/'||new.id;
  elsif new.item_type='image' and new.image_path is not null then b:='captures'; k:=new.image_path;
  else return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(b||'/'||k,0));
  if split_part(k,'/',1)<>new.user_id::text or exists(select from vault_internal.orphans where bucket=b and name=k)
    or not exists(select from storage.objects where bucket_id=b and name=k) then
    raise exception 'Attachment unavailable';
  end if;
  return new;
end $$;
create trigger check_attachment before insert or update of image_path,item_type,user_id,id on public.items
for each row execute function vault_internal.check_attachment();

create function vault_internal.referenced(b text,k text) returns boolean language sql stable set search_path='' as $$
  select case b when 'captures' then exists(select from public.items i where i.item_type='image'
      and i.image_path=k and i.user_id::text=split_part(k,'/',1))
    when 'documents' then exists(select from public.items i where i.item_type='document'
      and i.id::text=split_part(k,'/',2) and i.user_id||'/'||i.id=k) else true end
$$;

create function public.prepare_guest_cleanup() returns jsonb language plpgsql security definer set search_path='' as $$
declare obj record; batch_id uuid:=gen_random_uuid(); expired integer; objects jsonb;
begin
  with stale as (
    select i.id from public.items i join auth.users u on u.id=i.user_id
    where u.is_anonymous and not i.is_seeded and i.created_at < now()-interval '30 days'
      and (i.ingest_until is null or i.ingest_until<=now())
    order by i.created_at,i.id limit 50 for update of i,u skip locked
  ) delete from public.items i using stale where i.id=stale.id;
  get diagnostics expired=row_count;
  for obj in select s.bucket_id,s.name from storage.objects s
    where s.bucket_id in ('captures','documents') and greatest(s.created_at,s.updated_at)<now()-interval '30 minutes'
      and not vault_internal.referenced(s.bucket_id,s.name)
      and not exists(select from vault_internal.orphans o where o.bucket=s.bucket_id and o.name=s.name)
    order by s.created_at,s.name limit 50
  loop
    perform pg_advisory_xact_lock(hashtextextended(obj.bucket_id||'/'||obj.name,0));
    if not vault_internal.referenced(obj.bucket_id,obj.name) and exists(
      select from storage.objects s where s.bucket_id=obj.bucket_id and s.name=obj.name
      and greatest(s.created_at,s.updated_at)<now()-interval '30 minutes'
    ) then insert into vault_internal.orphans values(obj.bucket_id,obj.name,null,null) on conflict do nothing; end if;
  end loop;
  with pending as (
    select bucket,name from vault_internal.orphans where lease_until is null or lease_until<=now()
    order by lease_until nulls first,bucket,name limit 50 for update skip locked
  ), claimed as (
    update vault_internal.orphans o set batch=batch_id, lease_until=now()+interval '10 minutes'
    from pending p where o.bucket=p.bucket and o.name=p.name returning o.bucket,o.name
  ) select coalesce(jsonb_agg(to_jsonb(claimed)),'[]') into objects from claimed;
  delete from vault_internal.usage where ctid in (
    select ctid from vault_internal.usage where starts_at<now()-interval '2 days' limit 500
  );
  return jsonb_build_object('expired',expired,'batch',batch_id,'objects',objects);
end $$;

create function public.finish_guest_cleanup(batch_id uuid, bucket_id text) returns void
language sql security definer set search_path='' as $$
  delete from vault_internal.orphans where batch=batch_id and bucket=bucket_id
$$;
revoke all on function public.prepare_guest_cleanup(), public.finish_guest_cleanup(uuid,text) from public,anon,authenticated;
grant execute on function public.prepare_guest_cleanup(), public.finish_guest_cleanup(uuid,text) to service_role;

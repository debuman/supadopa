alter table public.items add column needs_reembedding boolean not null default false;

-- Clients edit source fields. Only the indexer completes work and publishes vectors.
revoke update on public.items from authenticated;
grant update(title,summary,tags,content,is_public) on public.items to authenticated;
create function vault_internal.invalidate_edited_memory() returns trigger
language plpgsql set search_path='' as $$
begin
  if current_user='authenticated' and
     (new.title,new.summary,new.tags,new.content) is distinct from (old.title,old.summary,old.tags,old.content) then
    if old.status<>'ready' and not old.needs_reembedding then
      raise exception 'Finish preparing this memory before editing';
    end if;
    new.needs_reembedding:=true;
    new.status:='processing';
    new.embedding:=null;
    new.search_context:=null;
    new.search_context_version:=0;
  end if;
  return new;
end $$;
create trigger invalidate_edited_memory before update on public.items
for each row execute function vault_internal.invalidate_edited_memory();

-- Queue the last reference and delete the item in the same transaction.
-- A queued key cannot be re-attached while Storage is being cleared.
create function public.remove_vault_memory(item_id uuid, owner_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r public.items; b text; k text; ticket uuid:=gen_random_uuid();
begin
  select * into r from public.items where id=item_id and user_id=owner_id and not is_seeded for update;
  if not found then return null; end if;
  if r.item_type='document' then b:='documents'; k:=owner_id||'/'||item_id;
  elsif r.item_type='image' and split_part(r.image_path,'/',1)=owner_id::text then b:='captures'; k:=r.image_path;
  end if;
  if k is not null then perform pg_advisory_xact_lock(hashtextextended(b||'/'||k,0)); end if;
  delete from public.items where id=item_id;
  if k is null or vault_internal.referenced(b,k) then return '{}'::jsonb; end if;
  insert into vault_internal.orphans(bucket,name,batch,lease_until) values(b,k,ticket,now()+interval '10 minutes');
  return jsonb_build_object('bucket',b,'path',k,'batch',ticket);
end $$;
revoke all on function public.remove_vault_memory(uuid,uuid) from public,anon,authenticated;
grant execute on function public.remove_vault_memory(uuid,uuid) to service_role;

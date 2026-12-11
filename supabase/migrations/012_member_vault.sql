-- One privacy model for every environment. Existing guest rows retain their
-- lifecycle and seed protection. Member memories keep IDs, files and vectors.
update public.items i set is_public=false from auth.users u
where i.user_id=u.id and i.is_public and u.is_anonymous is not true;

revoke select on public.items from anon;
drop policy read_items on public.items;
drop policy add_items on public.items;
drop policy edit_items on public.items;
drop policy remove_items on public.items;
create policy member_items on public.items for all to authenticated
using (user_id=(select auth.uid()) and (select auth.jwt()->>'is_anonymous')='false')
with check (user_id=(select auth.uid()) and (select auth.jwt()->>'is_anonymous')='false' and not is_public);

create policy member_vault_files on storage.objects as restrictive for all to public
using (bucket_id not in ('captures','documents') or (select auth.jwt()->>'is_anonymous')='false')
with check (bucket_id not in ('captures','documents') or (select auth.jwt()->>'is_anonymous')='false');

-- postgres_changes DELETE events cannot be protected by row filters. Publish
-- only a small, owner-scoped invalidation on a private authorized channel.
alter publication supabase_realtime drop table public.items;
create policy receive_vault_changes on realtime.messages for select to authenticated using (
  extension='broadcast' and (select auth.jwt()->>'is_anonymous')='false'
  and (select realtime.topic())='vault:'||(select auth.uid())::text
);
create policy isolate_vault_channels on realtime.messages as restrictive for select to public using (
  (select realtime.topic()) not like 'vault:%' or (
    extension='broadcast' and (select auth.jwt()->>'is_anonymous')='false'
    and (select realtime.topic())='vault:'||(select auth.uid())::text
  )
);
create function vault_internal.notify_owner() returns trigger language plpgsql security definer set search_path='' as $$
declare item public.items;
begin
  if tg_op='DELETE' then item:=old; else item:=new; end if;
  perform realtime.send(jsonb_build_object('id',item.id,'status',item.status,'operation',tg_op),
    'changed','vault:'||item.user_id::text,true);
  return null;
end $$;
revoke all on function vault_internal.notify_owner() from public;
create trigger notify_owner after insert or update or delete on public.items
for each row execute function vault_internal.notify_owner();

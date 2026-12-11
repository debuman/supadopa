-- An optimistic lock keeps private content out of PostgREST filter URLs.
alter table public.items add column edit_version bigint not null default 0;
create function vault_internal.bump_edit_version() returns trigger language plpgsql set search_path='' as $$
begin
  new.edit_version:=old.edit_version+1;
  return new;
end $$;
create trigger bump_edit_version before update on public.items for each row
when ((new.title,new.summary,new.content,new.tags) is distinct from (old.title,old.summary,old.content,old.tags))
execute function vault_internal.bump_edit_version();

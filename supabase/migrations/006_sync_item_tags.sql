-- The visible chips and the English, prefix, and alias indexes share one source.
create function public.sync_item_tags() returns trigger language plpgsql
set search_path=pg_catalog as $$
begin
  new.tags_text := coalesce(array_to_string(new.tags,' '),'');
  return new;
end
$$;
create trigger sync_item_tags before insert or update of tags,tags_text on public.items
for each row execute function public.sync_item_tags();
update public.items set tags_text=coalesce(array_to_string(tags,' '),'')
where tags_text is distinct from coalesce(array_to_string(tags,' '),'');

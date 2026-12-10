alter table public.items drop constraint items_item_type_check;
alter table public.items add constraint items_item_type_check
  check (item_type in ('note','url','image','document'));
alter table public.items add column document_name text, add column index_note text;
alter table public.items add constraint document_requires_name
  check (item_type <> 'document' or (document_name is not null and length(document_name) between 1 and 255));

-- The UUID path is independent of user-controlled filenames. A document becomes
-- readable to other visitors only via its matching public item.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('documents','documents',false,5242880,array['application/pdf','text/plain']);
create policy upload_document on storage.objects for insert to authenticated with check (
  bucket_id='documents' and (storage.foldername(name))[1]=(select auth.uid())::text
);
create policy read_document on storage.objects for select using (
  bucket_id='documents' and ((storage.foldername(name))[1]=(select auth.uid())::text
    or exists (select from public.items i where i.item_type='document' and i.is_public
      and i.user_id::text || '/' || i.id::text=storage.objects.name))
);
create policy delete_document on storage.objects for delete to authenticated using (
  bucket_id='documents' and (storage.foldername(name))[1]=(select auth.uid())::text
);

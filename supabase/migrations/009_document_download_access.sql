-- Shared downloads are authorized against the item on each Edge request.
-- Storage may cache an authenticated GET; keep direct access owner-only.
drop policy read_document on storage.objects;
create policy read_own_document on storage.objects for select to authenticated using (
  bucket_id='documents' and (storage.foldername(name))[1]=(select auth.uid())::text
);

-- Apply only after the reader, ingestion function and browser bundle have been verified.
update storage.buckets set public = false where id = 'captures';
drop policy read_own_capture on storage.objects;
create policy read_own_capture on storage.objects for select to authenticated using (
  bucket_id='captures' and (storage.foldername(name))[1]=(select auth.uid())::text
);

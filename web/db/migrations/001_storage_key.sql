-- Images moved from Cloudflare R2 to an S3-compatible server on the VPS: the column name says where the file is.
-- Only for databases made with the first schema.sql (which had r2_key). Safe to run twice.
do $$
begin
  if exists (select 1 from information_schema.columns where table_name = 'images' and column_name = 'r2_key') then
    alter table images rename column r2_key to storage_key;
  end if;
  if exists (select 1 from pg_indexes where indexname = 'images_r2_key') then
    alter index images_r2_key rename to images_storage_key;
  end if;
end $$;

-- =============================================================================
-- サキニ：Storage（身分証と写真はどちらも非公開バケット）
--   表示は期限付きの署名URLで行う（設計書「非機能要件：ストレージ」）。
--   パスは "<user_id>/<ランダムなファイル名>" とし、利用者は自分のフォルダにだけ書ける。
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('id-documents', 'id-documents', false, 10485760,
   array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']),
  ('photos', 'photos', false, 10485760,
   array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- -----------------------------------------------------------------------------
-- id-documents：本人は自分のフォルダへのアップロードだけ。参照は運営が署名URLで行う
-- -----------------------------------------------------------------------------
create policy id_documents_insert_own_folder
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'id-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
comment on policy id_documents_insert_own_folder on storage.objects is '本人が自分のフォルダへアップロード';

-- -----------------------------------------------------------------------------
-- photos：本人は自分のフォルダを読み書き。相手は photos テーブルで見える写真だけ読める
-- -----------------------------------------------------------------------------
create policy photo_objects_insert_own_folder
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
comment on policy photo_objects_insert_own_folder on storage.objects is '本人が自分のフォルダへアップロード';

create policy photo_objects_select_visible
  on storage.objects for select to authenticated
  using (
    bucket_id = 'photos'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (select 1 from public.photos p where p.storage_path = objects.name)
    )
  );
comment on policy photo_objects_select_visible on storage.objects is '本人と、提案中・マッチ中の相手が参照';

create policy photo_objects_delete_own_folder
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
comment on policy photo_objects_delete_own_folder on storage.objects is '本人が削除';

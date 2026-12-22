-- =============================================================================
-- 顔写真の小さな写し（設計判断 240）
--
-- 一覧の丸い顔写真（32〜104ピクセル）のために、元の写真（数百KB）を1枚ずつ読んでいたので、
-- 承認するときに小さな正方形の写し（数KB）を作って持つ。data URL なので、画面と一緒に届く。
--
-- * 見える範囲は写真と同じ：photos の行が見える人にだけ見える（photos の RLS。設計判断 236）
-- * 書くのは Web のサーバー（運営の承認）だけ。写真を消すと一緒に消え、承認を外すと消える
-- =============================================================================
create table public.photo_thumbnails (
  photo_id uuid primary key references public.photos (id) on delete cascade,
  data_url text not null
    check (data_url like 'data:image/jpeg;base64,%' and char_length(data_url) <= 32768),
  created_at timestamptz not null default now()
);
comment on table public.photo_thumbnails is
  '丸い顔写真に使う小さな写し（設計判断 240）。写真を承認するときに Web のサーバーが作る。見える範囲は写真と同じ';

alter table public.photo_thumbnails enable row level security;
revoke all on public.photo_thumbnails from anon, authenticated;
grant select on public.photo_thumbnails to authenticated;
grant all on public.photo_thumbnails to service_role;

create policy photo_thumbnails_select_visible_photo
  on public.photo_thumbnails for select to authenticated
  using (exists (select 1 from public.photos p where p.id = photo_id));
comment on policy photo_thumbnails_select_visible_photo on public.photo_thumbnails is
  '写真の行が見える人（本人と、関係が続いているお相手）だけが読める。範囲は photos の RLS が決める';

-- 承認を外した写真（運営の非表示など）は、ぼかした写しと一緒に、顔写真の写しも消す
create or replace function public.delete_photo_preview()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.photo_previews where photo_id = new.id;
  delete from public.photo_thumbnails where photo_id = new.id;
  return new;
end;
$$;

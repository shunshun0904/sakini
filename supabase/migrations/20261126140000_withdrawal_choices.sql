-- =============================================================================
-- 退会の手前で選ばれたもの（オーナーの判断 2026-11-26。設計判断 125。Notion #98）
--
-- 設定の「退会の手続きへ」を押したあとの1画面で、「お相手探しをお休みする」「有料会員だけやめる」
-- 「退会する」のどれが選ばれたかを数える（退会をやめてもらえた数を見て、やめる理由を減らすため）。
-- 退会の理由（feedback の withdrawal）と同じく、利用者と結び付けずに残す（user_id を持たない）。
-- 書くのはサーバー（service role）だけで、利用者は読むことも書くこともできない
-- =============================================================================

create table public.withdrawal_choices (
  id uuid primary key default gen_random_uuid(),
  choice text not null check (choice in ('pause', 'end_membership', 'withdraw')),
  created_at timestamptz not null default now()
);
comment on table public.withdrawal_choices is
  '退会の手前の画面で選ばれたもの（お休み・有料会員だけやめる・退会する）。利用者と結び付けない（設計判断 125）';
comment on column public.withdrawal_choices.choice is
  'pause：お相手探しをお休みにした／end_membership：有料会員の解約の画面へ進んだ／'
  'withdraw：退会の確認へ進んだ（退会を済ませたとは限らない）';

create index withdrawal_choices_created_idx on public.withdrawal_choices (created_at desc);

alter table public.withdrawal_choices enable row level security;
revoke all on public.withdrawal_choices from anon, authenticated;
grant select, insert on public.withdrawal_choices to service_role;

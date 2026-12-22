-- =============================================================================
-- サキニ：iPhone への通知（Web のプッシュ通知。設計判断 252）
--   iPhone でホーム画面に追加した Web を開いている方に、Apple のプッシュ通知のサービスを通して知らせる。
--   宛先は、アプリの宛先と同じ push_tokens に「webpush:<公開鍵>:<認証の値>:<送り先のURL>」の形で入れる
--   （登録・削除・退会・設定での停止は、アプリの宛先と同じ関数で扱う）
-- =============================================================================

-- 送り先の URL を含むので、アプリの宛先（200字まで）より長い
alter table public.push_tokens drop constraint push_tokens_token_check;
alter table public.push_tokens add constraint push_tokens_token_check
  check (char_length(token) between 10 and 1000);

alter table public.push_tokens drop constraint push_tokens_platform_check;
alter table public.push_tokens add constraint push_tokens_platform_check
  check (platform in ('android', 'ios', 'web') and (platform = 'web') = (token like 'webpush:%'));

comment on table public.push_tokens is
  'プッシュ通知の宛先（アプリは Expo の push token、iPhone の Web は webpush: で始まる送り先と鍵。設計判断 102・252。サーバーだけが読み書きする）';

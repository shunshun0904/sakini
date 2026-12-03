-- 決済サービスの顧客のメールアドレスを、本人の今のメールアドレスにそろえる API（POST /api/billing/email）の回数制限。
-- メールのリンク（/auth/confirm）を、ボタンを押してブラウザで確かめる画面にしたので（設計判断 183）、
-- メールアドレスの変更のあとの、決済のメールアドレスのそろえ（設計判断 82）をサーバーの API に分けた。
-- 変更を確かめたあとに1回呼ぶだけなので、1時間に10回までにする
insert into private.rate_limit_rules (name, max_count, window_seconds, description) values
  ('billingEmail', 10, 3600, '決済サービスの顧客のメールアドレスをそろえる（設計判断 183）');

-- 回数制限の上限に当たった人の表（private.rate_limit_denials）の、利用者の外部キーに索引を付ける
-- （Supabase の Advisors の unindexed_foreign_keys。設計判断 108。表は 20261128160000_my_rate_limits.sql で作った）
-- 退会で auth.users の行を消すとき、この表を全部読まないようにする。主キー（name, user_id, denied_on）は先頭の列が name なので、
-- 利用者だけで絞るときには使えない。private の外部キーも、抜けがないことを pgTAP（foreign_key_indexes）で確かめるようにした
create index if not exists rate_limit_denials_user_id_idx on private.rate_limit_denials (user_id);

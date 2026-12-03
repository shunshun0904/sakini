-- サンプル会話が失敗した分を、1日3回に数えない（設計判断 166）。
-- 回数は呼ぶ前に数える（同時に押しても上限を超えない）ので、失敗したら、画面のサーバーが1回分を戻す。
-- 本人が自分で戻せると上限の意味がなくなるので、本人のトークンでは呼べず、画面のサーバー（secret キー）だけが呼ぶ。
-- 戻せる名前は決めたもの（いまはサンプル会話だけ）で、窓の中の最も新しい1回分だけを戻す
create or replace function public.refund_rate_limit(p_name text, p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rule private.rate_limit_rules%rowtype;
  v_key text;
  v_deleted integer;
begin
  if p_name is distinct from 'agentPreview' then
    raise exception 'rate limit cannot be refunded: %', p_name using errcode = '22023';
  end if;
  if p_user is null then
    raise exception 'user is required' using errcode = '22023';
  end if;

  select * into v_rule from private.rate_limit_rules r where r.name = p_name;
  if not found then
    raise exception 'unknown rate limit: %', p_name using errcode = '22023';
  end if;

  v_key := p_name || ':' || p_user::text;
  -- 数えるとき（consume_rate_limit）と同じ鍵で直列にする
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));

  delete from private.rate_limit_events e
  where e.ctid = (
    select latest.ctid
    from private.rate_limit_events latest
    where latest.key = v_key
      and latest.created_at >= now() - make_interval(secs => v_rule.window_seconds)
    order by latest.created_at desc
    limit 1
  );
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;
comment on function public.refund_rate_limit(text, uuid) is
  '失敗した分の回数を1つ戻す（窓の中の最も新しい1回分。戻せたら true）。戻せるのはサンプル会話（agentPreview）だけ。本人が呼べると上限の意味がなくなるので、画面のサーバー（secret キー）だけが呼ぶ（設計判断 166）';
revoke all on function public.refund_rate_limit(text, uuid) from public, anon, authenticated;
grant execute on function public.refund_rate_limit(text, uuid) to service_role;

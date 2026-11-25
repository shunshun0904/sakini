-- =============================================================================
-- サキニ：AI の費用の内訳（Notion #43・設計判断 98）
--   直近 p_days 日（日本時間の日付）の日次バッチの会話について、呼び出しの種類ごとのトークン数を返す。
--     agent    会話の発言（毎回それまでのやり取りを送り直すので、キャッシュから読む割合が費用を決める）
--     judge    相性の判定（1回きりの呼び出し）
--     unknown  種類ごとの数を記録する前の会話（token_usage に by_kind がない）
--   運営の画面「バッチと LLM 費用」が、費用の内訳と、会話のキャッシュの効き方を出す。
--   トークンを使った会話（完了と失敗）だけを数える
-- =============================================================================

create or replace function public.admin_llm_usage_by_kind(
  p_days integer default 30,
  p_now timestamptz default now()
)
returns table (
  kind text,
  sessions integer,
  llm_calls bigint,
  input_tokens bigint,
  output_tokens bigint,
  cache_write_tokens bigint,
  cache_read_tokens bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with recent as (
    select s.id, s.token_usage
    from public.agent_sessions s
    where s.status in ('done', 'failed')
      and s.run_date > (p_now at time zone 'Asia/Tokyo')::date
                       - least(greatest(coalesce(p_days, 30), 1), 365)
  ),
  parts as (
    select r.id, k.key as kind, k.value as usage
    from recent r
    cross join lateral jsonb_each(r.token_usage -> 'by_kind') as k(key, value)
    where jsonb_typeof(r.token_usage -> 'by_kind') = 'object'
    union all
    select r.id, 'unknown', r.token_usage
    from recent r
    where jsonb_typeof(r.token_usage -> 'by_kind') is distinct from 'object'
  )
  select kind,
         count(distinct id)::integer,
         coalesce(sum((usage ->> 'llm_calls')::numeric), 0)::bigint,
         coalesce(sum((usage ->> 'input_tokens')::numeric), 0)::bigint,
         coalesce(sum((usage ->> 'output_tokens')::numeric), 0)::bigint,
         coalesce(sum((usage ->> 'cache_creation_input_tokens')::numeric), 0)::bigint,
         coalesce(sum((usage ->> 'cache_read_input_tokens')::numeric), 0)::bigint
  from parts
  group by kind
  order by kind;
$$;
comment on function public.admin_llm_usage_by_kind(integer, timestamptz) is
  '直近の日次バッチの会話の、呼び出しの種類（会話の発言・判定）ごとのトークン数（運営の画面。設計判断 98）';

revoke all on function public.admin_llm_usage_by_kind(integer, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_llm_usage_by_kind(integer, timestamptz) to service_role;

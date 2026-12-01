-- 外部キーの索引（設計判断 108）：public と private の外部キーは、先頭の列でその外部キーを覆う索引を持つ。
-- 退会などで参照先の行を消すとき、表全体を読まないため。外部キーを足したら、索引も一緒に足す
begin;
create extension if not exists pgtap with schema extensions;
select plan(1);

select is_empty(
  $$
    select n.nspname || '.' || cl.relname || '.' || c.conname
    from pg_constraint c
    join pg_class cl on cl.oid = c.conrelid
    join pg_namespace n on n.oid = cl.relnamespace
    where c.contype = 'f'
      and n.nspname in ('public', 'private')
      and not exists (
        select 1
        from pg_index i
        where i.indrelid = c.conrelid
          and (string_to_array(i.indkey::text, ' ')::int2[])[1:array_length(c.conkey, 1)] @> c.conkey
          and (string_to_array(i.indkey::text, ' ')::int2[])[1:array_length(c.conkey, 1)] <@ c.conkey
      )
    order by 1
  $$,
  'public と private の外部キーには、すべて索引がある'
);

select * from finish();
rollback;

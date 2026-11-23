-- 提供エリアを全国（47都道府県）にする（オーナーの決定）。
-- 運営は管理画面（提供エリア）で絞ることもでき、絞ったエリアの外の人は待機リストに入る。
update public.service_settings
set value = (
      select jsonb_agg(lpad(n::text, 2, '0') order by n)
      from generate_series(1, 47) as n
    ),
    description = '提供エリアの都道府県コード（JIS X 0401）。初期値は全国（47都道府県）。運営は管理画面で変更できる',
    updated_at = now()
where key = 'service_area_prefectures';

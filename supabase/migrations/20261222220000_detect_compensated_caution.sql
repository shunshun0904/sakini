-- =============================================================================
-- メッセージの注意の判定に「対価を伴う交際の誘い」（compensated）を足す（設計判断 254）
--   compensated：パパ活・ママ活・援助交際・お手当・割り切った関係などの、対価を伴う交際や性行為の誘い
-- 見る順は、受け取った人の被害が大きいものから：お金・投資の話（money）、番号・書類の聞き出し（identity）、
-- 対価を伴う交際の誘い（compensated）、外部への誘導（external）。「援助するから手数料を振り込んで」のような
-- 詐欺には、これまでどおり、お金を払わないよう伝える注意（money）を出す。
-- ふだんの話でも使う言葉（援助・お小遣い・割り切る・大人 だけなど）では付けない。
-- money・identity・external の決まりは、これまでのまま（20261201120000_detect_identity_caution.sql から写す）。
-- 利用者からは呼べないまま（20261124220000_security_hardening.sql と同じ権限を付け直す）
-- =============================================================================

create or replace function public.detect_message_caution(p_body text)
returns public.message_caution
language sql
immutable
set search_path = ''
as $$
  select case
    when p_body ~* '(投資|副業|仮想通貨|暗号資産|ビットコイン|bitcoin|usdt|イーサリアム|バイナリー|資産運用|利回り|元本保証|必ず儲|絶対に?儲|儲かる|稼げる|送金|振り?込|入金|お金を貸|貸して(ほしい|欲しい|くれ|もらえ)|借金|ギフトカード|電子マネー|プリペイドカード|口座番号|手数料を(払|振))'
      then 'money'::public.message_caution
    when p_body ~* '(マイナンバー|個人番号|(免許証|保険証|パスポート|在留カード|身分証|住民票|キャッシュカード)\s*の?\s*(写真|画像|コピー|番号|裏)|(免許証|保険証|パスポート|在留カード|身分証|住民票|キャッシュカード)\s*を?\s*(送|見せ|撮|貼|アップ|ちょうだい|ください)|(認証|確認|ワンタイム|sms|ショートメール|届いた|送られてきた)\s*の?\s*(コード|番号|数字)|[46４６]\s*桁\s*の?\s*(数字|番号|コード)|パスワード|暗証番号|pin\s*コード|セキュリティ\s*コード|カード\s*番号)'
      then 'identity'::public.message_caution
    when p_body ~* '((パパ|ママ)\s*活(?![動躍])|(^|[^a-zａ-ｚ])[pｐ]活(?![動躍])|援助交際|援交|援助\s*(してくれ|してほし|して欲し|してもら|します|するよ|希望|ありで)|お手当(?!て)|お小遣い\s*[をは]?\s*(あげ(る|ます)|渡(す|します)|出(す|します)|ほしい|欲しい|くれ(ない|ませ|たら|るなら)|いくら)|割り?切(り|った)\s*[のでな]?\s*(関係|お?付き?合い|交際|会(う|い|え|お))|(^|[^ァ-ヶー])ホ\s*別|ホテル代は?\s*別|愛人\s*(契約|に(な|し)|募集|希望)|売春|買春)'
      then 'compensated'::public.message_caution
    when p_body ~* '(https?://|www\.|line\.me|lin\.ee|(line|ライン)\s*の?\s*id|(line|ライン)\s*を?\s*(交換|教え)|(line|ライン)\s*で\s*(話|はな|やり取り|やりとり|連絡|続き)|テレグラム|telegram|whatsapp|ワッツアップ|カカオ|kakao|wechat)'
      then 'external'::public.message_caution
    else null
  end;
$$;
comment on function public.detect_message_caution(text) is
  'メッセージの注意の種類を、言葉と URL の決まりで決める（設計判断 79・156・254）';

revoke all on function public.detect_message_caution(text) from public, anon, authenticated;
grant execute on function public.detect_message_caution(text) to service_role;

comment on column public.messages.caution is
  '送るときに DB が付ける注意（money：お金・投資の話、identity：番号・書類の聞き出し、compensated：対価を伴う交際の誘い、external：外部への誘導）。受け取った人の画面に注意を出す';

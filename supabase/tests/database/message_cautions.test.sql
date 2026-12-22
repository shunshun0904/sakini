-- メッセージの注意（設計判断 79）：送るときに DB が言葉と URL の決まりで付け、利用者は値を変えられない。
-- 運営が確かめていない注意は、運営への通知に数える（確かめた・非表示にしたものは数えない）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 見つけ方の決まり
select is(public.detect_message_caution('いい投資の話があります'), 'money'::public.message_caution, '投資の話は money');
select is(public.detect_message_caution('副業で月30万稼げるよ'), 'money'::public.message_caution, '副業・稼げる は money');
select is(public.detect_message_caution('お金を貸してほしいです'), 'money'::public.message_caution, 'お金の貸し借りは money');
select is(public.detect_message_caution('USDT で送金して'), 'money'::public.message_caution, '暗号資産の送金は money');
select is(public.detect_message_caution('LINEのIDを教えてください'), 'external'::public.message_caution, 'LINE の ID は external');
select is(public.detect_message_caution('ライン交換しませんか'), 'external'::public.message_caution, 'ラインの交換は external');
select is(public.detect_message_caution('ここを見て https://example.com'), 'external'::public.message_caution, 'URL は external');
select is(public.detect_message_caution('LINEで投資の話をしよう'), 'money'::public.message_caution, '両方あれば、お金の話を先に見る');
select is(public.detect_message_caution('週末は映画を見ました'), null, 'ふだんの話には付けない');
select is(public.detect_message_caution('LINEスタンプがかわいい'), null, 'LINE という言葉だけでは付けない');

-- 番号・書類の聞き出し（設計判断 156）
select is(public.detect_message_caution('マイナンバーを教えてもらえますか'), 'identity'::public.message_caution, 'マイナンバーは identity');
select is(public.detect_message_caution('免許証の写真を送ってください'), 'identity'::public.message_caution, '身分証の写真は identity');
select is(public.detect_message_caution('保険証を見せてもらえる？'), 'identity'::public.message_caution, '身分証を見せる は identity');
select is(public.detect_message_caution('SMSに届いた認証コードを教えて'), 'identity'::public.message_caution, '認証コードは identity');
select is(public.detect_message_caution('いま届いた6桁の数字を送ってくれる？'), 'identity'::public.message_caution, '6桁の数字は identity');
select is(public.detect_message_caution('アカウントのパスワードを教えて'), 'identity'::public.message_caution, 'パスワードは identity');
select is(public.detect_message_caution('LINEで免許証の写真を送って'), 'identity'::public.message_caution, '外部への誘導より、番号・書類の聞き出しを先に見る');
select is(public.detect_message_caution('マイナンバーで投資の口座を作ろう'), 'money'::public.message_caution, 'お金の話は、番号・書類の聞き出しより先に見る');
select is(public.detect_message_caution('この前、免許を取りに行きました'), null, '免許を取った話には付けない');
select is(public.detect_message_caution('パスポートを更新して旅行に行きます'), null, '身分証の更新の話には付けない');

-- 対価を伴う交際の誘い（設計判断 254）
select is(public.detect_message_caution(body), 'compensated'::public.message_caution, body || ' は compensated')
from (values
  ('パパ活って興味ありますか'), ('ママ活してます'), ('P活の子を探してる'), ('p活どう？'),
  ('援助交際しませんか'), ('援助してくれる人がいい'), ('お手当はいくらがいい？'),
  ('会ってくれたらお小遣いあげるよ'), ('お小遣いくれませんか'), ('割り切った関係でどう？'),
  ('割り切りで会える人'), ('ホ別でお願いします'), ('ホテル代別でどう'), ('愛人契約しない？')
) as t(body);
select is(public.detect_message_caution(body), null, body || ' には付けない')
from (values
  ('子どものころ、お小遣いをもらうのが楽しみでした'), ('傷のお手当てをしてもらいました'),
  ('仕事だと割り切って考えています'), ('災害の援助のボランティアをしています'),
  ('大人になってから水泳を始めました'), ('パパと公園に行きました'), ('推し活が趣味です'),
  ('SP活動をしていました'), ('朝活を始めました'), ('スマホ別に充電器を買いました'), ('ママ活躍してるね'), ('ホテルは別の所にしました')
) as t(body);
-- 丁寧な言い方（設計判断 257）
select is(public.detect_message_caution(body), 'compensated'::public.message_caution, body || ' は compensated')
from (values
  ('お小遣いをお渡しします'), ('会っていただけたら、お小遣いを少しお渡しできます'), ('お小遣いとして3万円お渡しいたします'),
  ('お小遣いをお支払いします'), ('お小遣いはご用意します'), ('お小遣いもご用意できますよ'), ('お小遣いを差し上げます'),
  ('お小遣いさしあげますよ'), ('お小遣いをお出しします'), ('お小遣いいただけますか'), ('お小遣いもらえませんか'), ('お小遣いください'),
  ('援助いたします'), ('援助させていただきます'), ('援助していただける方を探しています'), ('援助してください')
) as t(body);
select is(public.detect_message_caution(body), null, body || ' には付けない')
from (values
  ('姪にお小遣いをお渡ししたら喜んでいました'), ('お小遣いの範囲で楽しんでいます'), ('学生のころ、お小遣いはもらえましたか'),
  ('祖母からお小遣いをいただきました'), ('今月のお小遣いは本に使いました。お茶をご用意しますね'),
  ('ボランティアで援助させていただいた経験があります'), ('奨学金の援助を受けて進学しました'), ('お土産をお渡ししますね'), ('席をご用意します')
) as t(body);
select is(public.detect_message_caution('援助するから先に手数料を振り込んで'), 'money'::public.message_caution, '援助を装う詐欺は、お金を払わない注意（money）を先に出す');
select is(public.detect_message_caution('お手当の前に身分証の写真を送って'), 'identity'::public.message_caution, '番号・書類の聞き出しは、対価を伴う交際の誘いより先に見る');
select is(public.detect_message_caution('パパ活の話はLINEで話そう'), 'compensated'::public.message_caution, '対価を伴う交際の誘いは、外部への誘導より先に見る');

-- 送るときに付く
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('c0a10000-0000-0000-0000-000000000001', 'caution-a@example.com'),
  ('c0a10000-0000-0000-0000-000000000002', 'caution-b@example.com')
) as u(id, email);
update public.profiles p
set display_name = v.name, status = 'active', gender = v.gender::public.gender
from (values
  ('c0a10000-0000-0000-0000-000000000001', 'みさき', 'female'),
  ('c0a10000-0000-0000-0000-000000000002', 'りょう', 'male')
) as v(id, name, gender)
where p.user_id = v.id::uuid;
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
values ('c0a15e55-0000-0000-0000-000000000001', 'c0a10000-0000-0000-0000-000000000001',
        'c0a10000-0000-0000-0000-000000000002', 'mock', 'test', 'done');
insert into public.matches (id, user_a, user_b, session_id)
values ('c0a1a7c0-0000-0000-0000-000000000001', 'c0a10000-0000-0000-0000-000000000001',
        'c0a10000-0000-0000-0000-000000000002', 'c0a15e55-0000-0000-0000-000000000001');

-- このトランザクションの中だけ、ほかの注意のメッセージを確かめ済みにする（運営への通知の数を見るため）
insert into public.message_caution_reviews (message_id, decision)
select id, 'ok' from public.messages where caution is not null
on conflict do nothing;
delete from public.ops_alerts;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0a10000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$insert into public.messages (match_id, sender_id, body)
    values ('c0a1a7c0-0000-0000-0000-000000000001', 'c0a10000-0000-0000-0000-000000000001',
            '副業の話があるんだけど')$$,
  '注意の言葉があっても、送ることはできる'
);
select lives_ok(
  $$insert into public.messages (match_id, sender_id, body)
    values ('c0a1a7c0-0000-0000-0000-000000000001', 'c0a10000-0000-0000-0000-000000000001',
            'こんにちは')$$,
  'ふだんのメッセージも送れる'
);
select throws_ok(
  $$insert into public.messages (match_id, sender_id, body, caution)
    values ('c0a1a7c0-0000-0000-0000-000000000001', 'c0a10000-0000-0000-0000-000000000001', 'x', null)$$,
  '42501', null, '利用者は注意の値を指定できない'
);
select results_eq(
  $$select coalesce(caution::text, '-') from public.messages
    where match_id = 'c0a1a7c0-0000-0000-0000-000000000001' order by body$$,
  $$values ('-'), ('money')$$,
  '送るときに DB が注意を付け、当事者はその値を読める'
);
select throws_ok($$select * from public.message_caution_reviews$$, '42501', null, '利用者は運営の確認の記録を読めない');
reset role;

-- 運営への通知
select results_eq(
  $$select kind, item_count from public.claim_ops_alerts() where kind = 'message_caution'$$,
  $$values ('message_caution', 1)$$,
  '確かめていない注意のメッセージがあれば、運営に通知する'
);
delete from public.ops_alerts;
insert into public.message_caution_reviews (message_id, decision)
select id, 'ok' from public.messages
where match_id = 'c0a1a7c0-0000-0000-0000-000000000001' and caution is not null;
select is_empty(
  $$select kind from public.claim_ops_alerts() where kind = 'message_caution'$$,
  '運営が確かめたら、通知しない'
);

select * from finish();
rollback;

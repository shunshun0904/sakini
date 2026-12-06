-- =============================================================================
-- 挙動テスト用の架空の利用者の上限を84人から100人にする（設計判断 139 の続き。オーナーの依頼、2026-12-06）
--   評価（設計判断 218）の前に、本番で架空の利用者を16人（085〜100）足して100人にした。定期実行
--   （sakini-test-agents）は上限を渡さずに create_test_agent() を呼ぶので、既定の上限を100人にして、
--   消えた人を作り直すときも100人まで作るようにする。定期実行そのものは変えない
--   （事前登録の告知の前に cleanup_test_agents() で外した後に、また動き出さないように）。
--   中身は 20261127220000_test_agents.sql と同じで、上限の既定だけを変える
-- =============================================================================
create or replace function public.create_test_agent(p_limit integer default 100)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_def jsonb := private.test_agent_definitions();
  v_count integer;
  v_seq integer;
  v_id uuid := gen_random_uuid();
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_r double precision;
  v_gender text;
  v_seeking text;
  v_age integer;
  v_birth date;
  v_prefecture text;
  v_area text[];
  v_age_min integer;
  v_age_max integer;
  v_name text;
  v_answers jsonb := '{}'::jsonb;
  v_question jsonb;
  v_qid text;
  v_options text[];
  v_k integer;
  v_interest_labels text;
  v_intro text;
  v_basics text[];
  v_lines text[];
  v_partner text[];
  v_hard_constraints jsonb;
  v_style jsonb;
begin
  -- 同時に動いても数がずれないよう、作る処理を直列にする
  perform pg_advisory_xact_lock(hashtext('sakini-test-agents'));

  select count(*)::integer,
         coalesce(max(substring(email from '^success\+sakini-test-agent-([0-9]+)@')::integer), 0)
  into v_count, v_seq
  from auth.users
  where email like 'success+sakini-test-agent-%@simulator.amazonses.com';
  if v_count >= p_limit then
    return null;
  end if;
  v_seq := v_seq + 1;
  if v_seq > 999 then
    raise exception 'test agent number exceeds 999';
  end if;

  -- 性別：女性45%・男性50%・その他5%
  v_r := random();
  v_gender := case when v_r < 0.45 then 'female' when v_r < 0.95 then 'male' else 'other' end;
  -- 希望の性別：女性・男性は95%で異性、それ以外は3つから一様に
  if v_gender in ('female', 'male') and random() < 0.95 then
    v_seeking := case v_gender when 'female' then 'male' else 'female' end;
  else
    v_seeking := private.test_agent_pick(array['female', 'male', 'other']);
  end if;

  -- 年齢：20〜45歳を一様に（日本時間の今日で、ちょうどその年齢になる誕生日）
  v_age := 20 + floor(random() * 26)::integer;
  v_birth := (v_today - make_interval(years => v_age + 1))::date + 1
    + floor(random() * ((v_today - make_interval(years => v_age))::date
                        - (v_today - make_interval(years => v_age + 1))::date))::integer;
  -- お相手の年齢の幅：自分から下に3〜10歳、上に3〜10歳（18〜70に収める）
  v_age_min := greatest(18, v_age - (3 + floor(random() * 8)::integer));
  v_age_max := least(70, v_age + (3 + floor(random() * 8)::integer));

  -- 住む都道府県：47から一様に
  v_prefecture := private.test_agent_pick(
    array(select jsonb_object_keys(v_def->'prefectures') order by 1));
  -- お相手の居住地：住む県だけ10%・となりまで20%・同じ地方40%・全国30%
  v_r := random();
  if v_r < 0.1 then
    v_area := array[v_prefecture];
  elsif v_r < 0.3 then
    v_area := array[v_prefecture]
      || array(select jsonb_array_elements_text(v_def->'neighbors'->v_prefecture));
  elsif v_r < 0.7 then
    v_area := array(select jsonb_array_elements_text(v_def->'regions'->v_prefecture));
  else
    v_area := array(select jsonb_object_keys(v_def->'prefectures'));
  end if;
  v_area := array(select distinct c from unnest(v_area) c order by c);

  v_name := private.test_agent_pick(case v_gender
    when 'female' then array['はるか', 'みさき', 'あやか', 'ゆい', 'めい', 'ことね', 'ひなた', 'りこ',
      'なつみ', 'ちひろ', 'まどか', 'しおり', 'かな', 'えみ', 'ゆか', 'あかね', 'のぞみ', 'ゆり', 'みゆ',
      'さやか', 'ももこ', 'あすか', 'まい', 'りな', 'ほのか', 'ゆきの', '千尋', '美咲', '陽菜', '綾乃']
    when 'male' then array['はると', 'そうた', 'ゆうき', 'たくみ', 'けんた', 'りょう', 'しょう', 'だいき',
      'こうへい', 'ゆうと', 'たける', 'かずき', 'まさと', 'ひろき', 'なおき', 'りく', 'そら', 'あきら',
      'こうき', 'てつや', 'しんじ', 'たいが', 'れん', 'いつき', '大輔', '健太', '翔太', '拓也', '悠斗', '和也']
    else array['ひかる', 'あおい', 'まこと', 'つばさ', 'ゆう', 'かおる', 'しのぶ', 'なぎさ', 'みずき',
      'あさひ', 'るい', 'そう', 'ちあき', 'まひろ', 'はるき']
  end);

  -- 質問票の全設問に答える（組み合わせに効く設問のほかはランダム）
  for v_question in
    select q.question
    from jsonb_array_elements(v_def->'questionnaire'->'steps') s(step),
         jsonb_array_elements(s.step->'questions') q(question)
  loop
    v_qid := v_question->>'id';
    v_options := array(select o.option->>'value'
                       from jsonb_array_elements(coalesce(v_question->'options', '[]'::jsonb))
                            o(option));
    if v_qid = 'display_name' then
      v_answers := v_answers || jsonb_build_object(v_qid, v_name);
    elsif v_qid = 'gender' then
      v_answers := v_answers || jsonb_build_object(v_qid, v_gender);
    elsif v_qid = 'seeking_gender' then
      v_answers := v_answers || jsonb_build_object(v_qid, v_seeking);
    elsif v_qid = 'partner_age_range' then
      v_answers := v_answers
        || jsonb_build_object(v_qid, jsonb_build_object('min', v_age_min, 'max', v_age_max));
    elsif v_qid = 'partner_prefectures' then
      v_answers := v_answers || jsonb_build_object(v_qid, to_jsonb(v_area));
    elsif v_qid = 'self_intro' then
      null; -- 趣味が決まってから組み立てる
    elsif v_question->>'type' = 'single' then
      v_answers := v_answers || jsonb_build_object(v_qid, private.test_agent_pick(v_options));
    elsif v_question->>'type' = 'multi' then
      -- minSelected〜maxSelected の数を選ぶ（下限がない設問も、全設問に答えるため1つ以上）
      v_k := coalesce((v_question->>'minSelected')::integer, 1);
      v_k := v_k + floor(random() * (
        least(coalesce((v_question->>'maxSelected')::integer, cardinality(v_options)),
              cardinality(v_options)) - v_k + 1))::integer;
      v_answers := v_answers || jsonb_build_object(v_qid, to_jsonb(array(
        select value from (
          select value, ord from unnest(v_options) with ordinality as o(value, ord)
          order by random() limit v_k
        ) chosen order by ord)));
    elsif v_question->>'type' = 'boolean' then
      v_answers := v_answers || jsonb_build_object(v_qid, random() < 0.5);
    elsif v_question->>'type' = 'text' and not coalesce((v_question->>'required')::boolean, false)
          and v_qid in ('dealbreakers_note', 'values_note', 'avoid_topics') then
      -- 任意の自由記述は45%で文例から入れる
      if random() < 0.45 then
        v_answers := v_answers || jsonb_build_object(v_qid, private.test_agent_pick(case v_qid
          when 'dealbreakers_note' then array['時間を守れる方だとうれしいです。',
            'お酒の席が多すぎる方は少し苦手です。', '動物が好きな方だとうれしいです。',
            '連絡がこまめでなくても大丈夫です。', '将来は地元に戻りたいと考えています。',
            '金銭感覚が近い方だと安心です。']
          when 'values_note' then array['家族との時間を大切にしています。',
            '仕事も趣味も全力で楽しみたいです。', '季節の行事を一緒に楽しめたらうれしいです。',
            '健康のために毎日少し歩くようにしています。',
            '感謝の気持ちを言葉にすることを大切にしています。', 'お互いの一人の時間も大事にしたいです。']
          else array['政治の話', '前の恋愛の話', 'お金の話', '仕事の愚痴', '宗教の話', '年収の話']
        end));
      end if;
    elsif coalesce((v_question->>'required')::boolean, false) then
      -- 知らない必須の設問が増えたら止める（定義を書き出し直し、この関数を直す）
      raise exception 'unsupported question: %', v_qid;
    end if;
  end loop;

  -- 自己紹介：始め＋性格2〜3つ＋趣味＋趣味の結び＋望み＋締め（400字まで）
  select string_agg(private.test_agent_label('interests', i), '、' order by ord)
  into v_interest_labels
  from jsonb_array_elements_text(v_answers->'interests') with ordinality as x(i, ord);
  v_intro := private.test_agent_pick(array['はじめまして。', 'こんにちは！',
      '見つけてくださってありがとうございます。', 'プロフィールを見てくださって、ありがとうございます。',
      'はじめまして、よろしくお願いします。'])
    || (select string_agg(t, '') from (
          select t from unnest(array['人見知りですが、仲良くなるとよく話します。',
            '思い立ったらすぐ動くタイプです。', 'マイペースで、のんびりしているとよく言われます。',
            '几帳面で、予定を立てるのが好きです。', '細かいことは気にしない、おおらかな性格です。',
            '聞き上手だと言われることが多いです。', '負けず嫌いで、何事も全力で取り組みます。',
            '落ち込んでもすぐ立ち直る、前向きな性格です。', '心配性で、慎重に考えてから動きます。',
            '好奇心が強く、新しいことに挑戦するのが好きです。', '友人からは天然と言われます。',
            'ひとりの時間も大切にしたいタイプです。',
            'にぎやかな場所が好きで、友人と集まるのが楽しみです。',
            '涙もろくて、映画ですぐ泣いてしまいます。', '冗談を言って場を和ませるのが好きです。',
            '真面目すぎるとよく言われます。', '朝型で、早起きが得意です。',
            '夜型で、夜にゆっくり考えごとをするのが好きです。', '感情が顔に出やすいタイプです。',
            '計画より直感で動くことが多いです。', 'こだわりが強く、好きなことはとことん調べます。',
            '人の話を最後まで聞くように心がけています。', 'おおざっぱですが、約束は守ります。',
            '照れ屋で、褒められると困ってしまいます。', 'せっかちで、待つのが少し苦手です。',
            '面倒見がよく、頼られるとうれしくなります。',
            '物静かですが、好きな話になると止まりません。', '気分転換が上手で、切り替えが早いほうです。']) t
          order by random() limit 2 + floor(random() * 2)::integer) p)
    || v_interest_labels || 'が好きで、'
    || private.test_agent_pick(array['休みの日はよく楽しんでいます。', '最近は特にはまっています。',
      '一緒に楽しめる人がいたらうれしいです。', '詳しくはないですが、好きな気持ちは負けません。',
      'おすすめがあればぜひ教えてください。'])
    || private.test_agent_pick(array['一緒にいて自然体でいられる方と出会えたらうれしいです。',
      'お互いを尊重し合える関係が理想です。', '笑いのツボが合う方だとうれしいです。',
      'ゆっくり仲良くなれたらと思っています。', '休日に一緒に出かけられる方を探しています。',
      'まずは気軽にお話しできたらうれしいです。', '将来のことも話し合える方と出会いたいです。',
      '何でも話せる関係になれたらうれしいです。'])
    || private.test_agent_pick(array['よろしくお願いします。', 'どうぞよろしくお願いします！',
      '気軽に話しかけてください。', '']);
  v_answers := v_answers || jsonb_build_object('self_intro', left(v_intro, 400));

  -- auth.users（トークンの列を NULL にすると GoTrue の一覧の取得が壊れるため空文字にする）
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
    format('success+sakini-test-agent-%s@simulator.amazonses.com', lpad(v_seq::text, 3, '0')),
    '', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
    '', '', '', '', '', '', '', ''
  );

  -- profiles（auth.users のトリガーで作られた行を埋める）
  update public.profiles
  set display_name = v_name,
      gender = v_gender::public.gender,
      seeking_gender = v_seeking::public.gender,
      birth_date = v_birth,
      prefecture = v_prefecture,
      status = 'active',
      consented_at = now(),
      terms_version = v_def->>'terms_version',
      questionnaire_completed_at = now(),
      age_verified_at = now(),
      email_notifications = false,
      push_notifications = false,
      last_active_at = now()
  where user_id = v_id;

  insert into public.review_accounts (user_id, role) values (v_id, 'counterpart');

  insert into public.questionnaire_answers (user_id, question_id, answer)
  select v_id, key, value from jsonb_each(v_answers);

  -- 人物像（ワーカーの TemplatePersonaGenerator と同じ形）
  v_basics := array[
    private.test_agent_label('occupation', v_answers->>'occupation'),
    private.test_agent_label('marital_history', v_answers->>'marital_history'),
    '子ども：' || private.test_agent_label('has_children', v_answers->>'has_children'),
    'たばこ：' || private.test_agent_label('smoking', v_answers->>'smoking'),
    'お酒：' || private.test_agent_label('drinking', v_answers->>'drinking'),
    '休み：' || private.test_agent_label('holidays', v_answers->>'holidays')
  ];
  v_lines := array[
    v_name || 'さんの代わりに話すAIです。',
    '・' || array_to_string(array(select b from unnest(v_basics) b where b <> ''), '／'),
    '・趣味：' || v_interest_labels,
    '・自己紹介：「' || (v_answers->>'self_intro') || '」'
  ];
  v_lines := v_lines || ('・大切にしていること：' || (
    select string_agg(private.test_agent_label('life_priorities', i), '、' order by ord)
    from jsonb_array_elements_text(v_answers->'life_priorities') with ordinality as x(i, ord)));
  v_lines := v_lines || format(
    '・お金は「%s」、休日は「%s」、連絡は「%s」、家事は「%s」、仲良くなるペースは「%s」',
    private.test_agent_label('money_style', v_answers->>'money_style'),
    private.test_agent_label('weekend_style', v_answers->>'weekend_style'),
    private.test_agent_label('contact_frequency', v_answers->>'contact_frequency'),
    private.test_agent_label('housework', v_answers->>'housework'),
    private.test_agent_label('relationship_pace', v_answers->>'relationship_pace'));
  v_lines := v_lines || format('・結婚：%s／子ども：%s',
    private.test_agent_label('marriage_intent', v_answers->>'marriage_intent'),
    private.test_agent_label('wants_children', v_answers->>'wants_children'));
  if v_answers ? 'values_note' then
    v_lines := v_lines || ('・こだわり：' || (v_answers->>'values_note'));
  end if;
  v_partner := array[
    format('%s〜%s歳', v_age_min, v_age_max),
    private.test_agent_describe_prefectures(v_area),
    'たばこ：' || private.test_agent_label('partner_smoking', v_answers->>'partner_smoking')
  ];
  if (v_answers->'children_dealbreaker') = 'true'::jsonb then
    v_partner := v_partner || '子どもについての考えが合う人（譲れない）'::text;
  end if;
  v_lines := v_lines || ('・お相手の希望：' || array_to_string(v_partner, '、'));
  if v_answers ? 'dealbreakers_note' then
    v_lines := v_lines || ('・その他の譲れない条件：' || (v_answers->>'dealbreakers_note'));
  end if;

  v_hard_constraints := jsonb_build_object(
    'gender', v_gender,
    'seeking_gender', v_seeking,
    'age_range', v_answers->'partner_age_range',
    'prefectures', v_answers->'partner_prefectures',
    'smoking', v_answers->'smoking',
    'partner_smoking', v_answers->'partner_smoking',
    'wants_children', v_answers->'wants_children',
    'children_dealbreaker', coalesce((v_answers->'children_dealbreaker') = 'true'::jsonb, false),
    'dealbreakers_note', v_answers->'dealbreakers_note'
  );
  v_style := jsonb_build_object(
    'tone', v_answers->'tone',
    'message_length', v_answers->'message_length',
    'emoji', v_answers->'emoji',
    'humor', v_answers->'humor',
    'favorite_topics', coalesce(v_answers->'favorite_topics', '[]'::jsonb),
    'avoid_topics', v_answers->'avoid_topics',
    'interests', coalesce(v_answers->'interests', '[]'::jsonb),
    'values', jsonb_build_object(
      'life_priorities', coalesce(v_answers->'life_priorities', '[]'::jsonb),
      'money_style', v_answers->'money_style',
      'weekend_style', v_answers->'weekend_style',
      'contact_frequency', v_answers->'contact_frequency',
      'housework', v_answers->'housework',
      'relationship_pace', v_answers->'relationship_pace',
      'marriage_intent', v_answers->'marriage_intent'
    )
  );
  -- jsonb_build_object は SQL の NULL を JSON の null にする（ワーカーの None と同じ）
  perform public.create_persona_version(
    v_id, array_to_string(v_lines, E'\n'), v_hard_constraints, v_style, 'test-seed', '1');

  return v_id;
end;
$$;
comment on function public.create_test_agent(integer) is
  '挙動テスト用の架空の利用者を1人作る（上限は既定で100人。設計判断 139）。定期実行（pg_cron）から呼ぶ';
revoke all on function public.create_test_agent(integer) from public, anon, authenticated, service_role;

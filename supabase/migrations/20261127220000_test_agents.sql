-- =============================================================================
-- 挙動テスト用の架空の利用者（設計判断 139）
--   アプリの挙動を確かめるため、架空の利用者を DB の中で作る。Supabase の定期実行（pg_cron）で
--   日本時間の偶数時の5分（0:05, 2:05, …, 22:05）に1人ずつ、上限の84人（1日12人・1週間）まで作る。
--   LLM を使わないので、作る費用はかからない。
--   ・組み合わせに効く設定（性別・希望の性別・年齢・お相手の年齢の幅・地域）だけ現実に近づけ、
--     性格・趣味・価値観・話し方などは質問票の定義から完全にランダムに選ぶ
--   ・メールは Amazon SES のテスト用の宛先（success+sakini-test-agent-NNN@simulator.amazonses.com）。
--     届かず、バウンスの率にも数えない
--   ・review_accounts に counterpart で載せるので、本物の利用者の日次バッチ・さがす・人数の表示・
--     指標から外れる（設計判断 76）
--   ・事前登録の告知の前に、必ず public.cleanup_test_agents() で全員を消し、定期実行も外す
--     （手順は docs/deployment.md）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- pg_cron（Supabase の公式の手順：https://supabase.com/docs/guides/cron/install）
--   Supabase の pg_cron は GMT（UTC）で動く。日本時間の偶数時は UTC の奇数時になる
-- -----------------------------------------------------------------------------
create extension if not exists pg_cron with schema pg_catalog;

grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

-- -----------------------------------------------------------------------------
-- 作るときに使う定義。packages/shared から書き出したもの（質問票・都道府県・となり・地方・規約の版）。
--   packages/shared/test/test-agents.test.ts が、今の定義と同じかを確かめる
-- -----------------------------------------------------------------------------
create function private.test_agent_definitions()
returns jsonb
language sql
immutable
set search_path = ''
as $fn$
  select $definitions$
{
  "terms_version": "2026-11-29",
  "questionnaire": {
    "version": 1,
    "steps": [
      {
        "id": "basic",
        "title": "基本情報",
        "description": "あなたのことを教えてください。ニックネーム以外は、あなたのAIが話すときの材料になります。",
        "questions": [
          {
            "id": "display_name",
            "type": "text",
            "label": "ニックネーム",
            "help": "AIマッチングしたお相手に表示されます。本名や連絡先は入れないでください。",
            "required": true,
            "minLength": 1,
            "maxLength": 20,
            "profileField": "display_name"
          },
          {
            "id": "gender",
            "type": "single",
            "label": "あなたの性別",
            "required": true,
            "options": [
              {
                "value": "female",
                "label": "女性"
              },
              {
                "value": "male",
                "label": "男性"
              },
              {
                "value": "other",
                "label": "その他"
              }
            ],
            "profileField": "gender",
            "hardConstraint": true
          },
          {
            "id": "seeking_gender",
            "type": "single",
            "label": "お相手に希望する性別",
            "required": true,
            "options": [
              {
                "value": "female",
                "label": "女性"
              },
              {
                "value": "male",
                "label": "男性"
              },
              {
                "value": "other",
                "label": "その他"
              }
            ],
            "profileField": "seeking_gender",
            "hardConstraint": true
          },
          {
            "id": "occupation",
            "type": "single",
            "label": "お仕事",
            "required": true,
            "options": [
              {
                "value": "employee",
                "label": "会社員"
              },
              {
                "value": "public_servant",
                "label": "公務員"
              },
              {
                "value": "executive",
                "label": "経営者・役員"
              },
              {
                "value": "self_employed",
                "label": "自営業・フリーランス"
              },
              {
                "value": "professional",
                "label": "専門職（医療・法律・士業など）"
              },
              {
                "value": "student",
                "label": "学生"
              },
              {
                "value": "other",
                "label": "その他"
              }
            ]
          },
          {
            "id": "marital_history",
            "type": "single",
            "label": "結婚歴",
            "required": true,
            "options": [
              {
                "value": "never",
                "label": "未婚"
              },
              {
                "value": "divorced",
                "label": "離婚歴あり"
              },
              {
                "value": "widowed",
                "label": "死別"
              }
            ]
          },
          {
            "id": "has_children",
            "type": "single",
            "label": "お子さま",
            "required": true,
            "options": [
              {
                "value": "none",
                "label": "いない"
              },
              {
                "value": "living_together",
                "label": "いる（同居）"
              },
              {
                "value": "living_apart",
                "label": "いる（別居）"
              }
            ]
          },
          {
            "id": "smoking",
            "type": "single",
            "label": "たばこ",
            "required": true,
            "options": [
              {
                "value": "never",
                "label": "吸わない"
              },
              {
                "value": "sometimes",
                "label": "ときどき吸う"
              },
              {
                "value": "often",
                "label": "吸う"
              }
            ],
            "hardConstraint": true
          },
          {
            "id": "drinking",
            "type": "single",
            "label": "お酒",
            "required": true,
            "options": [
              {
                "value": "never",
                "label": "飲まない"
              },
              {
                "value": "sometimes",
                "label": "ときどき飲む"
              },
              {
                "value": "often",
                "label": "よく飲む"
              }
            ]
          },
          {
            "id": "holidays",
            "type": "single",
            "label": "お休みの日",
            "required": true,
            "options": [
              {
                "value": "weekends",
                "label": "土日"
              },
              {
                "value": "weekdays",
                "label": "平日"
              },
              {
                "value": "irregular",
                "label": "不定期"
              }
            ]
          },
          {
            "id": "interests",
            "type": "multi",
            "label": "趣味・好きなこと",
            "help": "5つまで選べます。3つ以上あると、お相手と共通の話題が見つかりやすくなります。",
            "required": true,
            "minSelected": 1,
            "maxSelected": 5,
            "options": [
              {
                "value": "outdoor",
                "label": "アウトドア"
              },
              {
                "value": "sports_watching",
                "label": "スポーツ観戦"
              },
              {
                "value": "fitness",
                "label": "運動・ジム"
              },
              {
                "value": "travel",
                "label": "旅行"
              },
              {
                "value": "gourmet",
                "label": "グルメ・カフェ"
              },
              {
                "value": "cooking",
                "label": "料理"
              },
              {
                "value": "movies",
                "label": "映画・ドラマ"
              },
              {
                "value": "music",
                "label": "音楽・ライブ"
              },
              {
                "value": "reading",
                "label": "読書"
              },
              {
                "value": "games",
                "label": "ゲーム"
              },
              {
                "value": "art",
                "label": "アート・美術館"
              },
              {
                "value": "photography",
                "label": "写真"
              },
              {
                "value": "anime_manga",
                "label": "アニメ・漫画"
              },
              {
                "value": "pets",
                "label": "ペット・動物"
              },
              {
                "value": "fashion",
                "label": "ファッション"
              },
              {
                "value": "alcohol",
                "label": "お酒"
              },
              {
                "value": "investing",
                "label": "投資・資産運用"
              },
              {
                "value": "volunteering",
                "label": "ボランティア"
              }
            ]
          },
          {
            "id": "self_intro",
            "type": "text",
            "label": "自己紹介",
            "help": "あなたのAIが、あなたらしく話すための材料になります。100文字以上あると、あなたのことがより伝わります。連絡先や勤務先は書かないでください。",
            "required": true,
            "minLength": 30,
            "maxLength": 400,
            "multiline": true,
            "placeholder": "例：都内でデザインの仕事をしています。休日はカフェ巡りや美術館に行くことが多いです。"
          }
        ]
      },
      {
        "id": "preferences",
        "title": "希望条件",
        "description": "お相手に希望することです。年齢・居住地・「譲れない」とした条件は、あなたのAIが話すお相手を選ぶときの絞り込みに使います。",
        "questions": [
          {
            "id": "partner_age_range",
            "type": "range",
            "label": "お相手の年齢",
            "required": true,
            "min": 18,
            "max": 70,
            "unit": "歳",
            "hardConstraint": true
          },
          {
            "id": "partner_prefectures",
            "type": "prefectures",
            "label": "お相手の居住地",
            "help": "お相手が住んでいる都道府県です。広げるほど、お相手の候補が増えます。",
            "required": true,
            "hardConstraint": true
          },
          {
            "id": "partner_smoking",
            "type": "single",
            "label": "お相手のたばこ",
            "required": true,
            "options": [
              {
                "value": "non_smoker_only",
                "label": "吸わない人がいい（譲れない）"
              },
              {
                "value": "prefer_non_smoker",
                "label": "吸わない人がいいが、こだわらない"
              },
              {
                "value": "any",
                "label": "気にしない"
              }
            ],
            "hardConstraint": true
          },
          {
            "id": "wants_children",
            "type": "single",
            "label": "将来、子どもは欲しいですか",
            "required": true,
            "options": [
              {
                "value": "yes",
                "label": "欲しい"
              },
              {
                "value": "no",
                "label": "欲しくない"
              },
              {
                "value": "undecided",
                "label": "わからない・相手と相談したい"
              }
            ],
            "hardConstraint": true
          },
          {
            "id": "children_dealbreaker",
            "type": "boolean",
            "label": "子どもについての考えが違う相手とは合わないと思いますか",
            "required": true,
            "trueLabel": "合わない（譲れない）",
            "falseLabel": "相手次第",
            "hardConstraint": true
          },
          {
            "id": "marriage_intent",
            "type": "single",
            "label": "結婚についての考え",
            "required": true,
            "options": [
              {
                "value": "asap",
                "label": "すぐにでも結婚したい"
              },
              {
                "value": "within_3_years",
                "label": "2〜3年以内に結婚したい"
              },
              {
                "value": "if_right_person",
                "label": "いい人がいれば結婚したい"
              },
              {
                "value": "undecided",
                "label": "まだわからない"
              }
            ]
          },
          {
            "id": "dealbreakers_note",
            "type": "text",
            "label": "その他、譲れない条件",
            "help": "AIが相性を判定するときに重視します（会話相手の絞り込みには使いません）。",
            "required": false,
            "maxLength": 200,
            "multiline": true
          }
        ]
      },
      {
        "id": "values",
        "title": "価値観",
        "description": "暮らし方や人との関わり方についての考えです。AIが相性を判定するときの材料になります。",
        "questions": [
          {
            "id": "life_priorities",
            "type": "multi",
            "label": "人生で大切にしていること",
            "help": "3つまで選べます。",
            "required": true,
            "minSelected": 1,
            "maxSelected": 3,
            "options": [
              {
                "value": "family",
                "label": "家族"
              },
              {
                "value": "work",
                "label": "仕事"
              },
              {
                "value": "hobbies",
                "label": "趣味"
              },
              {
                "value": "friends",
                "label": "友人"
              },
              {
                "value": "health",
                "label": "健康"
              },
              {
                "value": "money",
                "label": "お金"
              },
              {
                "value": "growth",
                "label": "学び・成長"
              },
              {
                "value": "community",
                "label": "地域・社会"
              }
            ]
          },
          {
            "id": "money_style",
            "type": "single",
            "label": "お金の使い方",
            "required": true,
            "options": [
              {
                "value": "saver",
                "label": "貯金をしっかりしたい"
              },
              {
                "value": "balanced",
                "label": "バランスよく"
              },
              {
                "value": "spender",
                "label": "使うときは使う"
              }
            ]
          },
          {
            "id": "weekend_style",
            "type": "single",
            "label": "休日の過ごし方",
            "required": true,
            "options": [
              {
                "value": "outdoor",
                "label": "外に出かけたい"
              },
              {
                "value": "indoor",
                "label": "家でゆっくりしたい"
              },
              {
                "value": "both",
                "label": "その日の気分で"
              }
            ]
          },
          {
            "id": "contact_frequency",
            "type": "single",
            "label": "お付き合いしている人との連絡",
            "required": true,
            "options": [
              {
                "value": "daily",
                "label": "毎日やりとりしたい"
              },
              {
                "value": "few_days",
                "label": "2〜3日に1回くらい"
              },
              {
                "value": "as_needed",
                "label": "用事があるときに"
              }
            ]
          },
          {
            "id": "housework",
            "type": "single",
            "label": "家事の分担",
            "required": true,
            "options": [
              {
                "value": "equal",
                "label": "半分ずつ分担したい"
              },
              {
                "value": "by_strength",
                "label": "得意な方がやればいい"
              },
              {
                "value": "discuss",
                "label": "話し合って決めたい"
              }
            ]
          },
          {
            "id": "relationship_pace",
            "type": "single",
            "label": "仲良くなるペース",
            "required": true,
            "options": [
              {
                "value": "slow",
                "label": "ゆっくり"
              },
              {
                "value": "normal",
                "label": "ふつう"
              },
              {
                "value": "fast",
                "label": "早め"
              }
            ]
          },
          {
            "id": "values_note",
            "type": "text",
            "label": "大切にしている考えや、こだわり",
            "help": "答えると、あなたのAIがあなたの価値観をふまえて話せるようになります。",
            "required": false,
            "maxLength": 300,
            "multiline": true
          }
        ]
      },
      {
        "id": "style",
        "title": "会話スタイル",
        "description": "あなたのAIの話し方を決めます。普段のメッセージの書き方に近いものを選んでください。",
        "questions": [
          {
            "id": "tone",
            "type": "single",
            "label": "口調",
            "required": true,
            "options": [
              {
                "value": "polite",
                "label": "丁寧語"
              },
              {
                "value": "casual",
                "label": "くだけた口調"
              },
              {
                "value": "adaptive",
                "label": "相手に合わせる"
              }
            ]
          },
          {
            "id": "message_length",
            "type": "single",
            "label": "メッセージの長さ",
            "required": true,
            "options": [
              {
                "value": "short",
                "label": "短め"
              },
              {
                "value": "medium",
                "label": "ふつう"
              },
              {
                "value": "long",
                "label": "長め"
              }
            ]
          },
          {
            "id": "emoji",
            "type": "single",
            "label": "絵文字",
            "required": true,
            "options": [
              {
                "value": "none",
                "label": "使わない"
              },
              {
                "value": "sometimes",
                "label": "ときどき使う"
              },
              {
                "value": "often",
                "label": "よく使う"
              }
            ]
          },
          {
            "id": "humor",
            "type": "single",
            "label": "冗談やユーモア",
            "required": true,
            "options": [
              {
                "value": "low",
                "label": "控えめ"
              },
              {
                "value": "medium",
                "label": "ほどほど"
              },
              {
                "value": "high",
                "label": "冗談が好き"
              }
            ]
          },
          {
            "id": "favorite_topics",
            "type": "multi",
            "label": "話したい話題",
            "help": "5つまで選べます。選ぶと、あなたのAIがお相手との会話で取り上げます。",
            "required": false,
            "maxSelected": 5,
            "options": [
              {
                "value": "work",
                "label": "仕事"
              },
              {
                "value": "hobbies",
                "label": "趣味"
              },
              {
                "value": "food",
                "label": "食べ物"
              },
              {
                "value": "travel",
                "label": "旅行"
              },
              {
                "value": "future",
                "label": "将来のこと"
              },
              {
                "value": "family",
                "label": "家族"
              },
              {
                "value": "entertainment",
                "label": "エンタメ"
              },
              {
                "value": "daily_life",
                "label": "日々の出来事"
              }
            ]
          },
          {
            "id": "avoid_topics",
            "type": "text",
            "label": "話したくない話題",
            "required": false,
            "maxLength": 200,
            "multiline": true
          }
        ]
      }
    ]
  },
  "prefectures": {
    "10": "群馬県",
    "11": "埼玉県",
    "12": "千葉県",
    "13": "東京都",
    "14": "神奈川県",
    "15": "新潟県",
    "16": "富山県",
    "17": "石川県",
    "18": "福井県",
    "19": "山梨県",
    "20": "長野県",
    "21": "岐阜県",
    "22": "静岡県",
    "23": "愛知県",
    "24": "三重県",
    "25": "滋賀県",
    "26": "京都府",
    "27": "大阪府",
    "28": "兵庫県",
    "29": "奈良県",
    "30": "和歌山県",
    "31": "鳥取県",
    "32": "島根県",
    "33": "岡山県",
    "34": "広島県",
    "35": "山口県",
    "36": "徳島県",
    "37": "香川県",
    "38": "愛媛県",
    "39": "高知県",
    "40": "福岡県",
    "41": "佐賀県",
    "42": "長崎県",
    "43": "熊本県",
    "44": "大分県",
    "45": "宮崎県",
    "46": "鹿児島県",
    "47": "沖縄県",
    "01": "北海道",
    "02": "青森県",
    "03": "岩手県",
    "04": "宮城県",
    "05": "秋田県",
    "06": "山形県",
    "07": "福島県",
    "08": "茨城県",
    "09": "栃木県"
  },
  "neighbors": {
    "10": [
      "07",
      "09",
      "11",
      "15",
      "20"
    ],
    "11": [
      "08",
      "09",
      "10",
      "12",
      "13",
      "19",
      "20"
    ],
    "12": [
      "08",
      "11",
      "13",
      "14"
    ],
    "13": [
      "11",
      "12",
      "14",
      "19"
    ],
    "14": [
      "12",
      "13",
      "19",
      "22"
    ],
    "15": [
      "06",
      "07",
      "10",
      "16",
      "20"
    ],
    "16": [
      "15",
      "17",
      "20",
      "21"
    ],
    "17": [
      "16",
      "18",
      "21"
    ],
    "18": [
      "17",
      "21",
      "25",
      "26"
    ],
    "19": [
      "11",
      "13",
      "14",
      "20",
      "22"
    ],
    "20": [
      "10",
      "11",
      "15",
      "16",
      "19",
      "21",
      "22",
      "23"
    ],
    "21": [
      "16",
      "17",
      "18",
      "20",
      "23",
      "24",
      "25"
    ],
    "22": [
      "14",
      "19",
      "20",
      "23"
    ],
    "23": [
      "20",
      "21",
      "22",
      "24"
    ],
    "24": [
      "21",
      "23",
      "25",
      "26",
      "29",
      "30"
    ],
    "25": [
      "18",
      "21",
      "24",
      "26"
    ],
    "26": [
      "18",
      "24",
      "25",
      "27",
      "28",
      "29"
    ],
    "27": [
      "26",
      "28",
      "29",
      "30"
    ],
    "28": [
      "26",
      "27",
      "31",
      "33",
      "36"
    ],
    "29": [
      "24",
      "26",
      "27",
      "30"
    ],
    "30": [
      "24",
      "27",
      "29"
    ],
    "31": [
      "28",
      "32",
      "33",
      "34"
    ],
    "32": [
      "31",
      "34",
      "35"
    ],
    "33": [
      "28",
      "31",
      "34",
      "37"
    ],
    "34": [
      "31",
      "32",
      "33",
      "35",
      "38"
    ],
    "35": [
      "32",
      "34",
      "40"
    ],
    "36": [
      "28",
      "37",
      "38",
      "39"
    ],
    "37": [
      "33",
      "36",
      "38"
    ],
    "38": [
      "34",
      "36",
      "37",
      "39"
    ],
    "39": [
      "36",
      "38"
    ],
    "40": [
      "35",
      "41",
      "43",
      "44"
    ],
    "41": [
      "40",
      "42"
    ],
    "42": [
      "41"
    ],
    "43": [
      "40",
      "44",
      "45",
      "46"
    ],
    "44": [
      "40",
      "43",
      "45"
    ],
    "45": [
      "43",
      "44",
      "46"
    ],
    "46": [
      "43",
      "45"
    ],
    "47": [],
    "01": [
      "02"
    ],
    "02": [
      "01",
      "03",
      "05"
    ],
    "03": [
      "02",
      "04",
      "05"
    ],
    "04": [
      "03",
      "05",
      "06",
      "07"
    ],
    "05": [
      "02",
      "03",
      "04",
      "06"
    ],
    "06": [
      "04",
      "05",
      "07",
      "15"
    ],
    "07": [
      "04",
      "06",
      "08",
      "09",
      "10",
      "15"
    ],
    "08": [
      "07",
      "09",
      "11",
      "12"
    ],
    "09": [
      "07",
      "08",
      "10",
      "11"
    ]
  },
  "regions": {
    "10": [
      "08",
      "09",
      "10",
      "11",
      "12",
      "13",
      "14"
    ],
    "11": [
      "08",
      "09",
      "10",
      "11",
      "12",
      "13",
      "14"
    ],
    "12": [
      "08",
      "09",
      "10",
      "11",
      "12",
      "13",
      "14"
    ],
    "13": [
      "08",
      "09",
      "10",
      "11",
      "12",
      "13",
      "14"
    ],
    "14": [
      "08",
      "09",
      "10",
      "11",
      "12",
      "13",
      "14"
    ],
    "15": [
      "15",
      "16",
      "17",
      "18",
      "19",
      "20",
      "21",
      "22",
      "23"
    ],
    "16": [
      "15",
      "16",
      "17",
      "18",
      "19",
      "20",
      "21",
      "22",
      "23"
    ],
    "17": [
      "15",
      "16",
      "17",
      "18",
      "19",
      "20",
      "21",
      "22",
      "23"
    ],
    "18": [
      "15",
      "16",
      "17",
      "18",
      "19",
      "20",
      "21",
      "22",
      "23"
    ],
    "19": [
      "15",
      "16",
      "17",
      "18",
      "19",
      "20",
      "21",
      "22",
      "23"
    ],
    "20": [
      "15",
      "16",
      "17",
      "18",
      "19",
      "20",
      "21",
      "22",
      "23"
    ],
    "21": [
      "15",
      "16",
      "17",
      "18",
      "19",
      "20",
      "21",
      "22",
      "23"
    ],
    "22": [
      "15",
      "16",
      "17",
      "18",
      "19",
      "20",
      "21",
      "22",
      "23"
    ],
    "23": [
      "15",
      "16",
      "17",
      "18",
      "19",
      "20",
      "21",
      "22",
      "23"
    ],
    "24": [
      "24",
      "25",
      "26",
      "27",
      "28",
      "29",
      "30"
    ],
    "25": [
      "24",
      "25",
      "26",
      "27",
      "28",
      "29",
      "30"
    ],
    "26": [
      "24",
      "25",
      "26",
      "27",
      "28",
      "29",
      "30"
    ],
    "27": [
      "24",
      "25",
      "26",
      "27",
      "28",
      "29",
      "30"
    ],
    "28": [
      "24",
      "25",
      "26",
      "27",
      "28",
      "29",
      "30"
    ],
    "29": [
      "24",
      "25",
      "26",
      "27",
      "28",
      "29",
      "30"
    ],
    "30": [
      "24",
      "25",
      "26",
      "27",
      "28",
      "29",
      "30"
    ],
    "31": [
      "31",
      "32",
      "33",
      "34",
      "35"
    ],
    "32": [
      "31",
      "32",
      "33",
      "34",
      "35"
    ],
    "33": [
      "31",
      "32",
      "33",
      "34",
      "35"
    ],
    "34": [
      "31",
      "32",
      "33",
      "34",
      "35"
    ],
    "35": [
      "31",
      "32",
      "33",
      "34",
      "35"
    ],
    "36": [
      "36",
      "37",
      "38",
      "39"
    ],
    "37": [
      "36",
      "37",
      "38",
      "39"
    ],
    "38": [
      "36",
      "37",
      "38",
      "39"
    ],
    "39": [
      "36",
      "37",
      "38",
      "39"
    ],
    "40": [
      "40",
      "41",
      "42",
      "43",
      "44",
      "45",
      "46",
      "47"
    ],
    "41": [
      "40",
      "41",
      "42",
      "43",
      "44",
      "45",
      "46",
      "47"
    ],
    "42": [
      "40",
      "41",
      "42",
      "43",
      "44",
      "45",
      "46",
      "47"
    ],
    "43": [
      "40",
      "41",
      "42",
      "43",
      "44",
      "45",
      "46",
      "47"
    ],
    "44": [
      "40",
      "41",
      "42",
      "43",
      "44",
      "45",
      "46",
      "47"
    ],
    "45": [
      "40",
      "41",
      "42",
      "43",
      "44",
      "45",
      "46",
      "47"
    ],
    "46": [
      "40",
      "41",
      "42",
      "43",
      "44",
      "45",
      "46",
      "47"
    ],
    "47": [
      "40",
      "41",
      "42",
      "43",
      "44",
      "45",
      "46",
      "47"
    ],
    "01": [
      "01"
    ],
    "02": [
      "02",
      "03",
      "04",
      "05",
      "06",
      "07"
    ],
    "03": [
      "02",
      "03",
      "04",
      "05",
      "06",
      "07"
    ],
    "04": [
      "02",
      "03",
      "04",
      "05",
      "06",
      "07"
    ],
    "05": [
      "02",
      "03",
      "04",
      "05",
      "06",
      "07"
    ],
    "06": [
      "02",
      "03",
      "04",
      "05",
      "06",
      "07"
    ],
    "07": [
      "02",
      "03",
      "04",
      "05",
      "06",
      "07"
    ],
    "08": [
      "08",
      "09",
      "10",
      "11",
      "12",
      "13",
      "14"
    ],
    "09": [
      "08",
      "09",
      "10",
      "11",
      "12",
      "13",
      "14"
    ]
  }
}
$definitions$::jsonb;
$fn$;
revoke all on function private.test_agent_definitions() from public;

-- 配列から1つを一様に選ぶ
create function private.test_agent_pick(p_items text[])
returns text
language sql
volatile
set search_path = ''
as $$
  select p_items[1 + floor(random() * cardinality(p_items))::integer];
$$;
revoke all on function private.test_agent_pick(text[]) from public;

-- 選択肢の値を表示の名前にする（ワーカーの option_label と同じ。知らない値はそのまま）
create function private.test_agent_label(p_question_id text, p_value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    (select o.option->>'label'
     from jsonb_array_elements(private.test_agent_definitions()->'questionnaire'->'steps') s(step),
          jsonb_array_elements(s.step->'questions') q(question),
          jsonb_array_elements(coalesce(q.question->'options', '[]'::jsonb)) o(option)
     where q.question->>'id' = p_question_id and o.option->>'value' = p_value
     limit 1),
    p_value
  );
$$;
revoke all on function private.test_agent_label(text, text) from public;

-- お相手の居住地の短い説明（ワーカーの describe_prefectures と同じ書き方）
create function private.test_agent_describe_prefectures(p_codes text[])
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_names jsonb := private.test_agent_definitions()->'prefectures';
  v_list text[];
begin
  select array_agg(v_names->>c order by c) into v_list
  from (select distinct c from unnest(p_codes) c where v_names ? c) x;
  v_list := coalesce(v_list, '{}');
  if cardinality(v_list) = (select count(*) from jsonb_object_keys(v_names)) then
    return '全国';
  end if;
  if cardinality(v_list) <= 6 then
    return array_to_string(v_list, '・');
  end if;
  return array_to_string(v_list[1:6], '・') || format(' ほか%s件', cardinality(v_list) - 6);
end;
$$;
revoke all on function private.test_agent_describe_prefectures(text[]) from public;

-- -----------------------------------------------------------------------------
-- 架空の利用者を1人作る。上限（既定は84人）に達していたら何もせず null を返す
-- -----------------------------------------------------------------------------
create function public.create_test_agent(p_limit integer default 84)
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
  '挙動テスト用の架空の利用者を1人作る（上限は既定で84人。設計判断 139）。定期実行（pg_cron）から呼ぶ';
revoke all on function public.create_test_agent(integer) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 架空の利用者を全員消し、定期実行も外す。消した人数を返す。
--   auth.users を消すと、profiles と、その利用者の行を持つ表（質問票・人物像・会話・提案・マッチ・
--   メッセージ・審査用の印など）は on delete cascade で消える。運営の記録（moderation_actions・
--   operator_audit_log）の対象者の列は on delete set null で、記録だけが残る
-- -----------------------------------------------------------------------------
create function public.cleanup_test_agents()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  perform pg_advisory_xact_lock(hashtext('sakini-test-agents'));

  if exists (select 1 from cron.job where jobname = 'sakini-test-agents') then
    perform cron.unschedule('sakini-test-agents');
  end if;

  with deleted as (
    delete from auth.users
    where email like 'success+sakini-test-agent-%@simulator.amazonses.com'
    returning 1
  )
  select count(*)::integer into v_deleted from deleted;
  return v_deleted;
end;
$$;
comment on function public.cleanup_test_agents() is
  '挙動テスト用の架空の利用者を全員消し、定期実行を外す（設計判断 139）。事前登録の告知の前に必ず呼ぶ';
revoke all on function public.cleanup_test_agents() from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 定期実行：日本時間の偶数時の5分（UTC の奇数時の5分）に1人ずつ
-- -----------------------------------------------------------------------------
select cron.schedule('sakini-test-agents', '5 1-23/2 * * *', 'select public.create_test_agent()');

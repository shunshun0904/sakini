-- 挙動テスト用の架空の利用者を作るときの定義（設計判断 139）を、今の質問票に合わせて作り直す。
-- 会話スタイルの段に、任意の設問「あなたのAIの答え方」（厳密さとノリの段階：きっちり・ふつう・ノリ重視）を
-- 足したため（オーナーの判断 2026-12-13。設計判断 226・230）。架空の利用者は、ほかの1つ選ぶ設問と同じく、
-- 3つの段階からランダムに選ぶ（public.create_test_agent は変えない）。
-- 本番に当てた 20261206110000_test_agent_self_intro_help.sql は書き換えない。
-- packages/shared/test/test-agents.test.ts が、このファイルの定義と今の定義が同じかを確かめる
create or replace function private.test_agent_definitions()
returns jsonb
language sql
immutable
set search_path = ''
as $fn$
  select $definitions$
{
  "terms_version": "2026-12-06",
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
            "help": "あなたのAIが、あなたらしく話すための材料になります。100文字以上あると、あなたのことがより伝わります。連絡先や、勤務先・学校の名前は書かないでください。",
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
            "help": "ここに住んでいる人を優先して紹介します。遠くても、ほかの相性がよければ紹介します。",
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
            "id": "strictness",
            "type": "single",
            "label": "あなたのAIの答え方",
            "help": "質問票に書いていないことを、お相手のAIに聞かれたときの答え方です。きっちり：「本人に聞いてみます」と答えます。ふつう：好みや気持ちは、あなたの答えから推して「たぶん〜」と答えます。ノリ重視：推して、楽しく話をふくらませます。どれを選んでも、経歴・住まい・家族などの事実は作りません。選ばないときは「ふつう」です。",
            "required": false,
            "options": [
              {
                "value": "strict",
                "label": "きっちり"
              },
              {
                "value": "balanced",
                "label": "ふつう"
              },
              {
                "value": "playful",
                "label": "ノリ重視"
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

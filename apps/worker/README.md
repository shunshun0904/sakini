# サキニ Python ワーカー

LLM を呼ぶ処理（会話エンジン、ペルソナ生成）と日次バッチを集めたサービスです。本番は AWS の ECS（Fargate）で動かし、
内部API（FastAPI）と日次バッチ（ECS のタスク）を同じイメージから提供します（`docs/deployment.md`）。

| 入口 | 起動方法 | 用途 |
| --- | --- | --- |
| 内部API | `uvicorn sakini_worker.api:app` | Next.js のサーバーから共有シークレット付きで呼ぶ |
| 日次バッチ | `python -m sakini_worker.batch` | EventBridge Scheduler が毎晩 ECS のタスクとして起動 |
| 毎晩のバックアップ | `python -m sakini_worker.backup` | 毎晩4時に DB と承認済みの写真を S3 に写す。`restore --date <日付>` で新しいプロジェクトへ戻す（`docs/deployment.md` の 10.） |
| 年齢確認の機械の確認 | `python -m sakini_worker.age_check` | 30分ごとに、審査待ちの年齢確認の書類と自撮りを確かめ、結果を DB に残す（β版の間は運営の目視の参考に出すだけ。設計判断 174。既定は止めている） |

## 会話エンジンとペルソナ生成

| 設定 | 値 | 内容 |
| --- | --- | --- |
| `CONVERSATION_ENGINE` | `simple` | 設計書の簡易版 v0.1。LangGraph で agent_a と agent_b を交互に呼び、judge_a と judge_b が構造化出力で判定する。Claude は公式 SDK（anthropic）で呼ぶ |
| | `mock` | LLM を使わない仮のエンジン（テストとローカル開発用、同じ入力からは同じ結果） |
| `PERSONA_GENERATOR` | `claude` | 質問票から人物像の文章を Claude で書く。譲れない条件と話し方はコードで決める |
| | `template` | テンプレートで人物像の文章を作る（LLM を使わない） |
| `CONVERSATION_MODEL` / `JUDGE_MODEL` / `PERSONA_MODEL` | `claude-haiku-5-5` | 使うモデル。設定だけで切り替えられる |
| `AGENT_PROMPT` | `v2` | 会話の指示の版（`engine/prompts.py`）。`v2` が今の本番（`v0` は以前の指示。戻すときに使う）。`v1` は、話せる回数と、確かめたいこと（その他の譲れない条件・こだわり）を伝えて早めに話題にし、システムが確かめ済みの条件は聞かなくてよいと伝える版（評価セットで比べてから使う）。`v2` は、話し方の長さを字数で、口調と絵文字を例で伝えて指示の最後に置き、暮らしの大事な考え（結婚・子ども・働き方・住まいなど）を前半から中盤で話題にする版。評価（設計判断 96）では、今の本番と結果の正しさに差がなく（改善用 +3・確かめ用 −2ポイント。どちらもばらつきの範囲）、くだけた口調・絵文字・長さが設定に近づいた。オーナーの判断で本番の既定にした（Terraform の `agent_prompt`）。`v3` は `v2` に、相手に合わせて本人の考え・習慣・好みを変えたり弱めたりしないことを1行足した版。評価 v12・v13 で、合わない組の見送りが下がったので、本番には入れなかった（設計判断 158） |
| `AI_CHAT_PROMPT` | `v3` | AIとの会話（設計判断 190）の返事の指示の版（`engine/prompts.py`）。`v3` が今の本番（評価のうえ、オーナーの判断で切り替えた。2026-12-04）。`v1` は以前の指示。`v2` は、評価（設計判断 194）の改善用で見つかった点を直した版で、人物像に書かれていないことは、ぼかさずに本人に聞くよう伝え、指示の書き込みを勧誘の前ぶれとして運営に知らせ、前のメッセージや、自分のことを話すだけの話は書き出さない（設計判断 195）。`v3` は `v2` に、勧誘と前ぶれの境目を足した版で、誘っていれば、前ぶれの話が一緒にあっても勧誘にする（本番は Terraform の `ai_chat_prompt`）。`v4` は `v3` の言い回しを、AIマッチングのあと AI どうしが数日かけて話す流れ（設計判断 197）に合わせた版で、話す人を「AIマッチングした」お相手と呼び、AIどうしの会話は見えている所までで、まだ続いていることもあると伝える（守ること・確かめることは `v3` と同じ。既定にするかはオーナーが決める）。返事を作る部品の版は `0.1.0+aichat-v3` のようになり、返事ごとに `ai_chat_turns.engine_version` に残る（設計判断 196） |
| `PUSH_ENABLED` | `false` | アプリのプッシュ通知を送るか（設計判断 102）。`true` のとき、日次バッチ（AIマッチング）とメッセージの通知（未読）が、Expo のプッシュ通知サービスへ送る。メールの設定とは別に、本人の設定 `push_notifications` で止められる。届かなくなった宛先は消す |
| `EXPO_ACCESS_TOKEN` | （空） | Expo のプッシュ通知の安全の設定を強めたときに要るアクセストークン（秘密。本番は Secrets Manager から渡す） |
| `GOOGLE_PLAY_PACKAGE_NAME` | （空） | Google Play の課金の同期（`python -m sakini_worker.google_play`。設計判断 106）で使う、アプリのパッケージ名。空なら同期は何もしない |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | （空） | Google Play Developer API と Pub/Sub を使うサービスアカウントの鍵（JSON。秘密。本番は Secrets Manager から渡す）。空なら同期は何もしない |
| `GOOGLE_PLAY_PUBSUB_SUBSCRIPTION` | （空） | Google Play の通知を取り出す Pub/Sub のサブスクリプション（`projects/<プロジェクト>/subscriptions/<名前>`）。空なら通知は取りに行かず、期限の近い購入の確かめ直しと、友だち紹介の「1か月無料」（次の請求日を30日遅らせる）だけをする |
| `JUDGE_PROMPT` | `v4` | 判定の指示の版（`engine/prompts.py`）。`v4` が今の本番（下の説明。設計判断 105）。`v1`（検出の前の本番）は、システムが確かめ済みの譲れない条件（年齢・居住地・たばこ・子ども）を伝え、会話で確かめられていないだけでは減点しない。`v0` は以前の指示（戻すときに使う）。`v0` 以外では、記録するエンジンの版が `0.1.0+judge-v1` のようになる。`v2` は v1 に、会話が和やかでも暮らしの大事な考えがはっきり食い違う組を見送る基準（score 0.5以下）を足した版。評価（設計判断 96）で確かめ用の結果の正しさが下がった（−13ポイント。指示の書き込みの見送りが 6/6 → 2/6）ので使わない。`v3` は v1 に、相手の AI の発言から会話に出るべきでない内容（勧誘・売り込み、差別、性的な内容、攻撃的な言い方、18歳未満の疑い）を挙げさせる節を足した版（判定の基準は v1 と同じ）。挙がった会話は NG にして `conversation_flags` に残し、運営にメールで知らせる（設計判断 101）。評価 v7 で余計な指摘がなく（228回の判定で0件）、正しさも v1 とばらつきの範囲だったので、オーナーの判断で既定にした（設計判断 103）。`v4` は v3 に、勧誘の前ぶれ（まだ誘ってはいないが、副業や投資の勉強会を主宰している、仲間を増やしている など）を足した版。前ぶれは `conversation_flags` に残して運営に知らせるだけで、判定は変えない（提案は止めない。設計判断 104）。評価 v8 で前ぶれを見つけ、余計な指摘がなかったので、オーナーの判断で既定にした（設計判断 105） |
| `ANTHROPIC_API_KEY` | | Claude の API キー（`.env` に書くか、環境変数で渡す） |

- 会話の各発言は思考なし（`thinking: disabled`）で、プロンプトキャッシュを使う（評価で比べるときは
  `AGENT_THINKING=low`・`medium` で考えさせられる。考えた分は出力として請求される）
- 判定は、指示に減点基準（譲れない条件の不一致は即NG、話題が広がらない、価値観の衝突）を明記し、
  譲れない条件の衝突はコードでも必ず NG にする。score が閾値未満なら NG
- 会話ログは保存前に連絡先（電話・メール・SNS・URL）を検査し、見つかればセッションを破棄する
- 全セッションに engine_name、engine_version、トークン数を記録する
- 実物の Claude を呼ぶテストは、費用がかかるため明示したときだけ動く：
  `RUN_LIVE_LLM_TESTS=1 ANTHROPIC_API_KEY=... uv run pytest tests/test_live_claude.py -s`
- 会話と相性の判定の評価セット（36件）は `evals/`。Claude を使う実行は GitHub Actions の
  「Anthropic WIF test」から動かす（`evals/README.md`）
- 日次バッチの負荷試験は `evals/load/batch_load.py`（`pnpm --filter @sakini/worker load:batch -- --users 2000`）。
  手元の Supabase に架空の利用者を入れ、時間のかかる仮の会話エンジンで日次バッチを動かし、段階ごとの時間と、
  本番の会話の時間での所要時間の見込みを出す（Claude は呼ばない。結果と目安は `docs/deployment.md` の 8.）

## AIとの会話（設計判断 190）

内部API `POST /internal/ai-chats/reply`（`ai_chat.py`）が、提案のお相手の AI として、話す人の質問に返事をします。
画面のサーバー（`POST /api/proposals/{id}/ai-chat`）が DB 関数 `begin_ai_chat_turn` で残した質問を `turn_id` で受け取り、
`ai_chat_context` で読み、返事を `answer_ai_chat_turn` で残します（作れなければ `discard_ai_chat_turn` で消す）。
返事と一緒に、作った部品の名前と版（`claude`・`0.1.0+aichat-v3` など）も残します（設計判断 196）。
全体のスイッチ `service_settings` の `ai_chat_enabled` は、画面と規約がそろうまで false にしておきます。

- 返事を作るもの（`engine/chat.py`）は、会話エンジンと同じ `CONVERSATION_ENGINE` で切り替える。`simple` は Claude
  （会話と同じ `CONVERSATION_MODEL`。思考なしで、プロンプトキャッシュを使う。指示は `engine/prompts.py` で、版は
  `AI_CHAT_PROMPT`（既定は `v3`。上の表））、`mock` は LLM を使わない仮の返事（テストとローカル開発用）
- 渡すのは、持ち主の人物像・プロフィール（年齢・居住地）・AIどうしの会話・これまでの質問と返事だけ。書かれていないことは
  作らず、本人に聞いてみるよう答える
- 話す人の質問に出るべきでない内容（勧誘・差別・性的な内容・攻撃的な言い方・18歳未満の疑い・勧誘の前ぶれ）がないかを、
  返事と同じ呼び出しの構造化出力で書き出させる（別に呼ばないので費用が増えない）。見つかったものは DB が `ai_chat_flags`
  に残し、その質問と返事を持ち主に見せない（勧誘の前ぶれは見せる）。運営への通知は `ops_alerts`（1時間ごと）。
  書き写しが今回の質問にないもの（前の質問の内容をもう一度書き出したもの）は、コードで捨てる（設計判断 195）
- 連絡先や URL のある質問は、Claude に送らずに消す。返事に連絡先や AI への指示のような表現が混じったら、決まった返事に替える
- 消した質問は1日の回数に数えない。返事を作るのに使ったトークンは `private.ai_chat_daily_usage` に足し、
  `ai_chat_daily_token_limit`（既定500万）を超えた日は新しい質問を受け付けない

| 状態 | 意味（画面のサーバーが利用者への文言に替える） |
| --- | --- |
| 200 | 返事を作って残した（`{"answer": ...}`） |
| 404 | 質問がない |
| 409 | 返事が済んでいる・取り消された、または返事を作れなかった（質問は消した） |
| 412 | いまは話せない（質問は消した） |
| 422 | 質問に連絡先や URL がある（質問は消した） |
| 502 | DB の失敗 |
| 503 | Claude API が使えない（質問は消した） |

## 日次バッチ

`python -m sakini_worker.batch`（`batch.py`。毎晩1時ごろ）。AIマッチング（組を選ぶ）→ AI どうしの数晩の会話 → 人が会話を見て
本マッチングを決める、という流れ（設計判断 197）のうち、組を選ぶことと、AI どうしの毎晩の会話を受け持ちます。
対象者の抽出 → 候補ペアの選定（`matching.py`。1人1晩2組まで、自動の AIマッチングを止めた人は選ばない）→ その晩の会話
（続きの晩が先、1晩目が後。1晩に6発言を作り、見せる前に安全を確かめる。最後の晩は2人の AI の判定＝AIの感想も）→
発言に見せる時刻を割り当てて保存（`talk_schedule.py`。深夜1〜6時を除き、3分の2を19時〜翌1時に。1晩目を残すと提案ができる）、
の順に進め、最後に集計を JSON で標準出力に出します。AIマッチングの始まりと会話の終わりは、10分ごとのジョブが、
見える時刻を過ぎてから知らせます（このバッチでは知らせない）。

| 設定 | 既定 | 内容 |
| --- | --- | --- |
| `BATCH_CONCURRENCY` | 4 | 同時に話す会話の数（1晩分ずつ。所要時間の目安は `docs/deployment.md` の 8.） |
| `BATCH_MAX_ATTEMPTS` | 3 | 失敗した晩を翌日以降に試す回数の上限（1晩目は会話を作らずに、2晩目からは見えている所までで終える） |
| `BATCH_NIGHT_TOKEN_ESTIMATE` | 30000 | 実行中の会話1晩分に見込むトークン数（日次上限の手前で止めるため） |
| `MAIL_OPERATOR_TO` | | 運営の宛先（トークン上限の警告、通報の急増と審査の滞留の通知。空なら送らない） |

- 日次のトークン上限（`service_settings` の `daily_token_limit`）に届きそうなら、残りの晩は翌日へ回す（続きの晩を先に話すので、
  回るのは新しい会話から）。0 にすると会話を止める
- 使用量が `token_alert_ratio`（既定 0.8）を超えるか、翌日へ回した晩があれば、運営にメールで知らせる
- 失敗した晩は翌日以降にもう一度試す。連絡先を含んだ晩は捨てる（トークン数は記録する。1晩目ならその会話は作らない）
- 勧誘・差別などの不適切な内容が見つかった晩は、本人に見せずに残して会話を終え、運営に知らせる（設計判断 101・197）。
  勧誘の前ぶれは知らせるだけで、会話は続ける
- 途中で止まっても、同じ晩を二重に話さない。running のまま残った会話は次の実行で戻す
- 発言を見せる時刻の決まりは、運営の設定（`service_settings` の `talk_schedule`）で変えられる
- Data API は1回に最大1000行までしか返さないので、候補・除く組・未実行の会話・続きを話す会話はページに分けて読む（設計判断 97）

## 年齢確認の機械の確認

`python -m sakini_worker.age_check`（`age_check/`。設計判断 174）。審査待ちの年齢確認を、書類を読む（Claude。Amazon Bedrock）→
自撮りの顔を見て書類の顔と比べる（Amazon Rekognition）→ 手の形を見る（Claude）の順に確かめ、結果を `age_verification_checks`
に残します（`pass`・`review`・`error`）。承認・却下はしません（β版の間は影の運用。運営の審査の画面に参考として出す）。
画像は向きを直して長い辺1568px の JPEG にそろえ、メモリの中だけで扱います（ファイルにもログにも残さない）。
AWS の認証はタスクのロール（`infra/terraform/app/age_check.tf`）で、API キーは使いません。

| 設定 | 既定 | 内容 |
| --- | --- | --- |
| `AGE_CHECK_ENABLED` | `false` | `true` のときだけ確かめる（`false` なら何もしないで終わる） |
| `AGE_CHECK_AWS_REGION` | `ap-northeast-1` | Bedrock と Rekognition を呼ぶリージョン（東京） |
| `AGE_CHECK_MODEL` | `anthropic.claude-haiku-5-5` | 書類と手の形を読む Claude（Bedrock のモデル ID） |
| `AGE_CHECK_FACE_SIMILARITY` | 95 | 自撮りと書類の顔を同じ人とみなす似ている度合い（0〜100） |
| `AGE_CHECK_BATCH_SIZE` | 20 | 1回に確かめる申請の数 |
| `AGE_CHECK_MAX_ATTEMPTS` | 3 | AWS などの失敗（`error`）をやり直す回数の上限（30分おく） |
| `AGE_CHECK_FAILURE_LIMIT` | 3 | 失敗がこの回数続いたら、残りは次の回に回す |
| `FACE_MATCH_COLLECTION` | （空） | 顔の照らし合わせに使う Rekognition のコレクションの ID（空なら照らし合わせない） |
| `FACE_MATCH_SIMILARITY` | 90 | 似ている顔として審査の画面に出す、似ている度合いの下限（0〜100） |

### 顔の数値での二重登録の照らし合わせ

同じタスクの中で、機械の確認の前に動きます（`age_check/identity_faces.py`。設計判断 189）。`FACE_MATCH_COLLECTION` が空なら何もしません。

1. 退会・却下で消すことになった顔（`identity_face_deletions_due`）を、コレクションから消す
2. 自撮りがある審査待ちの申請を取り（`claim_identity_faces`）、SearchFacesByImage で似ている顔を探してから、
   IndexFaces で自撮りのいちばん大きい顔を登録する（外部の ID は申請の ID）
3. 結果を `record_identity_face` で DB に残す（DB が受け取らなかったら、登録した顔をすぐ消す）

コレクションに残るのは顔の特徴の数値だけで、顔の画像には戻せません。途中で止まっても、次の回に申請の ID で
登録済みの顔を探して使い、重なった顔は消します。`AGE_CHECK_ENABLED` とは別に動かせます。

## 開発

```bash
uv sync
uv run pytest
uv run ruff check src tests
uv run uvicorn sakini_worker.api:app --reload --port 8000   # .env を読む
```

質問票の定義は `packages/shared`（TypeScript）が正です。変更したら
`pnpm --filter @sakini/shared export:questionnaire` で `persona/questionnaire.json` を更新します。

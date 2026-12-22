"""ワーカーの設定（環境変数から読む）。"""

from functools import lru_cache
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    supabase_url: str = Field(default="http://127.0.0.1:54321")
    supabase_secret_key: str = Field(default="")
    worker_shared_secret: str = Field(default="")
    request_timeout_seconds: float = Field(default=20.0)

    # 動かしている環境。production（AWS の ECS が APP_ENV=production を渡す）では、
    # 仮の会話エンジン（mock）とテンプレートの人物像（template）では起動しない
    app_env: str = Field(default="development")

    # 会話エンジン（mock / simple）とペルソナ生成（template / claude）。
    # 既定は開発とテスト用の仮の実装。本番は simple と claude（infra/terraform/app/ecs.tf）
    conversation_engine: str = Field(default="mock")
    persona_generator: str = Field(default="template")

    # Claude（simple エンジンと claude 生成で使う）。キーが空なら環境変数 ANTHROPIC_API_KEY を使う
    anthropic_api_key: str = Field(default="")
    conversation_model: str = Field(default="claude-haiku-5-5")
    judge_model: str = Field(default="claude-haiku-5-5")
    persona_model: str = Field(default="claude-haiku-5-5")
    # 判定の指示の版（engine/prompts.py）。v5 が今の本番：v4 の、会話に出るべきでない内容の
    # 説明のうち、18歳未満の疑いを話している本人の年齢だけにし、差別から本人の希望や考えを除いた版
    # （評価 v14 の誤った検出。設計判断 202）。短い発言での安全の確かめの評価で v4 の誤り6件が
    # なくなり、見逃しもなく、評価 v15 で正しさも下がらなかったので、オーナーの指示で既定にした
    # （設計判断 203）。v4 は v3（相手の AI の発言の、会話に出るべきでない内容を書き出し、見つかった
    # 会話は NG にして運営に知らせる。設計判断 101・103）に、勧誘の前ぶれ（運営に知らせるだけで
    # NG にしない。設計判断 104・105）を足した版で、v5 の前の本番（戻すときは JUDGE_PROMPT=v4）。
    # 前ぶれを知らせない指示は v3、検出の前は v1、さらに前は v0。v2 は評価で確かめ用が
    # 下がったので使わない
    judge_prompt: Literal["v0", "v1", "v2", "v3", "v4", "v5"] = Field(default="v5")
    # 会話の指示の版（engine/prompts.py）。v2 が今の本番（評価で正しさは同じで、話し方の設定が
    # 効くので、オーナーの判断で切り替えた。設計判断 96）。以前の指示に戻すときは AGENT_PROMPT=v0。
    # v1 は評価のうえ本番に入れなかった。v3 は v2 に、相手に合わせて本人の考えや習慣を変えないことを
    # 足した版（評価で合わない組の見送りが下がったので、本番に入れなかった。設計判断 158）
    agent_prompt: Literal["v0", "v1", "v2", "v3"] = Field(default="v2")
    # 会話の発言で考えるか（Haiku 5.5 の adaptive thinking と、考える量 effort）。既定の off は
    # 考えずに返す。本番は毎晩の日次バッチだけ high（Terraform の batch_agent_thinking で日次
    # バッチのタスクにだけ渡す。設計判断 219・222）。評価で、人物像にない事実を話した発言が
    # 17.6% から 9.7% に減り、費用は約1.1倍。2026-12-08〜10 の本番の xhigh は作り話が 1.6% まで
    # 減ったが、「本人に聞いてみます」の保留が増え、1晩の時間が約3倍・費用が約2.1倍になったので、
    # オーナーの判断で間をとった（2026-12-10）。ワーカーの常駐のサービス（サンプル会話）は off の
    # まま（画面がワーカーを待つのは60秒までで、考えると1晩にかかる時間が評価で high は約1.7倍、
    # xhigh は約3倍になった）。low・medium・xhigh・max は評価で比べるための設定（設計判断 218）で、
    # いちばん多く考える max は1晩が長すぎる（評価で1件 約15分）ので本番では使わない。考えた分は
    # 出力として請求され、毎晩のトークン上限にも数える（評価では、発言が短くなり入力が減った分で、
    # 1晩の合計はほぼ同じだった）。high・xhigh・max の発言はストリーミングで受けるので、
    # ANTHROPIC_TIMEOUT_SECONDS（60秒）は、応答の続きが届くまでの1回の待ち時間に効く（呼び出し
    # 全体の長さではない）
    agent_thinking: Literal["off", "low", "medium", "high", "xhigh", "max"] = Field(default="off")
    # 数日の会話（毎晩の日次バッチ。設計判断 197）の、日に分けた指示と知らせの版
    # （engine/prompts.py）。talk-v9 が今の本番。talk-v6 は字数の決まりを強めた版（目安の字数・
    # 返す前に数えて削る・毎回の長さの知らせ・その日の最後の発言の字数）。考える量を high にした
    # 本番（2026-12-13 から）で、設定の字数を超えた発言が晩ごとに 22〜32% あったため。評価 v39 で
    # 28%→13% に減ったので、talk-v5 から既定にした（オーナーの判断 2026-12-20）。talk-v7 は、
    # talk-v6 に、長さが短めの人だけ、話すことを1つにしぼって2文までにする決まりを足した版（短めの
    # 発言が v39 でも平均 2.3文・字数を超えた割合 38% と多く残ったため）。評価 v40〜v42 で、短めの
    # 発言の文の数の超えが 47%→17% に減り、作り話・結果の正しさは変わらなかったので、talk-v6 から
    # 既定にした（オーナーの判断 2026-12-20。設計判断 233）。talk-v8 は、talk-v7 に、
    # 「私らしくない」の希望（設計判断 251）を残した人だけ、口調・絵文字・質問の多さは設定より
    # 希望を優先する決まりを足した版（評価で比べるため。設計判断 258）。talk-v9 は、talk-v7 に、
    # 希望から読み取った口調・絵文字・質問の多さで、設定の行そのものを差し替える決まりを足した版
    # （評価 v44 で、talk-v8 は希望どおりに変わったのが10人中4人だったため）。評価 v45 で10人とも
    # 希望の向きに変わり、結果の正しさ・安全は変わらなかったので、talk-v7 から既定にした
    # （オーナーの判断 2026-12-23。設計判断 259）
    talk_prompt: Literal["talk-v5", "talk-v6", "talk-v7", "talk-v8", "talk-v9"] = Field(
        default="talk-v9"
    )
    # AIとの会話（設計判断 190）の返事の指示の版（engine/prompts.py）。v3 が今の本番（評価のうえ、
    # オーナーの判断で切り替えた。2026-12-04）。v1 は以前の指示。v2 は評価（設計判断 194）の
    # 改善用で見つかった点を直した版（書かれていないことは本人に聞くよう伝える・指示の書き込みを
    # 勧誘の前ぶれとして運営に知らせる・前のメッセージや自分のことを話すだけの話を書き出さない。
    # 設計判断 195）。v3 は v2 に、勧誘と前ぶれの境目を足した版（誘っていれば勧誘にする）
    ai_chat_prompt: Literal["v1", "v2", "v3", "v4"] = Field(default="v3")

    # 日次バッチ
    batch_concurrency: int = Field(default=4)  # 同時に走らせる会話の数
    batch_max_attempts: int = Field(default=3)  # 失敗した晩を翌日以降に試す回数の上限
    # Claude API が使えない失敗がこの回数続いたら、残りの会話を始めずに翌日へ回す（設計判断 86）
    batch_api_failure_limit: int = Field(default=3)
    # Claude API の1回の呼び出しの待ち時間（秒）と、自動のやり直しの回数（SDK の既定は10分と2回）
    anthropic_timeout_seconds: float = Field(default=60.0)
    anthropic_max_retries: int = Field(default=2)
    # 実行中の会話の1晩分に見込むトークン数（日次上限の手前で止めるために使う。1晩の6発言と
    # 安全の確かめ、最後の晩は2人の AI の判定を含む。設計判断 197）
    batch_night_token_estimate: int = Field(default=30000)
    # この時間を過ぎても running のままの会話は、前回のバッチが途中で止まったものとして戻す
    batch_stale_minutes: int = Field(default=60)
    # 質問票を直したのに、あなたのAIがまだ古い人を、会話の前に作り直す人数の上限（1晩）
    batch_persona_refresh_limit: int = Field(default=200)
    # さがす（設計判断 122）：1人あたりの一覧の候補の人数（0 で作らない）、選ばれた人1人に1晩で作る
    # 会話の上限、上限のために翌晩へ回した選んだ記録を、閉じるまでの日数
    batch_discover_size: int = Field(default=100)
    batch_pick_target_limit: int = Field(default=3)
    batch_pick_wait_days: int = Field(default=7)

    # 通知メール（Next.js と同じ設定。console はログに出すだけ）
    mail_transport: str = Field(default="console")
    mail_smtp_url: str = Field(default="smtp://127.0.0.1:54325")
    mail_from: str = Field(default="Sakini <no-reply@sakini.local>")
    mail_operator_to: str = Field(default="")  # 運営への警告（トークン上限など）の宛先
    # アプリのプッシュ通知（設計判断 102）。true のときだけ、Expo のプッシュ通知サービスへ送る。
    # EXPO_ACCESS_TOKEN は、Expo のプッシュ通知の安全の設定を強めたときに要る（秘密の値）
    push_enabled: bool = Field(default=False)
    expo_access_token: str = Field(default="")
    # iPhone への通知（Web のプッシュ通知。設計判断 252）に署名する鍵（P-256。32バイトの base64url。
    # 秘密の値。画面と同じ値）。空なら送らない
    vapid_private_key: str = Field(default="")
    # Google Play の課金の同期（設計判断 106。python -m sakini_worker.google_play）。パッケージ名と
    # サービスアカウントの鍵（JSON。秘密の値）がそろったときだけ動く。Pub/Sub のサブスクリプション
    # （projects/<プロジェクト>/subscriptions/<名前>）があれば、Google Play の通知も取りに行く
    google_play_package_name: str = Field(default="")
    google_play_service_account_json: str = Field(default="")
    google_play_pubsub_subscription: str = Field(default="")
    # エラー監視（Sentry）。DSN がなければ送らない
    sentry_dsn: str = Field(default="")
    sentry_environment: str = Field(default="development")
    # 日次バッチの予定（EventBridge Scheduler と同じ時刻。日本時間の crontab。毎晩1時。
    # 設計判断 197）。Sentry Crons で、起動しない・失敗を見張る
    batch_cron: str = Field(default="0 1 * * *")
    site_url: str = Field(default="http://localhost:3000")

    # 毎晩のバックアップ（設計判断 88。python -m sakini_worker.backup）。
    # DATABASE_URL は Supabase の DB の接続先（パスワード入り。本番は Secrets Manager から渡す）
    database_url: str = Field(default="")
    # 写しの置き場：s3://バケット（本番）か file:///フォルダ（開発と復旧の練習）
    backup_target: str = Field(default="")
    # S3 と同じ形の置き場（手元の Supabase Storage など）で試すときだけ入れる
    backup_s3_endpoint_url: str = Field(default="")
    # pg_dump と psql のコマンド（本番はイメージに入れた PostgreSQL 17 の版）
    backup_pg_dump: str = Field(default="pg_dump")
    backup_psql: str = Field(default="psql")
    # 予定（EventBridge Scheduler と同じ時刻。Sentry Crons で見張る）
    backup_cron: str = Field(default="0 4 * * *")

    # 年齢確認の機械の確認（設計判断 174。python -m sakini_worker.age_check）。β版の間は結果を残して
    # 運営の画面に出すだけで、承認・却下は運営が目視で決める（影の運用）。false の間は何もしない。
    # AWS の権限（Rekognition と Bedrock）は、この確認のタスクだけが持つ
    # （infra/terraform/app/age_check.tf）
    age_check_enabled: bool = Field(default=False)
    age_check_aws_region: str = Field(default="ap-northeast-1")
    # 書類の読み取りとポーズの見分けに使う Claude（Amazon Bedrock）。
    # 接頭辞（global. や jp.）を付けない ID は、東京の中だけで動く呼び方（In-region）
    age_check_model: str = Field(default="anthropic.claude-haiku-5-5")
    # 自撮りと書類の顔の似ている度合い（Rekognition の CompareFaces。0〜100）。
    # これ未満は運営の目視へ
    age_check_face_similarity: float = Field(default=95.0, ge=0, le=100)
    # 1回に確かめる申請の数と、確認そのものができなかった（error）申請をやり直す回数の上限
    age_check_batch_size: int = Field(default=20, ge=1)
    age_check_max_attempts: int = Field(default=3, ge=1)
    # AWS や Bedrock の失敗がこの回数続いたら、残りを次の回へ回す
    age_check_failure_limit: int = Field(default=3, ge=1)
    # 年齢確認の自撮りの顔の数値で、同じ人の二重登録を見つける（設計判断 189）。
    # Rekognition のコレクションの ID を入れると、機械の確認と同じタスクの中で動く
    # （空の間は何もしない。機械の確認とは別に動かせる。age_check.tf の enable_face_matching）。
    # 地域・件数・やり直しは機械の確認と同じ設定を使う
    face_match_collection: str = Field(default="")
    # 似ている顔として審査の画面に出す、似ている度合いの下限
    # （Rekognition の SearchFacesByImage。0〜100）
    face_match_similarity: float = Field(default=90.0, ge=0, le=100)

    @model_validator(mode="after")
    def _production_uses_real_implementations(self) -> "Settings":
        if self.app_env != "production":
            return self
        problems = []
        if self.conversation_engine == "mock":
            problems.append("CONVERSATION_ENGINE を simple にする（いまは mock）")
        if self.persona_generator == "template":
            problems.append("PERSONA_GENERATOR を claude にする（いまは template）")
        if self.mail_transport != "smtp":
            # console のままだと、メールを送らずに宛先と本文をログに出してしまう（設計判断 84）
            problems.append(f"MAIL_TRANSPORT を smtp にする（いまは {self.mail_transport}）")
        if problems:
            raise ValueError(
                "本番（APP_ENV=production）では仮の実装を使わない：" + "、".join(problems)
            )
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()

"""日次バッチ run_daily_matching の入口（Cloud Scheduler が毎晩 Cloud Run Jobs として起動する）。

  python -m sakini_worker.batch

M1 では対象者の数を数えるだけ（読み取りのみ）。
M3 で次の流れを実装する（設計書「マッチング処理フロー」）。
  1. 対象者を抽出（提供エリア内で、年齢確認済みの利用者）
  2. 候補ペアを選定（性別・年齢・地域・譲れない条件、ブロックと過去のペアを除外、1人K件まで）
  3. エージェント同士が会話（最大Tターン。日次のトークン上限に達したら翌日へ）
  4. 連絡先の検出で問題があればセッションを破棄
  5. 双方 OK なら提案を両者に作成し通知
途中で止まっても、完了済みのペアを二重実行しない（agent_sessions のペア一意制約と status で判定）。
"""

import logging
import sys

from sakini_worker.config import get_settings
from sakini_worker.repository import SupabaseRepository

logger = logging.getLogger("sakini_worker.batch")


def run_daily_matching() -> int:
    settings = get_settings()
    repo = SupabaseRepository(settings.supabase_url, settings.supabase_secret_key)
    try:
        targets = repo.count_matching_targets()
        plan = repo.get_plan_limits("free") or {}
        token_limit = repo.get_setting("daily_token_limit")
        logger.info(
            "run_daily_matching: targets=%s K=%s T=%s daily_token_limit=%s engine=%s",
            targets,
            plan.get("daily_sessions"),
            plan.get("max_turns"),
            token_limit,
            settings.conversation_engine,
        )
        logger.info("候補選定・会話・判定・提案の作成は M3 で実装します（現在は対象者の確認のみ）")
        return 0
    finally:
        repo.close()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    sys.exit(run_daily_matching())


if __name__ == "__main__":
    main()

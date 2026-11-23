"""質問票の定義（packages/shared の TypeScript が正。questionnaire.json はそこから書き出したもの）。

更新するときは `pnpm --filter @sakini/shared export:questionnaire` を実行する。
"""

import json
from functools import lru_cache
from importlib import resources
from typing import Any


@lru_cache
def load_questionnaire() -> dict[str, Any]:
    text = (
        resources.files("sakini_worker.persona").joinpath("questionnaire.json").read_text("utf-8")
    )
    return json.loads(text)


@lru_cache
def questions_by_id() -> dict[str, dict[str, Any]]:
    return {q["id"]: q for step in load_questionnaire()["steps"] for q in step["questions"]}


def required_question_ids() -> list[str]:
    return [qid for qid, q in questions_by_id().items() if q.get("required")]


def option_label(question_id: str, value: Any) -> str:
    """選択肢の値を表示ラベルにする（未知の値はそのまま返す）。"""
    question = questions_by_id().get(question_id)
    if not question or not isinstance(value, str):
        return str(value)
    for option in question.get("options", []):
        if option["value"] == value:
            return option["label"]
    return value


def option_labels(question_id: str, values: Any) -> list[str]:
    if not isinstance(values, list):
        return []
    return [option_label(question_id, v) for v in values]


def missing_required(answers: dict[str, Any]) -> list[str]:
    """必須設問のうち未回答のもの（空文字・空配列も未回答とみなす）。"""
    missing = []
    for qid in required_question_ids():
        value = answers.get(qid)
        if value is None or value == "" or value == []:
            missing.append(qid)
    return missing

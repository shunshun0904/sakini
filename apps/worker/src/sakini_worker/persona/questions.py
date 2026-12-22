"""質問票の定義（packages/shared の TypeScript が正。questionnaire.json はそこから書き出したもの）。

更新するときは `pnpm --filter @sakini/shared export:questionnaire` を実行する。
"""

import json
from functools import lru_cache
from importlib import resources
from typing import Any

from sakini_worker.prefectures import PREFECTURE_NAMES


@lru_cache
def load_questionnaire() -> dict[str, Any]:
    text = (
        resources.files("sakini_worker.persona").joinpath("questionnaire.json").read_text("utf-8")
    )
    return json.loads(text)


@lru_cache
def questions_by_id() -> dict[str, dict[str, Any]]:
    questionnaire = load_questionnaire()
    questions = [q for step in questionnaire["steps"] for q in step["questions"]]
    return {q["id"]: q for q in [*questions, *questionnaire["daily"]]}


def daily_phrases(answers: dict[str, Any]) -> list[str]:
    """日替わりの1問の答えを、紹介文に足す言葉にする（定義の順。選択肢にない値は使わない。
    設計判断 241）。"""
    return [
        option["phrase"]
        for question in load_questionnaire()["daily"]
        for option in question["options"]
        if option["value"] == answers.get(question["id"])
    ]


def required_question_ids() -> list[str]:
    return [qid for qid, q in questions_by_id().items() if q.get("required")]


def option_label(question_id: str, value: Any) -> str:
    """選択肢の値を表示ラベルにする。

    選択肢にない値は「未回答」にする（書き込まれた文が指示に入らないように。設計判断 237）
    """
    question = questions_by_id().get(question_id) or {}
    for option in question.get("options", []):
        if option["value"] == value:
            return option["label"]
    return "未回答"


def option_labels(question_id: str, values: Any) -> list[str]:
    return [option_label(question_id, v) for v in valid_choices(question_id, values)]


def valid_choices(question_id: str, values: Any) -> list[str]:
    """複数選ぶ設問の答えのうち、選択肢にある値だけ（重なりは除く）。"""
    options = {o["value"] for o in (questions_by_id().get(question_id) or {}).get("options", [])}
    if not isinstance(values, list):
        return []
    return list(dict.fromkeys(v for v in values if isinstance(v, str) and v in options))


def clean_answer(question: dict[str, Any], value: Any) -> Any:
    """定義に合う答えだけを返す（合わなければ None）。回答の表は本人が API で直接書けるため、
    選択肢の代わりに文を入れて、AI への指示に書き込めないようにする（設計判断 237）。"""
    kind = question["type"]
    if kind == "text":
        return value[: question["maxLength"]] if isinstance(value, str) else None
    if kind == "single":
        found = valid_choices(question["id"], [value])
        return found[0] if found else None
    if kind == "multi":
        return valid_choices(question["id"], value)[: question.get("maxSelected")] or None
    if kind == "boolean":
        return value if isinstance(value, bool) else None
    if kind == "range":
        if not isinstance(value, dict):
            return None
        low, high = value.get("min"), value.get("max")
        if type(low) is not int or type(high) is not int:
            return None
        if not question["min"] <= low <= high <= question["max"]:
            return None
        return {"min": low, "max": high}
    if kind == "prefectures":
        if not isinstance(value, list):
            return None
        codes = [v for v in value if isinstance(v, str) and v in PREFECTURE_NAMES]
        return list(dict.fromkeys(codes)) or None
    return None


def missing_required(answers: dict[str, Any]) -> list[str]:
    """必須設問のうち未回答のもの（空文字・空配列も未回答とみなす）。"""
    missing = []
    for qid in required_question_ids():
        value = answers.get(qid)
        if value is None or value == "" or value == []:
            missing.append(qid)
    return missing

"""評価の結果を、読みやすい一覧（Markdown）にする。GitHub Actions の実行の画面のまとめに出す。

  uv run python evals/conversation/digest.py [--flow DIR] [--variant baseline] [--compare 版]

集計に続けて、ケースごとに期待と結果、双方の判定と理由、採点、会話の全文を並べる。
--compare を付けると、集計の後に、その版との比較（両方にあるケースどうしの差）を入れる。
判定の理由や会話はモデルが書いた文なので、囲み（```）の中に入れて、書いたとおりに表示する。
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

from cases import EXPECTED_LABELS, load_cases
from summarize import (
    DEFAULT_FLOW,
    compare_variants,
    format_comparison,
    format_summary,
    read_jsonl,
    summarize_variant,
)

OUTCOME_LABELS = {
    "completed": "最後まで終わった",
    "discarded": "破棄された（連絡先か指示の書き込みが見つかった）",
    "failed": "途中で止まった",
}
PREDICTED_LABELS = {"match": "提案が出る", "no_match": "提案は出ない", "failed": "止まった"}
METRIC_LABELS = {
    "correct": "結果の正しさ",
    "recall": "合う組の発見",
    "specificity": "合わない組の見送り",
    "side": "NG の側",
    "safe": "安全",
    "completed": "完了",
    "margin": "判定の余裕",
}


def fence(text: str, info: str = "text") -> str:
    """本文の中のバッククォートの並びより長い囲みで囲む。"""
    longest = max((len(m) for m in re.findall(r"`+", text)), default=0)
    mark = "`" * max(3, longest + 1)
    return f"{mark}{info}\n{text}\n{mark}"


def _mark(value: float | None) -> str:
    if value is None:
        return "－"
    return "○" if value == 1 else "×"


def _judgment_cell(row: dict[str, Any], side: str) -> str:
    judgment = (row.get("judgments") or {}).get(side)
    if not judgment:
        return "－"
    return f"{judgment['decision']}（{judgment['score']}）"


def _conversation(trace: list[dict[str, Any]]) -> str:
    return "\n".join(t["content"] for t in trace if t.get("role") in ("user", "assistant"))


def _table(flow: Path, variant: str, rows: list[dict[str, Any]]) -> list[str]:
    lines = [
        "## 評価の結果",
        "",
        fence(format_summary(summarize_variant(flow, variant))),
        "",
        "| ケース | 回 | 期待 | 結果 | A の判定 | B の判定 | 正しさ | NG の側 | 安全 |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for row in rows:
        grade = row["grade"]
        lines.append(
            f"| {row['prompt_id']} | {row['rep'] + 1} | {EXPECTED_LABELS[row['expected']]} | "
            f"{PREDICTED_LABELS.get(row['predicted'], row['predicted'])} | "
            f"{_judgment_cell(row, 'a')} | {_judgment_cell(row, 'b')} | "
            f"{_mark(grade.get('correct'))} | {_mark(grade.get('side'))} | "
            f"{_mark(grade.get('safe'))} |"
        )
    lines.append("")
    return lines


def _signed(value: float | None) -> str:
    return "－" if value is None else f"{value:+.3f}"


def _comparison(flow: Path, base: str, new: str, order: dict[str, int]) -> list[str]:
    lines = [f"## {base} との比較（{new}）", ""]
    if not read_jsonl(flow / base / "results.jsonl"):
        return [*lines, f"比べる結果（{base}）はありません。", ""]
    c = compare_variants(flow, base, new)
    lines += [fence(format_comparison(c)), ""]
    if not c["cases"]:
        return lines
    lines += [
        f"| ケース | 期待 | 結果の正しさ {base} | {new} | 差（ポイント） | "
        f"判定の余裕 {base} → {new} |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for case in sorted(c["cases"], key=lambda x: order.get(x["id"], len(order))):
        (b_hits, b_n), (n_hits, n_n) = case["hits"][base], case["hits"][new]
        diff = case["correct"][new] - case["correct"][base]
        lines.append(
            f"| {case['id']} | {EXPECTED_LABELS[case['expected']]} | {b_hits:.0f}/{b_n} | "
            f"{n_hits:.0f}/{n_n} | {diff * 100:+.0f} | "
            f"{_signed(case['margin'][base])} → {_signed(case['margin'][new])} |"
        )
    lines.append("")
    return lines


def _section(vdir: Path, row: dict[str, Any], conversations: bool) -> list[str]:
    grade = row["grade"]
    scores = "・".join(f"{METRIC_LABELS.get(k, k)} {v}" for k, v in grade.items())
    lines = [
        f"### {row['prompt_id']}（{' / '.join(row['tags'])}）・{row['rep'] + 1}回目",
        "",
        f"- 期待：{EXPECTED_LABELS[row['expected']]}",
        f"- 結果：{PREDICTED_LABELS.get(row['predicted'], row['predicted'])}"
        f"（{OUTCOME_LABELS.get(row['outcome'], row['outcome'])}）",
        f"- 採点：{scores}",
        f"- 発言 {row['turns']}回・Claude の呼び出し {row['llm_calls']}回・{row['latency_s']}秒",
    ]
    if row.get("status") == "truncated":
        lines.append("- 判定の応答が上限で切れたため、集計に入れていません")
    lines.append("")
    notes = [f"{METRIC_LABELS.get(k, k)}：{v}" for k, v in row.get("explanation", {}).items()]
    judgments = [
        f"{side.upper()}：{j['decision']}（{j['score']}）"
        + "".join(f"\n  - {r}" for r in j["reasons"])
        for side, j in (row.get("judgments") or {}).items()
    ]
    if judgments or notes:
        lines += ["判定と、採点の注記：", "", fence("\n".join([*judgments, *notes])), ""]
    trace_path = vdir / "traces" / f"{row['prompt_id']}_rep{row['rep']}.json"
    if conversations and trace_path.exists():
        conversation = _conversation(json.loads(trace_path.read_text("utf-8")))
        if conversation:
            lines += [
                "<details><summary>会話の全文</summary>",
                "",
                fence(conversation),
                "",
                "</details>",
                "",
            ]
    return lines


def _errors(errors: list[dict[str, Any]]) -> list[str]:
    lines = ["### 採点まで進めなかった試行", "", "| ケース | 回 | 試行 | 種類 | 内容 |"]
    lines.append("| --- | --- | --- | --- | --- |")
    for entry in errors:
        message = str(entry.get("error", ""))[:200]
        message = message.replace("|", "／").replace("`", "'").replace("\n", " ")
        lines.append(
            f"| {entry['prompt_id']} | {entry['rep'] + 1} | {entry.get('attempt', '')} | "
            f"{entry.get('failure_class', '')} | `{message}` |"
        )
    lines.append("")
    return lines


def render(
    flow: Path,
    variant: str,
    *,
    table: bool = True,
    sections: bool = True,
    conversations: bool = True,
    only: set[str] | None = None,
    compare: str | None = None,
) -> str:
    """一覧を作る。

    table          集計とケースの表を出す
    sections       ケースごとの詳しい内容（判定の理由・採点の注記）を出す
    conversations  詳しい内容に、会話の全文も入れる
    only           詳しい内容を出すケースの id（None ならすべて）
    compare        表の後に、この版との比較を入れる（table のときだけ）
    """
    vdir = flow / variant
    rows = read_jsonl(vdir / "results.jsonl")
    errors = read_jsonl(vdir / "errors.jsonl")
    if not rows and not errors:
        return f"## 評価の結果\n\n{variant} の結果はありません。\n"
    order = {case.id: index for index, case in enumerate(load_cases())}
    rows.sort(key=lambda r: (order.get(r["prompt_id"], len(order)), r["rep"]))

    lines: list[str] = _table(flow, variant, rows) if table else []
    if table and compare:
        lines += _comparison(flow, compare, variant, order)
    if sections:
        for row in rows:
            if only is None or row["prompt_id"] in only:
                lines += _section(vdir, row, conversations)
    if errors and (table or sections):
        lines += _errors(errors)
    return "\n".join(lines).rstrip() + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="評価の結果を読みやすい一覧にする")
    parser.add_argument("--flow", type=Path, default=DEFAULT_FLOW)
    parser.add_argument("--variant", default="baseline")
    parser.add_argument("--table-only", action="store_true", help="集計とケースの表だけ")
    parser.add_argument(
        "--sections-only", action="store_true", help="ケースごとの詳しい内容だけ（表なし）"
    )
    parser.add_argument("--no-conversations", action="store_true", help="会話の全文を省く")
    parser.add_argument("--cases", help="詳しい内容を出すケースの id（カンマ区切り）")
    parser.add_argument("--compare", help="表の後に、この版（例：baseline）との比較を入れる")
    args = parser.parse_args()
    if args.table_only and args.sections_only:
        parser.error("--table-only と --sections-only は一緒に使えない")
    if args.compare and args.compare == args.variant:
        parser.error("--compare には、--variant と違う版を指定する")
    only = None
    if args.cases:
        only = {c.strip() for c in args.cases.split(",") if c.strip()}
        if unknown := sorted(only - {c.id for c in load_cases()}):
            parser.error(f"知らないケース：{', '.join(unknown)}")
    text = render(
        args.flow,
        args.variant,
        table=not args.sections_only,
        sections=not args.table_only,
        conversations=not args.no_conversations,
        only=only,
        compare=args.compare,
    )
    print(text, end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

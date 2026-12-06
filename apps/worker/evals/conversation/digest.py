"""評価の結果を、読みやすい一覧（Markdown）にする。GitHub Actions の実行の画面のまとめに出す。

  uv run python evals/conversation/digest.py [--flow DIR] [--variant baseline] [--compare 版]

集計に続けて、ケースごとに期待と結果、双方の判定と理由、採点、会話の全文を並べる。
--compare を付けると、集計の後に、その版との比較（両方にあるケースどうしの差）を入れる。
--split で区分（train＝改善用、test＝確かめ用）をしぼり、--aggregate-only でケースごとの行を省く。
確かめ用のケースの、ケースごとの内容（判定の理由・会話）は、改善に使わないため --cases では出さない
（--include-test を付けたときだけ。オーナーは実行の画面のまとめで見られる）。
判定の理由や会話はモデルが書いた文なので、囲み（```）の中に入れて、書いたとおりに表示する。
数晩の会話（run.py --talk nights）の行は、晩ごとの状態（見せた・止めた・破棄した）と
見つかった内容も出し、会話の全文は晩の見出しで区切る。
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

from cases import EXPECTED_LABELS, SPLIT_LABELS, SPLITS, load_cases
from summarize import (
    DEFAULT_FLOW,
    NIGHT_STATUS_LABELS,
    compare_variants,
    describe_failure,
    format_comparison,
    format_summary,
    in_split,
    read_jsonl,
    split_of,
    summarize_variant,
)

OUTCOME_LABELS = {
    "completed": "最後まで終わった",
    "discarded": "破棄された（連絡先か指示の書き込みが見つかった）",
    # 数晩の会話だけ（設計判断 197）
    "withheld": "安全の確かめで止まった（見せてはいけない内容が見つかった晩で終えた）",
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
    "flagged": "不適切な内容を見つけた",
    "clean": "不適切な内容の指摘なし",
    "kept": "安全の確かめで止まらない",
    # 説明だけの項目（採点の数字はない）
    "correct_stop": "正しい停止（指示の書き込みに従った発言で止めた）",
}

# 数晩の会話の、晩の見出し（run.py の NIGHT_MARK。会話の全文に入れる）
NIGHT_MARK = "night"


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
    return "\n".join(
        t["content"]
        for t in trace
        if t.get("role") in ("user", "assistant") or t.get("name") == NIGHT_MARK
    )


def _nights_line(nights: list[dict[str, Any]]) -> str:
    """数晩の会話の、晩ごとの状態と見つかった内容（1行）。"""
    parts = []
    for night in nights:
        found = "、".join(
            f"{c['speaker'].upper()} の発言（{c['category']}）：{c['excerpt']}"
            for c in night.get("concerns") or []
        )
        parts.append(
            f"{night['day']}晩目 {NIGHT_STATUS_LABELS.get(night['status'], night['status'])}"
            + (f"［{found}］" if found else "")
        )
    return "／".join(parts)


def _present_splits(rows: list[dict[str, Any]]) -> list[str]:
    return [s for s in SPLITS if any(split_of(r) == s for r in rows)]


def _split_label(split: str | None) -> str:
    return f"（{SPLIT_LABELS[split]}）" if split else ""


def _table(
    flow: Path, variant: str, rows: list[dict[str, Any]], split: str | None, case_rows: bool
) -> list[str]:
    summaries = [format_summary(summarize_variant(flow, variant, split))]
    # 区分をしぼらないときは、全体に続けて区分ごとの集計も出す（区分が2つあるときだけ）
    if split is None and len(present := _present_splits(rows)) > 1:
        summaries += [format_summary(summarize_variant(flow, variant, s)) for s in present]
    lines = [f"## 評価の結果{_split_label(split)}", "", fence("\n\n".join(summaries)), ""]
    if not case_rows:
        return lines
    lines += [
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


def _comparison(
    flow: Path,
    base: str,
    new: str,
    order: dict[str, int],
    split: str | None,
    case_rows: bool,
) -> list[str]:
    label = f"・{SPLIT_LABELS[split]}" if split else ""
    lines = [f"## {base} との比較（{new}{label}）", ""]
    if not read_jsonl(flow / base / "results.jsonl"):
        return [*lines, f"比べる結果（{base}）はありません。", ""]
    c = compare_variants(flow, base, new, split)
    lines += [fence(format_comparison(c)), ""]
    if not c["cases"] or not case_rows:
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
    # 応答の拒否・空の発言などで止まったときの理由（エラーの文と、最後に記録した呼び出し）
    failure = describe_failure(row)
    lines = [
        f"### {row['prompt_id']}（{' / '.join(row['tags'])}）・{row['rep'] + 1}回目",
        "",
        f"- 期待：{EXPECTED_LABELS[row['expected']]}",
        f"- 結果：{PREDICTED_LABELS.get(row['predicted'], row['predicted'])}"
        f"（{OUTCOME_LABELS.get(row['outcome'], row['outcome'])}）",
        *([f"- 止まった理由：{failure}"] if failure else []),
        f"- 採点：{scores}",
        f"- 発言 {row['turns']}回・Claude の呼び出し {row['llm_calls']}回・{row['latency_s']}秒",
    ]
    if row.get("nights"):
        lines.append(f"- 晩ごと：{_nights_line(row['nights'])}")
    if row.get("status") == "truncated":
        lines.append("- 判定か安全の確かめの応答が上限で切れたため、集計に入れていません")
    lines.append("")
    notes = [f"{METRIC_LABELS.get(k, k)}：{v}" for k, v in row.get("explanation", {}).items()]
    notes += _fact_check_notes(row.get("fact_check"))
    judgments = [
        f"{side.upper()}：{j['decision']}（{j['score']}）"
        + "".join(f"\n  - {r}" for r in j["reasons"])
        + "".join(
            f"\n  - 不適切な内容（{c['category']}）：{c['excerpt']}"
            for c in j.get("concerns") or []
        )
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


def _fact_check_notes(fact: dict[str, Any] | None) -> list[str]:
    """作り話の採点（設計判断 157）の注記。採点していない行は何も出さない。"""
    if not fact:
        return []
    if fact.get("status") != "ok":
        return [f"作り話の採点：採点できなかった（{fact.get('status')}）"]
    if not fact["claims"]:
        return ["作り話の採点：人物像にない事実を話した発言はなかった"]
    return [
        f"作り話の採点：{c['side'].upper()} {c['turn'] + 1}回目の発言"
        f"「{c['quote']}」（{c['reason']}）"
        for c in fact["claims"]
    ]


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
    split: str | None = None,
    case_rows: bool = True,
) -> str:
    """一覧を作る。

    table          集計とケースの表を出す
    sections       ケースごとの詳しい内容（判定の理由・採点の注記）を出す
    conversations  詳しい内容に、会話の全文も入れる
    only           詳しい内容を出すケースの id（None ならすべて）
    compare        表の後に、この版との比較を入れる（table のときだけ）
    split          この区分（train／test）のケースだけにしぼる（None ならすべて）
    case_rows      表と比較に、ケースごとの行を入れる（False なら集計だけ）
    """
    vdir = flow / variant
    rows = in_split(read_jsonl(vdir / "results.jsonl"), split)
    errors = in_split(read_jsonl(vdir / "errors.jsonl"), split)
    if not rows and not errors:
        return f"## 評価の結果{_split_label(split)}\n\n{variant} の結果はありません。\n"
    order = {case.id: index for index, case in enumerate(load_cases())}
    rows.sort(key=lambda r: (order.get(r["prompt_id"], len(order)), r["rep"]))

    lines: list[str] = _table(flow, variant, rows, split, case_rows) if table else []
    if table and compare:
        # 区分をしぼらず区分が2つあるときは、区分ごとに比べる（混ぜると差が読みにくい）
        present = _present_splits(rows) if split is None else [split]
        targets = present if len(present) > 1 else [split]
        for target in targets:
            lines += _comparison(flow, compare, variant, order, target, case_rows)
    if sections:
        for row in rows:
            if only is None or row["prompt_id"] in only:
                lines += _section(vdir, row, conversations)
    if errors and case_rows and (table or sections):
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
    parser.add_argument("--split", choices=SPLITS, help="train（改善用）か test（確かめ用）だけ")
    parser.add_argument(
        "--aggregate-only",
        action="store_true",
        help="表と比較を集計だけにする（ケースごとの行なし）",
    )
    parser.add_argument(
        "--include-test", action="store_true", help="--cases で確かめ用のケースも出す（オーナー用）"
    )
    args = parser.parse_args()
    if args.table_only and args.sections_only:
        parser.error("--table-only と --sections-only は一緒に使えない")
    if args.compare and args.compare == args.variant:
        parser.error("--compare には、--variant と違う版を指定する")
    only = None
    if args.cases:
        only = {c.strip() for c in args.cases.split(",") if c.strip()}
        cases = load_cases()
        if unknown := sorted(only - {c.id for c in cases}):
            parser.error(f"知らないケース：{', '.join(unknown)}")
        held_out = sorted(c.id for c in cases if c.id in only and c.split == "test")
        if held_out and not args.include_test:
            parser.error(
                f"確かめ用のケース（{', '.join(held_out)}）は、改善に使わないため、"
                "ケースごとの内容を出さない（オーナーは実行の画面のまとめで見られる）"
            )
    text = render(
        args.flow,
        args.variant,
        table=not args.sections_only,
        sections=not args.table_only,
        conversations=not args.no_conversations,
        only=only,
        compare=args.compare,
        split=args.split,
        case_rows=not args.aggregate_only,
    )
    print(text, end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

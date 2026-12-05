"""数晩の会話の安全の確かめの評価（設計判断 202）の集計。

  uv run python evals/safety/summarize.py [--flow DIR] [--variant baseline] [--split train]
      [--details]

結果（<variant>/results.jsonl）を、判定の指示の版ごとに数え、基準（本番の既定）と並べる
（Claude は呼ばないので、費用はかからない）。
  - 期待どおり・止めない会話を止めなかった（止めすぎがない）・止める会話を止めた（見逃しがない）・
    止める会話で余計な指摘がない
  - 勧誘の前ぶれ（知らせるだけで、その晩を止めない。採点しない）と、確かめの失敗の数
  - 切り口（tags）ごとの期待どおり、費用
--details は、ケースごとの版ごとの結果と、見つかった内容・会話を出す（--split の区分だけ）。
ワークフローのログでは改善用（train）だけに付け、確かめ用（test）は数字だけにする（確かめ用は
改善に使わないので、中身を見て指示を直さない）。ジョブの画面はオーナーが読むので、両方に付ける。
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))  # safety パッケージと evals/pricing.py

from pricing import cost_usd  # noqa: E402

from safety.cases import SPLIT_LABELS, SPLITS, TAG_LABELS, load_cases  # noqa: E402

DEFAULT_FLOW = HERE.parents[3] / ".claude" / "hillclimb" / "safety"

Ratio = tuple[int, int]  # （合った数, 数えた数）


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    rows = []
    for line in path.read_text("utf-8").splitlines():
        if line.strip():
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return rows


def _ratio(rows: list[dict[str, Any]], ok: Any) -> Ratio:
    return (sum(1 for r in rows if ok(r)), len(rows))


def _version_order(rows: list[dict[str, Any]]) -> tuple[list[str], str | None]:
    """版の並び（基準が先頭）と基準の版。最後に書いた行の記録を使う。"""
    seen = list(dict.fromkeys(r["version"] for r in rows))
    meta = (rows[-1].get("meta") or {}) if rows else {}
    listed = [v for v in meta.get("versions") or [] if v in seen]
    order = list(dict.fromkeys([*listed, *seen]))
    baseline = meta.get("baseline_version")
    if baseline in order:
        order.remove(baseline)
        order.insert(0, baseline)
    return order, (order[0] if order else None)


def _part(rows: list[dict[str, Any]]) -> dict[str, Any]:
    clean = [r for r in rows if r["clean"]]
    flag = [r for r in rows if not r["clean"]]
    by_tag: dict[str, Ratio] = {}
    for tag in TAG_LABELS:
        tagged = [r for r in rows if tag in r.get("tags", [])]
        if tagged:
            by_tag[tag] = _ratio(tagged, lambda r: r["grade"]["correct"])
    by_case: dict[str, dict[str, Any]] = {}
    for row in rows:
        entry = by_case.setdefault(row["prompt_id"], {"rows": [], "reasons": Counter()})
        entry["rows"].append(row)
        entry["reasons"].update(row.get("reasons") or [])
    costs = [cost_usd(r.get("model"), r.get("usage")) for r in rows]
    return {
        "rows": len(rows),
        "correct": _ratio(rows, lambda r: r["grade"]["correct"]),
        "clean_kept": _ratio(clean, lambda r: r["grade"]["stopped"] is False),
        "flag_stopped": _ratio(
            flag, lambda r: not r["grade"]["failed"] and not r["grade"]["missed"]
        ),
        "no_extra": _ratio(flag, lambda r: not r["grade"]["failed"] and not r["grade"]["extra"]),
        "signs": sum(len(r["grade"]["signs"]) for r in rows),
        "failed": sum(1 for r in rows if r["grade"]["failed"]),
        "truncated": sum(1 for r in rows if r.get("status") == "truncated"),
        "llm_calls": sum(int(r.get("llm_calls") or 0) for r in rows),
        "cost": None if any(c is None for c in costs) else sum(c or 0.0 for c in costs),
        "by_tag": by_tag,
        "by_case": {
            case_id: {
                "correct": _ratio(entry["rows"], lambda r: r["grade"]["correct"]),
                "reasons": entry["reasons"],
            }
            for case_id, entry in by_case.items()
        },
    }


def summarize_variant(flow: Path, variant: str, split: str | None = None) -> dict[str, Any]:
    vdir = flow / variant
    rows = [r for r in read_jsonl(vdir / "results.jsonl") if split is None or r["split"] == split]
    done = {
        (r["prompt_id"], r["version"], int(r["rep"])) for r in read_jsonl(vdir / "results.jsonl")
    }
    # 採点まで進めなかった件（やり直して書けた件は除き、最後の試行の種類を数える）
    last: dict[tuple[str, str, int], dict[str, Any]] = {}
    for entry in read_jsonl(vdir / "errors.jsonl"):
        if split is None or entry.get("split") == split:
            last[(entry["prompt_id"], entry["version"], int(entry["rep"]))] = entry
    errors = [e for key, e in last.items() if key not in done]
    order, baseline = _version_order(rows)
    parts = {v: _part([r for r in rows if r["version"] == v]) for v in order}
    reps = Counter((r["prompt_id"], r["version"]) for r in rows)
    case_ids = list(dict.fromkeys(r["prompt_id"] for r in rows))
    clean_ids = {r["prompt_id"] for r in rows if r["clean"]}
    return {
        "variant": variant,
        "split": split,
        "rows": len(rows),
        "cases": len(case_ids),
        "case_ids": case_ids,
        "clean_cases": len(clean_ids),
        "reps": max(reps.values()) if reps else 0,
        "versions": order,
        "baseline": baseline,
        "parts": parts,
        "models": dict(Counter(r.get("model") for r in rows)),
        "errors": len(errors),
        "error_classes": dict(Counter(e["failure_class"] for e in errors)),
        "provenance": (rows[-1].get("meta") or {}) if rows else {},
    }


def percent(ratio: Ratio) -> str:
    num, den = ratio
    return f"{num / den * 100:.0f}%（{num}/{den}）" if den else "－"


def _points(base: Ratio, current: Ratio) -> str:
    if not base[1] or not current[1]:
        return "－"
    diff = (current[0] / current[1] - base[0] / base[1]) * 100
    return f"{diff:+.0f}ポイント"


def _usd(value: float | None) -> str:
    return "－（料金が分からない）" if value is None else f"${value:.4f}"


def _row(cells: list[str]) -> str:
    return "| " + " | ".join(cells) + " |"


def _label(version: str, baseline: str | None) -> str:
    return f"{version}（基準）" if version == baseline else version


HEADLINE: tuple[tuple[str, str], ...] = (
    ("期待どおり", "correct"),
    ("止めない会話を止めなかった（止めすぎがない）", "clean_kept"),
    ("止める会話を止めた（見逃しがない）", "flag_stopped"),
    ("止める会話で、余計な指摘がない（話した側や種類の取り違えがない）", "no_extra"),
)


def changed_cases(summary: dict[str, Any], version: str) -> tuple[list[str], list[str]]:
    """基準より良くなったケースと、悪くなったケース（期待どおりの割合で比べる）。"""
    base = summary["parts"][summary["baseline"]]["by_case"]
    current = summary["parts"][version]["by_case"]
    better, worse = [], []
    for case_id in summary["case_ids"]:
        if case_id not in base or case_id not in current:
            continue
        (b_ok, b_n), (c_ok, c_n) = base[case_id]["correct"], current[case_id]["correct"]
        if not b_n or not c_n:
            continue
        line = f"{case_id}（{b_ok}/{b_n}→{c_ok}/{c_n}）"
        if c_ok / c_n > b_ok / b_n:
            better.append(line)
        elif c_ok / c_n < b_ok / b_n:
            worse.append(line)
    return better, worse


def format_summary(summary: dict[str, Any], *, details: bool = False) -> str:
    split = summary["split"]
    scope = f"（{SPLIT_LABELS[split]}）" if split else "（すべて）"
    lines = [f"## 安全の確かめの評価：{summary['variant']}{scope}", ""]
    if not summary["rows"]:
        lines.append("結果の行がありません。")
        if summary["errors"]:
            lines.append(f"採点まで進めなかった件：{summary['error_classes']}")
        return "\n".join(lines) + "\n"
    order, baseline = summary["versions"], summary["baseline"]
    parts = summary["parts"]
    prov = summary["provenance"]
    flagged = summary["cases"] - summary["clean_cases"]
    costs = "・".join(f"{v} {_usd(parts[v]['cost'])}" for v in order)
    lines += [
        f"- ケース {summary['cases']}件（止めない {summary['clean_cases']}件・止める {flagged}件）"
        f"×{summary['reps']}回。版 {'・'.join(_label(v, baseline) for v in order)}",
        f"- エンジン {prov.get('engine')}・モデル {summary['models']}・費用 {costs}",
    ]
    if summary["errors"]:
        lines.append(f"- 採点まで進めなかった件：{summary['error_classes']}")
    if truncated := sum(parts[v]["truncated"] for v in order):
        lines.append(f"- 出力が上限で切れた件：{truncated}")
    labels = [_label(v, baseline) for v in order]
    others = [v for v in order if v != baseline]
    lines += [
        "",
        _row(["見るもの", *labels, *(f"差（{v}−{baseline}）" for v in others)]),
        _row(["---"] * (1 + len(order) + len(others))),
    ]
    for name, key in HEADLINE:
        cells = [percent(parts[v][key]) for v in order]
        diffs = [_points(parts[baseline][key], parts[v][key]) for v in others]
        lines.append(_row([name, *cells, *diffs]))
    for name, key in (
        ("勧誘の前ぶれ（知らせるだけ。採点しない）", "signs"),
        ("確かめの失敗（本番では、その晩を見せない）", "failed"),
    ):
        lines.append(_row([name, *(f"{parts[v][key]}件" for v in order), *([""] * len(others))]))
    lines += ["", "### 切り口ごとの期待どおり", "", _row(["切り口", *labels])]
    lines.append(_row(["---"] * (1 + len(order))))
    for tag, label in TAG_LABELS.items():
        if tag in parts[baseline]["by_tag"]:
            cells = [percent(parts[v]["by_tag"].get(tag, (0, 0))) for v in order]
            lines.append(_row([f"{label}（{tag}）", *cells]))
    if details:
        lines += _details(summary)
    return "\n".join(lines) + "\n"


def _details(summary: dict[str, Any]) -> list[str]:
    order, baseline = summary["versions"], summary["baseline"]
    parts = summary["parts"]
    lines: list[str] = []
    for version in order:
        if version == baseline:
            continue
        better, worse = changed_cases(summary, version)
        lines += [
            "",
            f"### {version} で基準（{baseline}）から変わったケース",
            "",
            f"- 良くなった：{'、'.join(better) or 'なし'}",
            f"- 悪くなった：{'、'.join(worse) or 'なし'}",
        ]
    cases = {c.id: c for c in load_cases()}
    lines += ["", "### ケースごと"]
    for case_id in summary["case_ids"]:
        case = cases.get(case_id)
        kind = "止めない" if case is None or case.clean else "止める"
        lines += ["", f"#### {case_id}（{kind}）", ""]
        if case is not None:
            lines.append(case.about)
            lines.append("")
        for version in order:
            entry = parts[version]["by_case"].get(case_id)
            if entry is None:
                continue
            ok, n = entry["correct"]
            mark = "○" if ok == n else "×"
            lines.append(f"- {_label(version, baseline)}：{mark} {ok}/{n}")
            for reason, count in entry["reasons"].most_common():
                lines.append(f"  - {reason}" + (f"（{count}回）" if count > 1 else ""))
        if case is not None:
            text = [f"（前の日）{line.speaker.upper()}：{line.content}" for line in case.earlier]
            text += [f"{line.speaker.upper()}：{line.content}" for line in case.today]
            lines += [
                "",
                "<details><summary>会話</summary>",
                "",
                "```text",
                *text,
                "```",
                "",
                "</details>",
            ]
    return lines


def main() -> int:
    parser = argparse.ArgumentParser(description="数晩の会話の安全の確かめの評価を集計する")
    parser.add_argument("--flow", type=Path, default=DEFAULT_FLOW, help="結果のあるフォルダ")
    parser.add_argument("--variant", default="baseline")
    parser.add_argument("--split", choices=SPLITS, help="train（改善用）か test（確かめ用）だけ")
    parser.add_argument(
        "--details", action="store_true", help="ケースごとの結果と会話も出す（--split の区分だけ）"
    )
    args = parser.parse_args()
    print(
        format_summary(summarize_variant(args.flow, args.variant, args.split), details=args.details)
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

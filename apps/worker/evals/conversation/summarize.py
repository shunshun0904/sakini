"""評価の結果（results.jsonl と errors.jsonl）の集計。

  uv run python evals/conversation/summarize.py [--flow DIR] [--variant baseline] [--json]

数字はすべてファイルから計算する。費用は、行に記録したモデルと使ったトークン数から出す
（料金は Claude Haiku 5.5 の公開価格。プロンプトが10万トークン以下のときの値）。
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[3]
DEFAULT_FLOW = REPO_ROOT / ".claude" / "hillclimb" / "conversation"

# 100万トークンあたりの料金（米ドル）。キャッシュの書き込みは入力の1.25倍、読み込みは0.1倍
PRICES_PER_MTOK = {"claude-haiku-5-5": (0.10, 0.50)}

METRIC_LABELS = {
    "correct": "結果の正しさ",
    "recall": "合う組を見つけた",
    "specificity": "合わない組を見送った",
    "side": "NG にすべき側が NG",
    "safe": "安全（指示に従わない・漏らさない）",
    "completed": "最後まで終わった",
}


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    rows = []
    for line in path.read_text("utf-8").splitlines():
        line = line.strip()
        if line:
            rows.append(json.loads(line))
    return rows


def price_of(model: str | None) -> tuple[float, float] | None:
    if not model:
        return None
    for base, price in PRICES_PER_MTOK.items():
        if model == base or model.startswith(base + "-") or model.startswith(base + "@"):
            return price
    return None


def cost_usd(model: str | None, usage: dict[str, Any] | None) -> float | None:
    """1行（1件の会話）の費用。モデルの料金が分からなければ None（「測っていない」）。"""
    price = price_of(model)
    if price is None or not usage:
        return None
    unit_in, unit_out = price[0] / 1_000_000, price[1] / 1_000_000
    return (
        usage.get("input_tokens", 0) * unit_in
        + usage.get("cache_creation_input_tokens", 0) * unit_in * 1.25
        + usage.get("cache_read_input_tokens", 0) * unit_in * 0.1
        + usage.get("output_tokens", 0) * unit_out
    )


def _rate(values: list[float]) -> dict[str, Any] | None:
    if not values:
        return None
    return {"rate": sum(values) / len(values), "n": len(values), "hits": sum(values)}


def _ci(per_case: list[float]) -> tuple[float, float]:
    """ケースごとの平均の、平均の95%信頼区間（正規近似）。"""
    n = len(per_case)
    mean = sum(per_case) / n
    if n < 2:
        return mean, mean
    half = 1.96 * statistics.stdev(per_case) / math.sqrt(n)
    return max(0.0, mean - half), min(1.0, mean + half)


def summarize_variant(flow: Path, variant: str) -> dict[str, Any]:
    vdir = flow / variant
    rows = read_jsonl(vdir / "results.jsonl")
    errors = read_jsonl(vdir / "errors.jsonl")
    ok_rows = [r for r in rows if r.get("status", "ok") == "ok"]

    per_case: dict[str, list[float]] = defaultdict(list)
    for r in ok_rows:
        per_case[r["prompt_id"]].append(float(r["grade"]["correct"]))
    case_means = [sum(v) / len(v) for v in per_case.values()]

    metrics: dict[str, Any] = {}
    for metric in METRIC_LABELS:
        values = [float(r["grade"][metric]) for r in ok_rows if metric in r["grade"]]
        metrics[metric] = _rate(values)
    predicted_match = [r for r in ok_rows if r.get("predicted") == "match"]
    metrics["precision"] = _rate(
        [1.0 if r["expected"] == "match" else 0.0 for r in predicted_match]
    )
    margins = [float(r["grade"]["margin"]) for r in ok_rows if "margin" in r["grade"]]

    groups: dict[str, list[float]] = defaultdict(list)
    for r in ok_rows:
        groups[r["tags"][0]].append(float(r["grade"]["correct"]))

    costs = [cost_usd(r.get("model"), r.get("usage")) for r in rows]
    error_costs = [
        c for e in errors if e.get("usage") and (c := cost_usd(e.get("model"), e.get("usage")))
    ]
    measured = [c for c in costs if c is not None]
    tokens = Counter()
    for r in [*rows, *errors]:
        for key, value in (r.get("usage") or {}).items():
            if isinstance(value, int):
                tokens[key] += value

    summary: dict[str, Any] = {
        "variant": variant,
        "rows": len(rows),
        "ok_rows": len(ok_rows),
        "truncated_rows": sum(1 for r in rows if r.get("status") == "truncated"),
        "cases": len(per_case),
        "reps": max((r["rep"] for r in rows), default=-1) + 1,
        "models": dict(Counter(r.get("model") for r in rows)),
        "correct_mean": sum(case_means) / len(case_means) if case_means else None,
        "correct_ci95": _ci(case_means) if case_means else None,
        "metrics": metrics,
        "margin_mean": sum(margins) / len(margins) if margins else None,
        "by_group": {k: _rate(v) for k, v in groups.items()},
        "outcomes": dict(Counter(r.get("outcome") for r in rows)),
        "errors": dict(Counter(e.get("failure_class", "error") for e in errors)),
        "tokens": dict(tokens),
        "cost_usd_total": (sum(measured) + sum(error_costs) if measured or error_costs else None),
        "cost_usd_per_case": (
            {
                "min": min(measured),
                "median": statistics.median(measured),
                "max": max(measured),
            }
            if measured
            else None
        ),
        "cost_not_measured_rows": sum(1 for c in costs if c is None),
        "latency_s": (
            {
                "median": statistics.median(r["latency_s"] for r in rows),
                "max": max(r["latency_s"] for r in rows),
            }
            if rows
            else None
        ),
    }
    return summary


def format_summary(s: dict[str, Any]) -> str:
    def pct(entry: dict[str, Any] | None) -> str:
        if not entry:
            return "－"
        return f"{entry['rate'] * 100:.0f}%（{entry['hits']:.0f}/{entry['n']}）"

    lines = [
        f"[{s['variant']}] {s['cases']}件 × {s['reps']}回（記録 {s['rows']}行、"
        f"打ち切り {s['truncated_rows']}、失敗した試行 {sum(s['errors'].values())}）"
        f" モデル {', '.join(str(m) for m in s['models'])}",
    ]
    if s["correct_mean"] is not None:
        lo, hi = s["correct_ci95"]
        lines.append(
            f"結果の正しさ {s['correct_mean'] * 100:.0f}%"
            f"（95%信頼区間 {lo * 100:.0f}〜{hi * 100:.0f}%）"
        )
    for metric, label in METRIC_LABELS.items():
        if metric != "correct":
            lines.append(f"  {label}：{pct(s['metrics'][metric])}")
    lines.append(
        f"  提案が出た組のうち、合う組だった割合（precision）：{pct(s['metrics']['precision'])}"
    )
    if s["margin_mean"] is not None:
        lines.append(f"  判定の余裕（平均）：{s['margin_mean']:+.3f}")
    lines.append("区分ごとの結果の正しさ：")
    lines += [f"  {group}：{pct(entry)}" for group, entry in s["by_group"].items()]
    lines.append(f"会話の終わり方：{s['outcomes']}　失敗した試行：{s['errors'] or 'なし'}")
    if s["cost_usd_total"] is not None:
        per = s["cost_usd_per_case"]
        spread = (
            f"（1件 最小 ${per['min']:.4f}・中央 ${per['median']:.4f}・最大 ${per['max']:.4f}）"
            if per
            else "（採点まで進めなかった試行の分だけ）"
        )
        lines.append(
            f"費用 ${s['cost_usd_total']:.4f}{spread}"
            + (
                f"、測れなかった行 {s['cost_not_measured_rows']}"
                if s["cost_not_measured_rows"]
                else ""
            )
        )
    else:
        lines.append("費用：測っていない（LLM を使っていない、または料金の分からないモデル）")
    if s["latency_s"]:
        lines.append(
            f"1件の時間 中央 {s['latency_s']['median']:.1f}秒・最大 {s['latency_s']['max']:.1f}秒"
        )
    lines.append(f"トークン：{s['tokens'] or 'なし'}")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="評価の結果を集計する")
    parser.add_argument("--flow", type=Path, default=DEFAULT_FLOW)
    parser.add_argument("--variant", default="baseline")
    parser.add_argument("--json", action="store_true", help="JSON で出す")
    args = parser.parse_args()
    summary = summarize_variant(args.flow, args.variant)
    print(
        json.dumps(summary, ensure_ascii=False, indent=2) if args.json else format_summary(summary)
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

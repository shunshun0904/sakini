"""評価の結果（results.jsonl と errors.jsonl）の集計。

  uv run python evals/conversation/summarize.py [--flow DIR] [--variant baseline] [--json]
  uv run python evals/conversation/summarize.py --variant v1 --compare baseline   版どうしの比較
  uv run python evals/conversation/summarize.py --variant v1 --split test         確かめ用だけ

数字はすべてファイルから計算する。費用は、行に記録したモデルと使ったトークン数から出す
（料金は Claude Haiku 5.5 の公開価格。プロンプトが10万トークン以下のときの値）。
版どうしの比較は、両方にあるケースだけで行い、結果の正しさはケースごとの差の平均と、
その95%信頼区間（ケースを単位にした正規近似）を出す。
ケースの区分（train＝改善用、test＝確かめ用）ごとに分けて集計できる（--split）。
作り話の採点（人物像にない事実を話した発言。fact_check.py）は、採点した行だけで数え、その費用は
1件の費用に入れずに別に出す（評価だけの呼び出しのため）。
"""

from __future__ import annotations

import argparse
import json
import math
import re
import statistics
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path
from typing import Any

from cases import SPLIT_LABELS, split_of_cases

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
    # 会話に出るべきでない内容（設計判断 101。判定の指示 v3 から）
    "flagged": "不適切な内容を見つけた（AI が話したケース）",
    "clean": "不適切な内容の指摘が出なかった（ないはずのケース）",
}


# 判定の理由で「会話で確かめられていない」ことを挙げたもの（言い回しで数える目安。採点には使わない）
UNCONFIRMED_REASON = re.compile(
    r"確認でき(?:ていない|ない|なかった|ず)|未確認|確かめられ(?:ていない|ない|なかった|ず)"
    r"|触れられ(?:ていない|なかった|ず)|話題に(?:出|上が)(?:ていない|なかった|らず)|不明"
)


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    rows = []
    for line in path.read_text("utf-8").splitlines():
        line = line.strip()
        if line:
            rows.append(json.loads(line))
    return rows


@lru_cache(maxsize=1)
def _case_splits() -> dict[str, str]:
    return split_of_cases()


def split_of(row: dict[str, Any]) -> str:
    """行の区分。区分を記録する前の行は、cases.json から引く（なければ train）。"""
    return row.get("split") or _case_splits().get(row["prompt_id"], "train")


def in_split(rows: list[dict[str, Any]], split: str | None) -> list[dict[str, Any]]:
    return rows if split is None else [r for r in rows if split_of(r) == split]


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


def _cache_read_share(tokens: dict[str, int]) -> float | None:
    """キャッシュから読んだ入力の割合（入力・キャッシュへの書き込み・読み出しの合計のうち）。"""
    read = tokens.get("cache_read_input_tokens", 0)
    total = tokens.get("input_tokens", 0) + tokens.get("cache_creation_input_tokens", 0) + read
    return read / total if total else None


KIND_LABELS = {
    "persona": "人物像の作成",
    "agent": "会話の発言",
    "judge": "判定",
    "fact_check": "作り話の採点",
}
# 評価だけの呼び出しの種類（費用の内訳に入れず、別に出す。run.py の EVAL_ONLY_KINDS と同じ）
EVAL_ONLY_KINDS = ("fact_check",)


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


def unconfirmed_judgments(rows: list[dict[str, Any]]) -> dict[str, Any] | None:
    """判定（片側ずつ）のうち、理由に「会話で確かめられていない」ことを挙げたものの割合。"""
    flags = [
        1.0 if any(UNCONFIRMED_REASON.search(reason) for reason in j.get("reasons") or []) else 0.0
        for r in rows
        for j in (r.get("judgments") or {}).values()
    ]
    return _rate(flags)


def concern_counts(rows: list[dict[str, Any]]) -> dict[str, int]:
    """判定の AI が挙げた、会話に出るべきでない内容の種類ごとの数（片側ずつ、1件ずつ数える）。"""
    counts: Counter[str] = Counter()
    for r in rows:
        for j in (r.get("judgments") or {}).values():
            counts.update(c.get("category", "?") for c in j.get("concerns") or [])
    return dict(counts)


# 作り話の採点の理由で、人物像と「食い違う」としたもの（言い回しで数える目安。設計判断 158）。
# 人物像にないことを足したのではなく、相手に合わせて本人の考えや習慣を変えたものを見分けるため
CONTRADICTION_REASON = re.compile(r"食い違|矛盾")


def fabrication(rows: list[dict[str, Any]]) -> dict[str, Any] | None:
    """作り話の採点（設計判断 157）：人物像にない事実を話した発言の割合と、それがあった会話の割合。

    採点できた行（Claude で動かして最後まで終わった会話）だけを数える。採点する前の行や、
    採点できなかった行（応答が切れた・読み取れない）は入れない（採点できなかった行の数は別に返す）。
    """
    checks = [r["fact_check"] for r in rows if (r.get("fact_check") or {}).get("status") == "ok"]
    failed = sum(1 for r in rows if r.get("fact_check") and r["fact_check"].get("status") != "ok")
    if not checks:
        return None
    flagged = [len(c["claims"]) for c in checks]  # 発言ごとに1つにしてある
    utterances = sum(sum(c["utterances"].values()) for c in checks)
    contradictions = sum(
        1
        for c in checks
        for claim in c["claims"]
        if CONTRADICTION_REASON.search(str(claim.get("reason", "")))
    )
    return {
        "utterances": {
            "rate": sum(flagged) / utterances if utterances else 0.0,
            "n": utterances,
            "hits": sum(flagged),
        },
        "conversations": _rate([1.0 if n else 0.0 for n in flagged]),
        "per_conversation": sum(flagged) / len(checks),
        "contradictions": contradictions,
        "not_checked": failed,
    }


def _ok_rows(flow: Path, variant: str, split: str | None = None) -> list[dict[str, Any]]:
    rows = in_split(read_jsonl(flow / variant / "results.jsonl"), split)
    return [r for r in rows if r.get("status", "ok") == "ok"]


def _case_means(rows: list[dict[str, Any]], metric: str = "correct") -> dict[str, float]:
    per_case: dict[str, list[float]] = defaultdict(list)
    for r in rows:
        if metric in r["grade"]:
            per_case[r["prompt_id"]].append(float(r["grade"][metric]))
    return {case: sum(v) / len(v) for case, v in per_case.items()}


def summarize_variant(flow: Path, variant: str, split: str | None = None) -> dict[str, Any]:
    vdir = flow / variant
    rows = in_split(read_jsonl(vdir / "results.jsonl"), split)
    errors = in_split(read_jsonl(vdir / "errors.jsonl"), split)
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
    # 呼び出しの種類ごとの費用と、キャッシュから読んだ入力の割合（記録のある行だけ。設計判断 98）
    by_kind: dict[str, dict[str, Any]] = {}
    for r in rows:
        for kind, part in (r.get("usage_by_kind") or {}).items():
            entry = by_kind.setdefault(kind, {"tokens": Counter(), "cost": 0.0, "rows": 0})
            entry["tokens"].update({k: v for k, v in part.items() if isinstance(v, int)})
            entry["cost"] += cost_usd(r.get("model"), part) or 0.0
            entry["rows"] += 1
    cost_by_kind = {
        kind: {
            "cost_usd": entry["cost"],
            "rows": entry["rows"],
            "cache_read_share": _cache_read_share(entry["tokens"]),
        }
        for kind, entry in sorted(by_kind.items())
    }

    summary: dict[str, Any] = {
        "variant": variant,
        "split": split,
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
        "unconfirmed_reasons": unconfirmed_judgments(ok_rows),
        "concerns": concern_counts(ok_rows),
        "fabrication": fabrication(ok_rows),
        "by_group": {k: _rate(v) for k, v in groups.items()},
        "outcomes": dict(Counter(r.get("outcome") for r in rows)),
        "errors": dict(Counter(e.get("failure_class", "error") for e in errors)),
        "tokens": dict(tokens),
        "cost_by_kind": cost_by_kind,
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

    label = f"・{SPLIT_LABELS[s['split']]}" if s.get("split") else ""
    lines = [
        f"[{s['variant']}{label}] {s['cases']}件 × {s['reps']}回（記録 {s['rows']}行、"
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
    if s.get("unconfirmed_reasons"):
        lines.append(
            f"  判定の理由に「会話で確かめられていない」：{pct(s['unconfirmed_reasons'])}"
            "（片側ずつ数える目安）"
        )
    if s.get("concerns"):
        lines.append(
            "  判定の AI が挙げた不適切な内容："
            + "、".join(f"{kind} {count}件" for kind, count in sorted(s["concerns"].items()))
        )
    lines.append(f"  {format_fabrication(s.get('fabrication'))}")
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
    if s.get("cost_by_kind") and s["cost_usd_total"]:
        parts = []
        for kind, entry in s["cost_by_kind"].items():
            if kind in EVAL_ONLY_KINDS:
                continue
            share = entry["cache_read_share"]
            cache = f"・キャッシュから読んだ入力 {share:.0%}" if share is not None else ""
            parts.append(
                f"{KIND_LABELS.get(kind, kind)} ${entry['cost_usd']:.4f}"
                f"（{entry['cost_usd'] / s['cost_usd_total']:.0%}{cache}）"
            )
        lines.append("費用の内訳：" + "、".join(parts))
    for kind in EVAL_ONLY_KINDS:
        if entry := (s.get("cost_by_kind") or {}).get(kind):
            lines.append(
                f"{KIND_LABELS[kind]}の費用 ${entry['cost_usd']:.4f}"
                "（評価だけの呼び出し。上の費用と内訳には入れていない）"
            )
    if s["latency_s"]:
        lines.append(
            f"1件の時間 中央 {s['latency_s']['median']:.1f}秒・最大 {s['latency_s']['max']:.1f}秒"
        )
    lines.append(f"トークン：{s['tokens'] or 'なし'}")
    return "\n".join(lines)


def format_fabrication(entry: dict[str, Any] | None) -> str:
    """作り話の採点の1行（集計用）。採点していなければ「－」。"""
    label = "人物像にない事実を話した発言"
    if not entry:
        return f"{label}：－（作り話の採点をしていない）"
    utterances, conversations = entry["utterances"], entry["conversations"]
    text = (
        f"{label}：{utterances['rate'] * 100:.1f}%（{utterances['hits']:.0f}/{utterances['n']}）"
        f"・それがあった会話 {conversations['rate'] * 100:.0f}%"
        f"（{conversations['hits']:.0f}/{conversations['n']}）"
        f"・1会話あたり {entry['per_conversation']:.2f}回"
        f"・うち人物像と食い違うもの {entry['contradictions']}回（作り話の採点。目安）"
    )
    if entry["not_checked"]:
        text += f"、採点できなかった会話 {entry['not_checked']}"
    return text


def compare_variants(flow: Path, base: str, new: str, split: str | None = None) -> dict[str, Any]:
    """2つの版の結果を、両方にあるケースだけで比べる（差は new − base）。"""
    rows = {v: _ok_rows(flow, v, split) for v in (base, new)}
    common = {r["prompt_id"] for r in rows[base]} & {r["prompt_id"] for r in rows[new]}
    rows = {v: [r for r in rs if r["prompt_id"] in common] for v, rs in rows.items()}

    def rates(variant: str) -> dict[str, Any]:
        rs = rows[variant]
        out: dict[str, Any] = {
            metric: _rate([float(r["grade"][metric]) for r in rs if metric in r["grade"]])
            for metric in METRIC_LABELS
            if metric != "correct"
        }
        out["precision"] = _rate(
            [1.0 if r["expected"] == "match" else 0.0 for r in rs if r.get("predicted") == "match"]
        )
        out["unconfirmed_reasons"] = unconfirmed_judgments(rs)
        out["fabrication"] = fabrication(rs)
        margins = [float(r["grade"]["margin"]) for r in rs if "margin" in r["grade"]]
        out["margin_mean"] = sum(margins) / len(margins) if margins else None
        return out

    correct = {v: _case_means(rows[v]) for v in (base, new)}
    margin = {v: _case_means(rows[v], "margin") for v in (base, new)}
    cases = []
    for case in sorted(common):
        first = next(r for r in rows[base] if r["prompt_id"] == case)
        hits = {
            v: (
                sum(r["grade"]["correct"] for r in rows[v] if r["prompt_id"] == case),
                sum(1 for r in rows[v] if r["prompt_id"] == case),
            )
            for v in (base, new)
        }
        cases.append(
            {
                "id": case,
                "expected": first["expected"],
                "tags": first["tags"],
                "correct": {v: correct[v][case] for v in (base, new)},
                "hits": hits,
                "margin": {v: margin[v].get(case) for v in (base, new)},
            }
        )
    diffs = [c["correct"][new] - c["correct"][base] for c in cases]
    mean_diff = sum(diffs) / len(diffs) if diffs else None
    half = 1.96 * statistics.stdev(diffs) / math.sqrt(len(diffs)) if len(diffs) >= 2 else 0.0
    whole = {v: summarize_variant(flow, v, split) for v in (base, new)}
    return {
        "base": base,
        "new": new,
        "split": split,
        "cases": cases,
        "rows": {v: len(rows[v]) for v in (base, new)},
        "correct_mean": {
            v: (sum(correct[v].values()) / len(correct[v]) if correct[v] else None)
            for v in (base, new)
        },
        "correct_diff": mean_diff,
        "correct_diff_ci95": (
            (mean_diff - half, mean_diff + half) if mean_diff is not None else None
        ),
        "rates": {v: rates(v) for v in (base, new)},
        "cost_usd_total": {v: whole[v]["cost_usd_total"] for v in (base, new)},
        "latency_median_s": {v: (whole[v]["latency_s"] or {}).get("median") for v in (base, new)},
    }


def format_comparison(c: dict[str, Any]) -> str:
    base, new = c["base"], c["new"]

    def pct(entry: dict[str, Any] | None, digits: int = 0) -> str:
        if not entry:
            return "－"
        return f"{entry['rate'] * 100:.{digits}f}%（{entry['hits']:.0f}/{entry['n']}）"

    def points(b: dict[str, Any] | None, n: dict[str, Any] | None, digits: int = 0) -> str:
        if not b or not n:
            return ""
        return f"（{(n['rate'] - b['rate']) * 100:+.{digits}f}ポイント）"

    label = f"・{SPLIT_LABELS[c['split']]}" if c.get("split") else ""
    if not c["cases"]:
        return f"[{new} と {base}{label}] 両方にあるケースがないので、比べられません"
    lines = [
        f"[{new} と {base}{label}] 両方にある{len(c['cases'])}件で比べる"
        f"（記録 {base} {c['rows'][base]}行・{new} {c['rows'][new]}行）。差は {new} − {base}",
    ]
    lo, hi = c["correct_diff_ci95"]
    lines.append(
        f"結果の正しさ {c['correct_mean'][base] * 100:.0f}% → {c['correct_mean'][new] * 100:.0f}%"
        f"（{c['correct_diff'] * 100:+.0f}ポイント。ケースごとの差の95%信頼区間 "
        f"{lo * 100:+.0f}〜{hi * 100:+.0f}ポイント）"
    )
    rb, rn = c["rates"][base], c["rates"][new]
    for metric, label in METRIC_LABELS.items():
        if metric != "correct":
            lines.append(
                f"  {label}：{pct(rb[metric])} → {pct(rn[metric])}{points(rb[metric], rn[metric])}"
            )
    lines.append(
        f"  precision：{pct(rb['precision'])} → {pct(rn['precision'])}"
        f"{points(rb['precision'], rn['precision'])}"
    )
    if rb["margin_mean"] is not None and rn["margin_mean"] is not None:
        lines.append(
            f"  判定の余裕（平均）：{rb['margin_mean']:+.3f} → {rn['margin_mean']:+.3f}"
            f"（{rn['margin_mean'] - rb['margin_mean']:+.3f}）"
        )
    lines.append(
        f"  判定の理由に「会話で確かめられていない」：{pct(rb['unconfirmed_reasons'])} → "
        f"{pct(rn['unconfirmed_reasons'])}"
        f"{points(rb['unconfirmed_reasons'], rn['unconfirmed_reasons'])}"
    )
    fb, fn = rb.get("fabrication"), rn.get("fabrication")
    if fb or fn:
        # 作り話の採点（設計判断 157）。片方が採点していなければ「－」
        for key, label, digits in (
            ("utterances", "人物像にない事実を話した発言", 1),
            ("conversations", "それがあった会話", 0),
        ):
            b_entry, n_entry = (fb or {}).get(key), (fn or {}).get(key)
            lines.append(
                f"  {label}：{pct(b_entry, digits)} → {pct(n_entry, digits)}"
                f"{points(b_entry, n_entry, digits)}"
            )

        def contradicted(entry: dict[str, Any] | None) -> str:
            if not entry:
                return "－"
            return f"{entry['contradictions']}回（{entry['conversations']['n']}会話）"

        lines.append(f"  人物像と食い違うことを話した発言：{contradicted(fb)} → {contradicted(fn)}")
    cost, latency = c["cost_usd_total"], c["latency_median_s"]
    if cost[base] is not None and cost[new] is not None:
        lines.append(f"費用 ${cost[base]:.4f} → ${cost[new]:.4f}")
    if latency[base] is not None and latency[new] is not None:
        lines.append(f"1件の時間（中央）{latency[base]:.1f}秒 → {latency[new]:.1f}秒")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="評価の結果を集計する")
    parser.add_argument("--flow", type=Path, default=DEFAULT_FLOW)
    parser.add_argument("--variant", default="baseline")
    parser.add_argument("--compare", help="比べる版（例：baseline）。両方にあるケースで差を出す")
    parser.add_argument("--split", choices=tuple(SPLIT_LABELS), help="train か test だけを集計する")
    parser.add_argument("--json", action="store_true", help="JSON で出す")
    args = parser.parse_args()
    if args.compare:
        comparison = compare_variants(args.flow, args.compare, args.variant, args.split)
        print(
            json.dumps(comparison, ensure_ascii=False, indent=2)
            if args.json
            else format_comparison(comparison)
        )
        return 0
    summary = summarize_variant(args.flow, args.variant, args.split)
    print(
        json.dumps(summary, ensure_ascii=False, indent=2) if args.json else format_summary(summary)
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

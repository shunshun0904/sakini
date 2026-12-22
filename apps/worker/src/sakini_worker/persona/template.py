"""テンプレートによるペルソナ生成（LLM を使わない仮実装）。

質問票の回答を、本人が読んで確かめられる人物像の文章と、会話エンジンが使う構造化データに変える。
"""

from dataclasses import replace
from typing import Any

from sakini_worker.persona.base import GeneratedPersona, ProfileFacts, with_daily
from sakini_worker.persona.questions import (
    daily_phrases,
    option_label,
    option_labels,
    questions_by_id,
)
from sakini_worker.prefectures import describe_prefectures
from sakini_worker.safety import safe_name


def _text(answers: dict[str, Any], key: str) -> str:
    value = answers.get(key)
    return value.strip() if isinstance(value, str) else ""


def _choice(answers: dict[str, Any], key: str) -> str | None:
    """1つ選ぶ設問の答え（答えていないとき・質問票の選択肢にない値のときは None）。"""
    value = answers.get(key)
    options = (questions_by_id().get(key) or {}).get("options") or []
    return value if any(option["value"] == value for option in options) else None


class TemplatePersonaGenerator:
    name = "template"
    # 0.2.0：話し方（style）に、厳密さとノリの段階（strictness）を入れる（設計判断 230）
    # 0.3.0：日替わりの1問の答えを、人物像の最後に足す（設計判断 241）
    version = "0.3.0"

    def generate(self, profile: ProfileFacts, answers: dict[str, Any]) -> GeneratedPersona:
        base = self.generate_base(profile, answers)
        return replace(base, persona_text=with_daily(base.persona_text, daily_phrases(answers)))

    def generate_base(self, profile: ProfileFacts, answers: dict[str, Any]) -> GeneratedPersona:
        """日替わりの1問の答えを足す前の人物像（Claude に渡す材料にも使う）。"""
        name = profile.display_name or safe_name(_text(answers, "display_name")) or "わたし"

        basics = [
            option_label("occupation", answers.get("occupation")),
            option_label("marital_history", answers.get("marital_history")),
            f"子ども：{option_label('has_children', answers.get('has_children'))}",
            f"たばこ：{option_label('smoking', answers.get('smoking'))}",
            f"お酒：{option_label('drinking', answers.get('drinking'))}",
            f"休み：{option_label('holidays', answers.get('holidays'))}",
        ]
        interests = option_labels("interests", answers.get("interests"))
        priorities = option_labels("life_priorities", answers.get("life_priorities"))

        age_range = answers.get("partner_age_range") or {}
        partner_prefs = describe_prefectures(answers.get("partner_prefectures") or [])
        partner_smoking = option_label("partner_smoking", answers.get("partner_smoking"))

        lines = [
            f"{name}さんの代わりに話すAIです。",
            f"・{'／'.join(b for b in basics if b)}",
        ]
        if interests:
            lines.append(f"・趣味：{'、'.join(interests)}")
        if intro := _text(answers, "self_intro"):
            lines.append(f"・自己紹介：「{intro}」")
        if priorities:
            lines.append(f"・大切にしていること：{'、'.join(priorities)}")
        lines.append(
            "・お金は「{money}」、休日は「{weekend}」、連絡は「{contact}」、家事は「{chores}」、"
            "仲良くなるペースは「{pace}」".format(
                money=option_label("money_style", answers.get("money_style")),
                weekend=option_label("weekend_style", answers.get("weekend_style")),
                contact=option_label("contact_frequency", answers.get("contact_frequency")),
                chores=option_label("housework", answers.get("housework")),
                pace=option_label("relationship_pace", answers.get("relationship_pace")),
            )
        )
        lines.append(
            "・結婚：{marriage}／子ども：{children}".format(
                marriage=option_label("marriage_intent", answers.get("marriage_intent")),
                children=option_label("wants_children", answers.get("wants_children")),
            )
        )
        if values_note := _text(answers, "values_note"):
            lines.append(f"・こだわり：{values_note}")
        partner = []
        if isinstance(age_range, dict) and "min" in age_range and "max" in age_range:
            partner.append(f"{age_range['min']}〜{age_range['max']}歳")
        if partner_prefs:
            partner.append(partner_prefs)
        if partner_smoking:
            partner.append(f"たばこ：{partner_smoking}")
        if answers.get("children_dealbreaker") is True:
            partner.append("子どもについての考えが合う人（譲れない）")
        lines.append(f"・お相手の希望：{'、'.join(partner)}")
        if dealbreakers := _text(answers, "dealbreakers_note"):
            lines.append(f"・その他の譲れない条件：{dealbreakers}")

        hard_constraints: dict[str, Any] = {
            "gender": profile.gender or answers.get("gender"),
            "seeking_gender": profile.seeking_gender or answers.get("seeking_gender"),
            "age_range": age_range if isinstance(age_range, dict) else None,
            "prefectures": list(answers.get("partner_prefectures") or []),
            "smoking": answers.get("smoking"),
            "partner_smoking": answers.get("partner_smoking"),
            "wants_children": answers.get("wants_children"),
            "children_dealbreaker": answers.get("children_dealbreaker") is True,
            "dealbreakers_note": _text(answers, "dealbreakers_note") or None,
        }

        style: dict[str, Any] = {
            "tone": answers.get("tone", "polite"),
            "message_length": answers.get("message_length", "medium"),
            "emoji": answers.get("emoji", "none"),
            "humor": answers.get("humor", "medium"),
            "favorite_topics": list(answers.get("favorite_topics") or []),
            "avoid_topics": _text(answers, "avoid_topics") or None,
            "interests": list(answers.get("interests") or []),
            "values": {
                "life_priorities": list(answers.get("life_priorities") or []),
                "money_style": answers.get("money_style"),
                "weekend_style": answers.get("weekend_style"),
                "contact_frequency": answers.get("contact_frequency"),
                "housework": answers.get("housework"),
                "relationship_pace": answers.get("relationship_pace"),
                "marriage_intent": answers.get("marriage_intent"),
            },
        }
        # 厳密さとノリの段階（任意の設問）。選んでいないときは入れず、会話の指示は既定の段階にする
        # （engine/prompts.py の DEFAULT_STRICTNESS。設計判断 226・230）
        if strictness := _choice(answers, "strictness"):
            style["strictness"] = strictness

        return GeneratedPersona(
            persona_text="\n".join(lines), hard_constraints=hard_constraints, style=style
        )

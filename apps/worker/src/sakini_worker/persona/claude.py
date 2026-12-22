"""Claude によるペルソナ生成。

設計書「POST /internal/persona/generate：質問票からペルソナ文を生成」に対応する。
譲れない条件と話し方（hard_constraints, style）はテンプレート生成と同じ規則で作り、
人物像の文章（persona_text）だけを Claude に書かせる。
応答が得られないときは、テンプレートの文章を使う。
"""

from __future__ import annotations

import logging
from dataclasses import replace
from typing import Any

import anthropic

from sakini_worker.engine.prompts import escape_tags, persona_writer_system_prompt
from sakini_worker.persona.base import GeneratedPersona, ProfileFacts, with_daily
from sakini_worker.persona.questions import daily_phrases
from sakini_worker.persona.template import TemplatePersonaGenerator
from sakini_worker.safety import find_contact_info, find_injection_attempts
from sakini_worker.thinking import thinking_off

logger = logging.getLogger("sakini_worker.persona")

DEFAULT_MODEL = "claude-haiku-5-5"


class ClaudePersonaGenerator:
    name = "claude"
    # 0.2.0：人物像に学校の名前も書かない（設計判断 208）。版は人物像ごとに残る（generator_version）
    # 0.3.0：話し方（style）に、厳密さとノリの段階（strictness）を入れる
    # （テンプレートと同じ。設計判断 230）
    # 0.4.0：日替わりの1問の答えを、Claude には渡さず、人物像の最後にそのまま足す（設計判断 241）
    version = "0.4.0"

    def __init__(self, client: Any | None = None, model: str = DEFAULT_MODEL) -> None:
        self._client = client if client is not None else anthropic.Anthropic()
        self.model = model
        self._template = TemplatePersonaGenerator()
        self.last_usage: dict[str, int] = {}

    def generate(self, profile: ProfileFacts, answers: dict[str, Any]) -> GeneratedPersona:
        base = self._template.generate_base(profile, answers)
        daily = daily_phrases(answers)
        name = profile.display_name or "本人"
        response = self._client.messages.create(
            model=self.model,
            max_tokens=1200,
            system=persona_writer_system_prompt(),
            messages=[
                {
                    "role": "user",
                    "content": (
                        f"次は{name}さんの質問票の回答を整理したものです。"
                        f"これをもとに、{name}さんの人物像を書いてください。\n\n"
                        f"<answers>\n{escape_tags(base.persona_text)}\n</answers>"
                    ),
                }
            ],
            # 考えさせない（モデルで書き方が違う。thinking.py）
            thinking=thinking_off(self.model),
        )
        usage = response.usage
        self.last_usage = {
            "input_tokens": int(getattr(usage, "input_tokens", 0) or 0),
            "output_tokens": int(getattr(usage, "output_tokens", 0) or 0),
        }
        text = "".join(b.text for b in response.content if getattr(b, "type", "") == "text").strip()

        if (
            response.stop_reason == "refusal"
            or not text
            or find_contact_info(text)
            or find_injection_attempts(text)
        ):
            logger.warning("persona text fell back to the template (stop=%s)", response.stop_reason)
            return replace(base, persona_text=with_daily(base.persona_text, daily))
        return GeneratedPersona(
            persona_text=with_daily(text, daily),
            hard_constraints=base.hard_constraints,
            style=base.style,
        )

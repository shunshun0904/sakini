"""実物の Claude を呼ぶテスト（費用がかかるため、明示したときだけ動かす）。

RUN_LIVE_LLM_TESTS=1 ANTHROPIC_API_KEY=... uv run pytest tests/test_live_claude.py -s
"""

import os

import pytest

from sakini_worker.engine import EngineConfig
from sakini_worker.engine.claude import SimpleClaudeEngine
from sakini_worker.persona import ProfileFacts
from sakini_worker.persona.claude import ClaudePersonaGenerator
from sakini_worker.safety import find_contact_info_in_messages
from sakini_worker.services import build_test_counterpart, persona_input

from .fakes import complete_answers

pytestmark = pytest.mark.skipif(
    os.environ.get("RUN_LIVE_LLM_TESTS") != "1" or not os.environ.get("ANTHROPIC_API_KEY"),
    reason="RUN_LIVE_LLM_TESTS=1 と ANTHROPIC_API_KEY が必要",
)


def test_persona_and_sample_conversation_with_claude() -> None:
    profile = ProfileFacts("live-user", "さくら", "female", "male", "1995-04-01", "13")
    generated = ClaudePersonaGenerator().generate(profile, complete_answers())
    print("\n--- persona ---\n" + generated.persona_text)
    me = persona_input(
        "live-user",
        "さくら",
        {
            "persona_text": generated.persona_text,
            "hard_constraints": generated.hard_constraints,
            "style": generated.style,
        },
        31,
        "13",
    )
    counterpart = build_test_counterpart(me)
    result = SimpleClaudeEngine().run(me, counterpart.persona, EngineConfig(max_turns=8))
    print("--- conversation ---")
    for turn in result.messages:
        print(f"{turn.speaker}: {turn.content}")
    print("--- judgments ---", result.judgment_a, result.judgment_b, result.token_usage, sep="\n")

    assert 2 <= len(result.messages) <= 8
    assert find_contact_info_in_messages(m.content for m in result.messages) == []
    assert result.judgment_a.decision in ("ok", "ng")

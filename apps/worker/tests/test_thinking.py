import pytest

from sakini_worker.thinking import thinking_off


@pytest.mark.parametrize(
    "model",
    ["claude-haiku-5-5", "claude-haiku-5-5-20261001", "claude-opus-5-5", "claude-sonnet-5"],
)
def test_models_other_than_sonnet_5_5_turn_thinking_off_with_disabled(model: str) -> None:
    assert thinking_off(model) == {"type": "disabled"}


@pytest.mark.parametrize(
    "model", ["claude-sonnet-5-5", "claude-sonnet-5-5-20261001", "claude-sonnet-5-5@20261001"]
)
def test_sonnet_5_5_turns_thinking_off_with_between_tools(model: str) -> None:
    # Sonnet 5.5 は disabled を 400 で断る。考えないときは between_tools だけを送る
    # （thinking にほかの項目を入れると 400。設計判断 218）
    assert thinking_off(model) == {"type": "between_tools"}


def test_a_similar_name_is_not_taken_for_sonnet_5_5() -> None:
    # 名前の先頭が同じでも、別のモデルには between_tools を送らない（ほかのモデルでは 400）
    assert thinking_off("claude-sonnet-5-50") == {"type": "disabled"}

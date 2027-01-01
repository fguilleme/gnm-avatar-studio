import asyncio
from backend import language_turn, polystrata
from deploy import manage


def test_options_are_scoped(monkeypatch, tmp_path):
    monkeypatch.setattr(manage, "HOME", tmp_path)
    assert manage.voice_options({}) == {}
    options = manage.voice_options({"voice_options": {"local_turn": True, "smart_turn": True, "llm_key": True, "perform": "false"}})
    assert options == {"GNM_LOCAL_TURN": "1", "GNM_SMART_TURN": str(tmp_path / "smart-turn-v3.2-cpu.onnx")}


def test_classifier_stays_local(monkeypatch):
    class NoNetwork:
        async def post(self, *args, **kwargs):
            raise AssertionError("unexpected classifier request")
    monkeypatch.setenv("GNM_LLM_URL", "https://example.invalid/v1")
    monkeypatch.setenv("GNM_LLM_MODEL", "test")
    assert polystrata.turn_endpoint() is None
    asyncio.run(language_turn.choose(NoNetwork(), "Hello there", None, "auto", "en"))

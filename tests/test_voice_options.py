import asyncio
from backend import language_turn, polystrata
from deploy import manage


def test_options_are_scoped(monkeypatch, tmp_path):
    monkeypatch.setattr(manage, "HOME", tmp_path)
    assert manage.voice_options({}) == {}
    options = manage.voice_options({"voice_options": {"local_turn": True, "smart_turn": True, "llm_key": True, "perform": "false"}})
    assert options == {"GNM_LOCAL_TURN": "1", "GNM_SMART_TURN": str(tmp_path / "smart-turn-v3.2-cpu.onnx")}


def test_large_turn_options():
    switches = ("language_turn", "perform", "anticipate", "anticipate_qwen", "local_turn", "guarded_draft", "vulkan_short_context")
    config = {"voice_options": dict.fromkeys(switches, True), "whisper": manage.LARGE, "whisper_preview": "vulkan"}
    env = manage.whisper_env(config, manage.voice_options(config))
    assert all(env["GNM_" + key.upper()] == "1" for key in switches)
    assert env["GNM_WHISPER_LANGUAGE"] == "auto"
    assert env["GNM_VULKAN_FINAL"] == env["GNM_WHISPER_GPU_REQUIRED"] == "1"


def test_classifier_stays_local(monkeypatch):
    class NoNetwork:
        async def post(self, *args, **kwargs):
            raise AssertionError("unexpected classifier request")
    monkeypatch.setenv("GNM_LLM_URL", "https://example.invalid/v1")
    monkeypatch.setenv("GNM_LLM_MODEL", "test")
    assert polystrata.turn_endpoint() is None
    asyncio.run(language_turn.choose(NoNetwork(), "Hello there", None, "auto", "en"))

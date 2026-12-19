"""One text-only turn in a fresh, private Hermes home. Never run a gateway."""

from contextlib import redirect_stdout
import json
import sys


def main():
    data = json.load(sys.stdin)
    with redirect_stdout(sys.stderr):
        from run_agent import AIAgent

        agent = AIAgent(
            base_url=data["url"],
            api_key=data["key"] or "local",
            model=data["model"],
            provider="openrouter"
            if data["url"] == "https://openrouter.ai/api/v1"
            else "custom",
            max_tokens=384,
            max_iterations=2,
            enabled_toolsets=[],
            skip_context_files=True,
            skip_memory=True,
            skip_background_review=True,
            quiet_mode=True,
            save_trajectories=False,
            reasoning_config={"enabled": False},
        )
        if agent.tools:
            raise RuntimeError("Tool-free mode required")
        messages = data["messages"]
        if not messages:
            return
        result = agent.run_conversation(
            user_message=messages[-1]["content"],
            system_message=messages[0]["content"],
            conversation_history=messages[1:-1],
        )
        if result.get("error") or result.get("failed"):
            raise RuntimeError("Generation failed")
    print(json.dumps(result.get("final_response") or ""))


if __name__ == "__main__":
    main()

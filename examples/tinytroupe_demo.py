"""
TinyTroupe — minimal DTaaS worker-fleet simulation demo.

TinyTroupe lets you create LLM-powered personas and simulate interactions
between them. This demo creates two synthetic DTaaS worker personas and
runs a short collaborative task simulation.

Prerequisites:
    pip install tinytroupe

Environment variables (set before running):
    OPENAI_API_KEY  — required by TinyTroupe's default LLM backend
"""

import os


def main() -> None:
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise EnvironmentError(
            "OPENAI_API_KEY is not set. "
            "Export it before running this demo."
        )

    try:
        from tinytroupe.agent import TinyPerson
        from tinytroupe.environment import TinyWorld
    except ImportError as exc:
        raise ImportError("Run 'pip install tinytroupe' first.") from exc

    # Create two synthetic DTaaS worker personas.
    coordinator = TinyPerson("Coordinator")
    coordinator.define("occupation", "DTaaS task coordinator")
    coordinator.define("personality_traits", ["organized", "concise", "reliable"])

    executor = TinyPerson("Executor")
    executor.define("occupation", "DTaaS task executor")
    executor.define("personality_traits", ["thorough", "detail-oriented", "efficient"])

    # Run a short simulation inside a shared world.
    world = TinyWorld("DTaaS Simulation", [coordinator, executor])
    world.make_everyone_accessible()

    coordinator.listen_and_act(
        "We have a new batch of 10 tasks. How should we distribute them?"
    )
    executor.listen_and_act(
        "I can handle 7 tasks in parallel. Shall I start immediately?"
    )

    print("Simulation complete.")
    print("AGENT_DONE")


if __name__ == "__main__":
    main()

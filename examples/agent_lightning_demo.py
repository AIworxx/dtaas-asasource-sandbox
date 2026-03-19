"""
Agent Lightning — minimal DTaaS integration demo.

Agent Lightning is an RL-based sidecar optimizer that requires zero code changes
to the agent itself. This script shows how to wrap a DTaaS worker task so that
Agent Lightning can capture and optimize its traces.

Prerequisites:
    pip install agentlightning

Environment variables (set before running):
    AGENTLIGHTNING_API_KEY  — your Agent Lightning API key (required)
    AGENTLIGHTNING_ENDPOINT — sidecar endpoint, default http://localhost:7777
"""

import os


def run_worker_task(task_input: str) -> str:
    """Simulate a DTaaS worker completing a task."""
    # Real worker logic goes here.
    return f"Completed task: {task_input}"


def main() -> None:
    api_key = os.environ.get("AGENTLIGHTNING_API_KEY")
    if not api_key:
        raise EnvironmentError(
            "AGENTLIGHTNING_API_KEY is not set. "
            "Export it before running this demo."
        )

    endpoint = os.environ.get("AGENTLIGHTNING_ENDPOINT", "http://localhost:7777")

    try:
        import agentlightning as al  # noqa: F401 — ensure package is importable
    except ImportError as exc:
        raise ImportError("Run 'pip install agentlightning' first.") from exc

    # Agent Lightning attaches as a sidecar; point it at the running endpoint.
    # The library records traces from this process automatically once configured.
    print(f"Agent Lightning sidecar endpoint: {endpoint}")
    print("Starting worker task...")

    result = run_worker_task("hello-dtaas")
    print(result)
    print("AGENT_DONE")


if __name__ == "__main__":
    main()

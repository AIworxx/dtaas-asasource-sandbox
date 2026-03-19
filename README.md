# DTaaS Sandbox — asasource

Test repository for the DTaaS AI worker fleet.

## Rules

- Workers create feature branches, never push to main
- All changes go through PR review
- This repo is for testing and validation only

## AI Research Tools

Two Microsoft Research tools are available as optional Python integrations. Install them with:

```bash
pip install -r requirements.txt
```

### Agent Lightning

[Agent Lightning](https://github.com/microsoft/agent-lightning) is an RL-based sidecar optimizer for AI agents. It requires **zero code changes** — it attaches as a sidecar process and optimizes agent traces automatically.

**How DTaaS workers can use it:**

1. Install: `pip install agentlightning`
2. Run your worker as normal; start the Agent Lightning sidecar alongside it.
3. The sidecar captures agent traces and applies reinforcement learning to improve future decisions.
4. See `examples/agent_lightning_demo.py` for a minimal integration example.

**Key points:**
- No prompt engineering required — optimization is automatic.
- Uses environment variables for configuration (see example script).
- Suitable for long-running worker fleets where trace data accumulates over time.

### TinyTroupe

[TinyTroupe](https://github.com/microsoft/TinyTroupe) is an LLM-powered multi-agent simulation framework. It lets you create synthetic "personas" and simulate interactions between them.

**Simulation use cases for the DTaaS worker fleet:**

- **Load testing:** Simulate many concurrent worker agents interacting with shared resources.
- **Failure-mode analysis:** Inject adversarial personas to test worker robustness.
- **Workflow design:** Prototype new multi-agent pipelines before deploying real workers.
- **Training data generation:** Produce synthetic conversation traces for fine-tuning.

See `examples/tinytroupe_demo.py` for a minimal simulation example.

---
description: One-shot toolkit health report (issues, alerts, quotas)
allowed-tools: mcp__toolkit__health_check, mcp__toolkit__check_alerts, mcp__toolkit__check_quotas
---

Run `health_check`, `check_alerts`, and `check_quotas` from the claude-code toolkit MCP. Combine the output into a single short report:

- Overall health status
- Top 3 issues to act on (with the exact `cct` command to fix each)
- Any quotas approaching their limit

Keep it under 15 lines.

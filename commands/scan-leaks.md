---
description: Scan all conversations for leaked secrets and PII
allowed-tools: mcp__toolkit__security_scan, mcp__toolkit__scan_pii
---

Run both `security_scan` (secrets, API keys, JWTs) and `scan_pii` (emails, phones, SSN, credit cards) across all Claude Code conversations.

Summarize:

- Total findings per category
- Top 5 most-affected sessions
- Concrete remediation steps (which sessions to redact, archive, or delete)

If anything critical shows up, flag it loudly.

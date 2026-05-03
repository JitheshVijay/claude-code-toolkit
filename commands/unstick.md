---
description: Unstick a session that's wedged on PDF/image errors (issue #13518)
allowed-tools: mcp__toolkit__unstick_session, mcp__toolkit__list_sessions
argument-hint: "[session-id]  (omit to unstick the most recent session)"
---

Use the toolkit's `unstick_session` tool with `session_id` set to `$ARGUMENTS` (or omit it to default to the most recently modified session).

After it runs, tell me:

1. How many oversized items were scrubbed
2. Whether the user needs to run `/clear` or start a new conversation
3. The backup path so they can roll back if needed

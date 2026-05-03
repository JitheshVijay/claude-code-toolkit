# Slash commands

If you've registered the toolkit as an MCP server, drop these files into `~/.claude/commands/` and Claude Code will surface them as `/fix-session`, `/unstick`, `/scan-leaks`, `/toolkit-health` inside any chat.

The toolkit ships them in [`commands/`](../commands/) — copy what you want:

```bash
mkdir -p ~/.claude/commands
cp -r path/to/claude-code-toolkit/commands/. ~/.claude/commands/
```

| Command | What Claude does |
|---|---|
| `/fix-session` | Calls `fix_image_issues` then `health_check`, summarizes the diff |
| `/unstick [id]` | Calls `unstick_session` and tells you whether to `/clear` |
| `/scan-leaks` | Runs both `security_scan` and `scan_pii` and ranks the worst sessions |
| `/toolkit-health` | One-screen report: `health_check` + `check_alerts` + `check_quotas` |

You can edit them — they're plain markdown with YAML frontmatter (`description`, `allowed-tools`, optional `argument-hint`).

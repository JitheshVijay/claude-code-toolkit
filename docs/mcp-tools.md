# MCP tools

When the toolkit is registered as an MCP server, Claude can call these tools directly inside any conversation.

```bash
claude mcp add --scope user toolkit -- npx -y @asifkibria/claude-code-toolkit claude-code-toolkit-server
```

| Tool | Purpose |
|---|---|
| `health_check` | Quick health summary |
| `scan_image_issues` / `fix_image_issues` | Find/fix oversized content |
| `unstick_session` | Rescue a session wedged on PDF/image errors (#13518) |
| `recover_session` | Diagnose / repair / extract from a session |
| `search_conversations` | Full-text search across history |
| `get_conversation_stats` | Per-session stats |
| `estimate_context_size` / `estimate_cost` | Token & cost projections |
| `usage_analytics` | Trend report |
| `find_duplicates` | Deduplication |
| `archive_conversations` / `enforce_retention` | Cleanup |
| `clean_claude_directory` / `clean_traces` / `wipe_traces` | Storage |
| `inventory_traces` / `generate_trace_guard` | Trace inventory + hook generator |
| `security_scan` / `scan_pii` / `audit_session` | Security |
| `validate_mcp_config` / `mcp_performance` | MCP diagnostics |
| `git_integration` | Link sessions to git branches/commits |
| `check_alerts` / `check_quotas` | Monitoring |
| `list_sessions` / `list_backups` / `restore_backup` / `cleanup_backups` | Session & backup management |
| `export_conversation` | Export one session |
| `run_maintenance` | Multi-step automated maintenance |
| `start_dashboard` | Launch the web dashboard |

The MCP server itself runs over stdio. There's no auth — it has direct read/write access to `~/.claude`, so install it only on machines you trust.

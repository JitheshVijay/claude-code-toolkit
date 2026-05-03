# CLI command reference

`cct` is the short alias; `claude-code-toolkit` is the long form.

## Quick fixes

| Command | What it does |
|---|---|
| `cct health` | One-shot health check — issues, sessions, disk |
| `cct fix` | Scrub oversized images/PDFs from all conversations (auto backup) |
| `cct unstick [id]` | Rescue a wedged session: scrub content + clear stuck-error state |
| `cct install-hook` | Run `cct fix` on every Claude Code session start (issue #13518) |
| `cct install-hook --uninstall` | Remove the auto-fix hook |

## Watch (live monitoring)

| Command | What it does |
|---|---|
| `cct watch` | Stream new oversized content as it appears |
| `cct watch --auto-fix` | Also fix it as it appears |
| `cct watch --auto-fix --daemon` | Run forever in the background |
| `cct watch --stop` | Stop the background watcher |
| `cct watch --interval 30` | Polling interval in seconds |

## Search & analytics

| Command | What it does |
|---|---|
| `cct search "query"` | Full-text search across all conversations |
| `cct search "x" --role user` | Filter by user/assistant |
| `cct stats` | Conversation stats sorted by size/messages/images |
| `cct context` | Token & context usage estimate |
| `cct cost` | Estimated API cost |
| `cct analytics` | Usage trends |
| `cct duplicates` | Duplicate content across sessions |

## Sessions

| Command | What it does |
|---|---|
| `cct sessions` | List all sessions with health status |
| `cct sessions --project foo` | Filter by project path |
| `cct diff <id1> <id2>` | Compare two sessions |
| `cct recover <id> --repair` | Repair a corrupted session |
| `cct recover <id> --extract` | Extract salvageable content |
| `cct rename <id> <name>` | Custom-name a session |
| `cct star <id>` / `--unstar` | Star/unstar |
| `cct tag <id> "a,b,c"` | Tag |
| `cct bookmarks` / `cct starred` | List bookmarks/starred |

## Security

| Command | What it does |
|---|---|
| `cct security-scan` | Find leaked secrets (AWS, API keys, JWT, private keys) |
| `cct pii-scan` | Find emails, phones, SSN, credit cards |
| `cct pii-scan --details` | Show unmasked values (handle with care) |
| `cct audit <id>` | Full audit trail of one session |
| `cct retention --days 60 --dry-run` | Preview a retention sweep |

## Storage & backups

| Command | What it does |
|---|---|
| `cct clean` / `cct clean --dry-run` | Clean ~/.claude (debug logs, snapshots) |
| `cct archive --days 60` | Archive old conversations |
| `cct trace` | Full inventory of stored traces |
| `cct trace clean --days 7` | Selective trace cleanup |
| `cct trace wipe --confirm` | Secure wipe (overwrites with zeros) |
| `cct trace guard --mode moderate --install` | Install retention hooks |
| `cct backups` / `cct restore <path>` / `cct cleanup` | Backup management |

## Bulk

| Command | What it does |
|---|---|
| `cct bulk-delete --project foo --days 30` | Delete by filter |
| `cct bulk-archive --project foo` | Archive by filter |
| `cct bulk-export --project foo --format html` | Export many at once |
| `cct export-html <id>` | Single-session HTML export |

## MCP & dashboard

| Command | What it does |
|---|---|
| `cct mcp-validate --test` | Validate + test connectivity for all MCP servers |
| `cct mcp-perf` | Performance stats per MCP server |
| `cct dashboard` | Launch web dashboard at http://localhost:1405 |
| `cct dashboard --daemon` / `--stop` | Background mode |
| `cct alerts` / `cct quotas` | Issue + quota report |

Full options: `cct --help`.

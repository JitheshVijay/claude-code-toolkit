# Changelog

All notable changes to `@asifkibria/claude-code-toolkit` are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [2.0.0] — 2026-05

The "usage, doctor, hooks, profiles" release. Two real bugs fixed in addition to the new feature surface.

### Added

- **`cct usage`** — real (not estimated) token usage and cost report from JSONL records. Per-model, per-project, per-day breakdowns plus 24h/7d/30d burn-rate windows and a projected-monthly figure. Includes an upper-bound PAYG disclaimer in every output.
- **`cct doctor`** / **`cct doctor --repair`** — full integrity scan: corrupted JSONL lines, truncated thinking blocks, oversized images/PDFs, sessions over 50 MB, `sessions-index.json` ↔ disk drift, orphaned `subagents/` dirs, stale per-session warning state files (#13518 root cause). Optional safe auto-repair with backups.
- **`cct hooks list / templates / scaffold / add / remove`** — browse hooks across user/project/local scopes with validation (unknown events, missing PATH binaries, duplicate detection). Six built-in templates including `auto-fix-on-start`, `block-claude-md-write`, `snapshot-pre-compact`.
- **`cct profile list / save / switch / import / delete`** — multi-account support. Snapshots `~/.claude.json` as named profiles, swaps with auto-backup of the previous active config (capped at 10 rollback snapshots). Profile names are validated against path-traversal.
- **`cct unstick`** — dedicated rescue for sessions wedged on PDF/image errors (#13518). Scrubs oversized base64 *and* clears the per-session warning state files Claude Code uses to remember the bad state.
- **`cct watch --daemon` / `--stop`** — the live watcher can now run as a background process.
- **`cct install-hook`** — convenience installer for the auto-fix-on-start hook (now deprecated; superseded by `cct hooks scaffold auto-fix-on-start`).
- **MCP tools**: `usage_report`, `run_doctor`, `list_hooks`, `scaffold_hook`, `list_profiles`, `save_profile`, `switch_profile`, `unstick_session`.
- **Dashboard tabs**: Usage, Doctor, Hooks, Profiles, Queue (parity with the VS Code extension's prompt queue) — all with one-click actions.
- **Overview "Fix It Now" panel** — top actionable issues surfaced as one-click cards (Fix All, Unstick Latest, Redact All Secrets, etc.).
- **Doctor / per-row Unstick / Fix Session buttons** in the Sessions tab.
- **Slash commands** in `commands/`: `/fix-session`, `/unstick`, `/scan-leaks`, `/toolkit-health`. Drop them into `~/.claude/commands/`.
- **Branded icon** — Claude-orange squircle with rivet-accent monogram. `assets/icon-{32,64,128,256,512,1024}.png` shipped with the package; favicon and dashboard logo wired up.
- **40 new tests** covering all four new modules. Test count: 389 → 429.

### Fixed

- **Sessions all marked "orphaned"** — Claude Code 2.1+ stopped writing `sessions-index.json`, but the dashboard's fallback path was forcing every healthy session to "orphaned". Now only flags when an index file exists but doesn't reference the session. (`src/lib/session-recovery.ts`)
- **MCP `errorRate` showed 21412.5%** — `mcp-validator` was incrementing `totalErrors` for every tool error (Bash, Read, Edit, etc.) but `totalCalls` only counted MCP tool uses. Now tracks `tool_use_id → toolName` for MCP tools and only counts errors attributed back to those ids. (`src/lib/mcp-validator.ts`)
- **Doctor's stale-state check used the real `~/.claude` even when given a custom `projectsDir`** — discovered while writing tests. Now derives `claudeDir` from `projectsDir`'s parent so test fixtures stay isolated. (`src/lib/doctor.ts`)

### Security

- **Dashboard `actionDoctorRepair` now defaults `allow_deletes` to `false`** — destructive actions over the HTTP surface require explicit opt-in. The dashboard UI prompts before destructive operations and infers intent per finding.
- **Profile name validation** rejects path-traversal attempts (`../`, `/`, `;`, dotfiles, names > 40 chars). Test-asserted against 7 unsafe inputs.
- **Doctor repair only acts on findings produced by the same `runDoctor()` call** — verified against attempts to smuggle fake `unlink:/etc/hosts` ids via the dashboard API.
- **Cost numbers carry an upper-bound disclaimer** in CLI output and the dashboard, calling out that Pro/Max plans are flat-rate.
- **Pricing constants** are documented as approximate; the comment no longer claims a specific source URL.

### Deprecated

- **`cct install-hook`** — superseded by `cct hooks scaffold auto-fix-on-start`. Still works, prints a deprecation notice. Will be removed in v3.

### Internal

- New modules: `src/lib/usage.ts`, `src/lib/doctor.ts`, `src/lib/hooks-manager.ts`, `src/lib/profiles.ts`.
- New dashboard endpoints: `/api/usage`, `/api/doctor`, `/api/hooks`, `/api/profiles`, `/api/queue` and the matching `/api/action/*` mutation routes.
- Dashboard slow-test (`/api/analytics`) given a 15s timeout.
- `.gitignore` updated to drop auto-generated `claude-mem` `CLAUDE.md` files.

## [1.4.x] and earlier

See git history.

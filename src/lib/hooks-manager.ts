import * as fs from "fs";
import * as path from "path";
import * as os from "os";

const HOME = os.homedir();
const USER_SETTINGS = path.join(HOME, ".claude", "settings.json");

// Claude Code's documented lifecycle events (as of v2.1.x).
export const HOOK_EVENTS = [
  "PreToolUse",
  "PostToolUse",
  "UserPromptSubmit",
  "Notification",
  "Stop",
  "SubagentStop",
  "PreCompact",
  "SessionStart",
  "SessionEnd",
  "PreSlashCommand",
  "PostSlashCommand",
  "OnError",
  "OnIdle",
] as const;
export type HookEvent = typeof HOOK_EVENTS[number];

export type HookScope = "user" | "project" | "local";

export interface HookEntry {
  scope: HookScope;
  scopePath: string;     // settings.json path that defines the hook
  event: HookEvent;
  matcher: string;
  command: string;
  /** Command type — usually "command" but Claude Code now supports HTTP & async. */
  type: string;
  /** Stable identifier for CRUD operations. */
  id: string;
}

export interface HooksReport {
  hooks: HookEntry[];
  byEvent: Partial<Record<HookEvent, HookEntry[]>>;
  duplicates: Array<{ command: string; instances: HookEntry[] }>;
  scopes: Array<{ scope: HookScope; path: string; exists: boolean; hookCount: number }>;
}

interface HookFileShape {
  hooks?: Record<string, Array<{ matcher?: string; hooks?: Array<{ type?: string; command?: string }> }>>;
  [key: string]: unknown;
}

function readSettings(p: string): HookFileShape | null {
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch {
    return null;
  }
}

function writeSettings(p: string, data: HookFileShape): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2));
}

function projectSettingsPaths(cwd: string): { project?: string; local?: string } {
  const project = path.join(cwd, ".claude", "settings.json");
  const local = path.join(cwd, ".claude", "settings.local.json");
  return {
    project: fs.existsSync(project) ? project : undefined,
    local: fs.existsSync(local) ? local : undefined,
  };
}

function makeId(scope: HookScope, event: string, matcher: string, command: string): string {
  // Stable enough for CRUD without storing IDs in settings.json.
  const buf = Buffer.from(`${scope}|${event}|${matcher}|${command}`).toString("base64url");
  return buf.slice(0, 16);
}

function harvest(scope: HookScope, scopePath: string, settings: HookFileShape): HookEntry[] {
  const out: HookEntry[] = [];
  const hooks = settings?.hooks;
  if (!hooks || typeof hooks !== "object") return out;

  for (const [event, list] of Object.entries(hooks)) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const matcher = item?.matcher ?? "*";
      const innerHooks = item?.hooks ?? [];
      for (const h of innerHooks) {
        if (!h?.command) continue;
        out.push({
          scope,
          scopePath,
          event: event as HookEvent,
          matcher: String(matcher),
          command: h.command,
          type: h.type || "command",
          id: makeId(scope, event, String(matcher), h.command),
        });
      }
    }
  }
  return out;
}

export function listHooks(options?: { cwd?: string }): HooksReport {
  const cwd = options?.cwd ?? process.cwd();
  const projectPaths = projectSettingsPaths(cwd);

  const userData = readSettings(USER_SETTINGS);
  const projectData = projectPaths.project ? readSettings(projectPaths.project) : null;
  const localData = projectPaths.local ? readSettings(projectPaths.local) : null;

  const hooks: HookEntry[] = [];
  if (userData) hooks.push(...harvest("user", USER_SETTINGS, userData));
  if (projectData && projectPaths.project) hooks.push(...harvest("project", projectPaths.project, projectData));
  if (localData && projectPaths.local) hooks.push(...harvest("local", projectPaths.local, localData));

  const byEvent: Partial<Record<HookEvent, HookEntry[]>> = {};
  for (const h of hooks) {
    if (!byEvent[h.event]) byEvent[h.event] = [];
    byEvent[h.event]!.push(h);
  }

  // Detect identical-command duplicates across scopes — they all run, which is rarely intended.
  const groups = new Map<string, HookEntry[]>();
  for (const h of hooks) {
    const key = `${h.event}|${h.matcher}|${h.command}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(h);
  }
  const duplicates = Array.from(groups.values()).filter(g => g.length > 1).map(g => ({ command: g[0].command, instances: g }));

  const scopes: Array<{ scope: HookScope; path: string; exists: boolean; hookCount: number }> = [
    { scope: "user", path: USER_SETTINGS, exists: !!userData, hookCount: userData ? harvest("user", USER_SETTINGS, userData).length : 0 },
  ];
  if (projectPaths.project) {
    scopes.push({ scope: "project", path: projectPaths.project, exists: !!projectData, hookCount: projectData ? harvest("project", projectPaths.project, projectData).length : 0 });
  }
  if (projectPaths.local) {
    scopes.push({ scope: "local", path: projectPaths.local, exists: !!localData, hookCount: localData ? harvest("local", projectPaths.local, localData).length : 0 });
  }

  return { hooks, byEvent, duplicates, scopes };
}

export interface HookValidation {
  id: string;
  ok: boolean;
  warnings: string[];
}

export function validateHooks(report: HooksReport): HookValidation[] {
  const out: HookValidation[] = [];
  for (const h of report.hooks) {
    const warnings: string[] = [];

    if (!HOOK_EVENTS.includes(h.event)) {
      warnings.push(`Unknown event '${h.event}'. Valid events: ${HOOK_EVENTS.join(", ")}.`);
    }

    if (h.matcher !== "*" && !/^[A-Za-z*?\[\]\-_, /]+$/.test(h.matcher)) {
      warnings.push(`Matcher '${h.matcher}' contains unusual characters — verify Claude Code accepts it.`);
    }

    // Look for the executable in the command. If it's a simple binary, check $PATH.
    const firstToken = h.command.trim().split(/\s+/)[0];
    if (firstToken && !firstToken.startsWith("/") && !firstToken.startsWith("./") && !firstToken.startsWith("$")) {
      // Strip leading shell prefix (sh -c '...') etc.
      if (firstToken !== "sh" && firstToken !== "bash" && firstToken !== "zsh" && firstToken !== "node" && firstToken !== "python3" && firstToken !== "npx" && firstToken !== "echo" && firstToken !== "cat" && firstToken !== "true" && firstToken !== "false") {
        // Best-effort PATH check.
        const pathEnv = process.env.PATH || "";
        const found = pathEnv.split(":").some(dir => {
          try { return fs.existsSync(path.join(dir, firstToken)); } catch { return false; }
        });
        if (!found) {
          warnings.push(`Binary '${firstToken}' not found on PATH — hook will fail unless the command is shell-built-in or the path is later resolved.`);
        }
      }
    }

    if (h.event === "SessionStart" && /\bcct\b|\bclaude-code-toolkit\b/.test(h.command) && h.command.length > 200) {
      warnings.push("Long SessionStart hook — consider moving the logic into a script and invoking it from the hook to keep settings.json readable.");
    }

    out.push({ id: h.id, ok: warnings.length === 0, warnings });
  }
  return out;
}

export interface HookTemplate {
  id: string;
  event: HookEvent;
  matcher: string;
  description: string;
  command: string;
}

export function listTemplates(): HookTemplate[] {
  return [
    {
      id: "auto-fix-on-start",
      event: "SessionStart",
      matcher: "*",
      description: "Scrub oversized images/PDFs from all sessions before Claude Code reads them (prevents #13518 wedges).",
      command: "npx -y -q @asifkibria/claude-code-toolkit fix --no-backup >/dev/null 2>&1 || true",
    },
    {
      id: "block-claude-md-write",
      event: "PostToolUse",
      matcher: "Write",
      description: "Refuse writes to CLAUDE.md (lock down memory edits).",
      command: `sh -c 'echo "$TOOL_INPUT" | grep -qi "CLAUDE.md" && exit 2 || exit 0'`,
    },
    {
      id: "log-bash-commands",
      event: "PreToolUse",
      matcher: "Bash",
      description: "Append every Bash invocation to ~/.claude/audit.log for review.",
      command: `sh -c 'echo "$(date -u +%FT%TZ) $TOOL_INPUT" >> "$HOME/.claude/audit.log"'`,
    },
    {
      id: "redact-secrets-on-stop",
      event: "Stop",
      matcher: "*",
      description: "Run cct security-scan after every conversation stops.",
      command: "npx -y -q @asifkibria/claude-code-toolkit security-scan >/dev/null 2>&1 || true",
    },
    {
      id: "delete-old-traces",
      event: "SessionEnd",
      matcher: "*",
      description: "Delete debug logs and shell snapshots older than 24h.",
      command: `sh -c 'find ~/.claude/debug -name "*.txt" -mtime +1 -delete 2>/dev/null; find ~/.claude/shell-snapshots -name "*.sh" -mtime +1 -delete 2>/dev/null; exit 0'`,
    },
    {
      id: "snapshot-pre-compact",
      event: "PreCompact",
      matcher: "*",
      description: "Snapshot the conversation file before auto-compact runs (so you can restore it).",
      command: `sh -c 'mkdir -p ~/.claude/pre-compact-snapshots && cp -p "$SESSION_FILE" "$HOME/.claude/pre-compact-snapshots/$(date -u +%FT%TZ)-$(basename "$SESSION_FILE")" 2>/dev/null; exit 0'`,
    },
  ];
}

export function addHook(scope: HookScope, event: HookEvent, matcher: string, command: string, options?: { cwd?: string }): HookEntry {
  const targetPath = resolveScopePath(scope, options?.cwd);
  const data: HookFileShape = readSettings(targetPath) ?? {};
  if (!data.hooks) data.hooks = {};
  if (!Array.isArray(data.hooks[event])) data.hooks[event] = [];

  // Prefer adding to an existing matcher block when one exists.
  let bucket = data.hooks[event].find(b => (b?.matcher ?? "*") === matcher);
  if (!bucket) {
    bucket = { matcher, hooks: [] };
    data.hooks[event].push(bucket);
  }
  if (!Array.isArray(bucket.hooks)) bucket.hooks = [];

  bucket.hooks.push({ type: "command", command });
  writeSettings(targetPath, data);

  return {
    scope,
    scopePath: targetPath,
    event,
    matcher,
    command,
    type: "command",
    id: makeId(scope, event, matcher, command),
  };
}

export function removeHook(id: string, options?: { cwd?: string }): { ok: boolean; removed?: HookEntry; reason?: string } {
  const report = listHooks({ cwd: options?.cwd });
  const target = report.hooks.find(h => h.id === id);
  if (!target) return { ok: false, reason: "Hook not found by id" };

  const data = readSettings(target.scopePath);
  if (!data || !data.hooks?.[target.event]) return { ok: false, reason: "settings.json no longer contains the hook" };

  for (const block of data.hooks[target.event]) {
    if ((block?.matcher ?? "*") !== target.matcher) continue;
    const before = (block.hooks || []).length;
    block.hooks = (block.hooks || []).filter(h => !(h?.command === target.command));
    if (block.hooks.length === before) continue;
    // Drop empty matcher blocks for cleanliness.
    if (block.hooks.length === 0) {
      data.hooks[target.event] = data.hooks[target.event].filter(b => b !== block);
    }
    if (data.hooks[target.event].length === 0) {
      delete data.hooks[target.event];
    }
    writeSettings(target.scopePath, data);
    return { ok: true, removed: target };
  }

  return { ok: false, reason: "Could not find a matching command in the matcher block" };
}

function resolveScopePath(scope: HookScope, cwd?: string): string {
  if (scope === "user") return USER_SETTINGS;
  const dir = cwd ?? process.cwd();
  if (scope === "project") return path.join(dir, ".claude", "settings.json");
  return path.join(dir, ".claude", "settings.local.json");
}

export function formatHooksReport(report: HooksReport, validations?: HookValidation[]): string {
  if (report.hooks.length === 0) {
    let out = "No hooks configured.\n";
    out += "Scopes:\n";
    for (const s of report.scopes) out += `  - ${s.scope.padEnd(8)} ${s.path}  ${s.exists ? "(exists, no hooks)" : "(missing)"}\n`;
    out += "\nList templates with: cct hooks templates\n";
    return out;
  }

  const validationMap = new Map<string, HookValidation>(validations ? validations.map(v => [v.id, v]) : []);
  let out = `Hooks (${report.hooks.length} across ${report.scopes.filter(s => s.exists && s.hookCount > 0).length} scope(s))\n`;
  out += "─".repeat(60) + "\n";

  for (const h of report.hooks) {
    const v = validationMap.get(h.id);
    const status = v ? (v.ok ? "\x1b[32m✓\x1b[0m" : "\x1b[33m!\x1b[0m") : " ";
    const cmd = h.command.length > 80 ? h.command.slice(0, 77) + "..." : h.command;
    out += `${status} [${h.scope}] ${h.event} ${h.matcher === "*" ? "" : `(${h.matcher})`}\n`;
    out += `   ${cmd}\n`;
    out += `   id: ${h.id}\n`;
    if (v && v.warnings.length > 0) {
      for (const w of v.warnings) out += `   \x1b[33m! ${w}\x1b[0m\n`;
    }
    out += "\n";
  }

  if (report.duplicates.length > 0) {
    out += `\x1b[33m${report.duplicates.length} duplicate hook(s) found:\x1b[0m\n`;
    for (const d of report.duplicates) {
      const cmd = d.command.length > 60 ? d.command.slice(0, 57) + "..." : d.command;
      out += `  • ${cmd} (in: ${d.instances.map(i => i.scope).join(", ")})\n`;
    }
  }
  return out;
}

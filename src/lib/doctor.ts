import * as fs from "fs";
import * as path from "path";
import * as os from "os";

const CLAUDE_DIR = path.join(os.homedir(), ".claude");
const PROJECTS_DIR = path.join(CLAUDE_DIR, "projects");

export type DoctorSeverity = "critical" | "warning" | "info";

export interface DoctorFinding {
  severity: DoctorSeverity;
  category: string;          // 'corruption' | 'orphan' | 'index' | 'oversized' | 'stale-state' | ...
  title: string;
  detail: string;
  /** Filesystem path that triggered the finding (if applicable). */
  target?: string;
  /** Project (decoded from the directory name) and session id when relevant. */
  project?: string;
  sessionId?: string;
  /** Suggested action — populated when --repair would be safe. */
  fix?: { id: string; description: string };
}

/** Claude Code encodes project paths by replacing '/' with '-' and stripping
 *  the leading slash. Reverse that for human-readable display. */
function decodeProjectPath(name: string): string {
  // Heuristic: only treat as a path if it looks like one (starts with '-' and has '-' separators).
  if (!name.startsWith("-")) return name;
  return "/" + name.slice(1).replace(/-/g, "/");
}

export interface DoctorReport {
  findings: DoctorFinding[];
  scanned: { sessions: number; projectDirs: number; subagentDirs: number };
  generatedAt: string;
}

export interface DoctorRepairResult {
  attempted: number;
  succeeded: number;
  failed: number;
  errors: string[];
  /** Per-finding outcome for traceability. */
  perFinding: Array<{ id: string; ok: boolean; message: string }>;
}

interface SessionFile {
  filePath: string;
  project: string;
  sessionId: string;
  size: number;
  mtime: Date;
}

function listSessionFiles(projectsDir: string): { sessions: SessionFile[]; projectDirs: string[] } {
  const sessions: SessionFile[] = [];
  const projectDirs: string[] = [];
  if (!fs.existsSync(projectsDir)) return { sessions, projectDirs };

  for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const projPath = path.join(projectsDir, entry.name);
    projectDirs.push(projPath);
    try {
      for (const f of fs.readdirSync(projPath)) {
        if (!f.endsWith(".jsonl") || f.includes(".backup.")) continue;
        const full = path.join(projPath, f);
        try {
          const stat = fs.statSync(full);
          sessions.push({
            filePath: full,
            project: entry.name,
            sessionId: f.slice(0, -6),
            size: stat.size,
            mtime: stat.mtime,
          });
        } catch { /* skip */ }
      }
    } catch { /* skip */ }
  }
  return { sessions, projectDirs };
}

function listSubagentDirs(projectDirs: string[]): Array<{ path: string; sessionId: string; project: string }> {
  const out: Array<{ path: string; sessionId: string; project: string }> = [];
  for (const projPath of projectDirs) {
    try {
      for (const entry of fs.readdirSync(projPath, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        // A subagents/ dir is named after the parent session UUID.
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}/.test(entry.name)) continue;
        out.push({
          path: path.join(projPath, entry.name),
          sessionId: entry.name,
          project: path.basename(projPath),
        });
      }
    } catch { /* skip */ }
  }
  return out;
}

function quickScanJsonl(filePath: string): {
  totalLines: number;
  invalidLines: number[];
  truncatedLines: number[];
  hasOversizedContent: boolean;
} {
  const result = { totalLines: 0, invalidLines: [] as number[], truncatedLines: [] as number[], hasOversizedContent: false };
  let raw: string;
  try { raw = fs.readFileSync(filePath, "utf-8"); } catch { return result; }

  const lines = raw.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    result.totalLines++;
    try {
      const parsed = JSON.parse(line);
      // Heuristic: a thinking block that ends mid-sentence with no closing punctuation
      // and a multi-KB length is almost certainly a truncated stream.
      const message = parsed?.message;
      const content = message?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === "thinking" && typeof block.thinking === "string" && block.thinking.length > 4000) {
            const tail = block.thinking.slice(-40).trim();
            if (tail && !/[.!?>'")\]}]\s*$/.test(tail)) {
              result.truncatedLines.push(i + 1);
              break;
            }
          }
          if ((block?.type === "image" || block?.type === "document") && block?.source?.type === "base64") {
            const data = block.source.data as string | undefined;
            if (data && data.length > 200_000) {
              result.hasOversizedContent = true;
            }
          }
        }
      }
    } catch {
      result.invalidLines.push(i + 1);
    }
  }
  return result;
}

export function runDoctor(options?: { projectsDir?: string; claudeDir?: string }): DoctorReport {
  const projectsDir = options?.projectsDir ?? PROJECTS_DIR;
  // Derive claudeDir from projectsDir's parent so test fixtures stay isolated.
  // Falls back to the real ~/.claude in production.
  const claudeDir = options?.claudeDir ?? (options?.projectsDir ? path.dirname(options.projectsDir) : CLAUDE_DIR);
  const findings: DoctorFinding[] = [];

  const { sessions, projectDirs } = listSessionFiles(projectsDir);
  const sessionIds = new Set(sessions.map(s => s.sessionId));

  // 1. Per-session integrity scan.
  for (const session of sessions) {
    const scan = quickScanJsonl(session.filePath);
    const projectDecoded = decodeProjectPath(session.project);
    const sidShort = session.sessionId.slice(0, 8);

    if (scan.invalidLines.length > 0) {
      findings.push({
        severity: scan.invalidLines.length > 5 ? "critical" : "warning",
        category: "corruption",
        title: `${scan.invalidLines.length} unparseable line(s) in ${sidShort}`,
        detail: `Project: ${projectDecoded}. Lines: ${scan.invalidLines.slice(0, 10).join(", ")}${scan.invalidLines.length > 10 ? ", ..." : ""}`,
        target: session.filePath,
        project: projectDecoded,
        sessionId: session.sessionId,
        fix: { id: `repair:${session.sessionId}`, description: "Strip invalid lines (creates a backup)" },
      });
    }

    if (scan.truncatedLines.length > 0) {
      findings.push({
        severity: "warning",
        category: "truncation",
        title: `${scan.truncatedLines.length} likely-truncated thinking block(s) in ${sidShort}`,
        detail: `Project: ${projectDecoded}. Lines: ${scan.truncatedLines.slice(0, 5).join(", ")}`,
        target: session.filePath,
        project: projectDecoded,
        sessionId: session.sessionId,
      });
    }

    if (scan.hasOversizedContent) {
      findings.push({
        severity: "warning",
        category: "oversized",
        title: `Oversized image/PDF in ${sidShort}`,
        detail: `Project: ${projectDecoded}. Run \`cct fix\` to scrub. Causes Claude Code to wedge on PDF/Image errors (issue #13518).`,
        target: session.filePath,
        project: projectDecoded,
        sessionId: session.sessionId,
        fix: { id: `fix:${session.filePath}`, description: "Replace oversized base64 with placeholder text" },
      });
    }

    if (session.size > 50 * 1024 * 1024) {
      findings.push({
        severity: "warning",
        category: "size",
        title: `Session ${sidShort} is ${(session.size / 1_048_576).toFixed(1)} MB`,
        detail: `Project: ${projectDecoded}. Sessions over 50 MB risk slow loads and unbounded growth (#22365).`,
        target: session.filePath,
        project: projectDecoded,
        sessionId: session.sessionId,
      });
    }
  }

  // 2. Index-vs-disk drift.
  for (const projPath of projectDirs) {
    const indexPath = path.join(projPath, "sessions-index.json");
    if (!fs.existsSync(indexPath)) continue;
    let indexData: Record<string, unknown> | null = null;
    try { indexData = JSON.parse(fs.readFileSync(indexPath, "utf-8")); } catch {
      findings.push({
        severity: "critical",
        category: "index",
        title: `Corrupt sessions-index.json in ${path.basename(projPath)}`,
        detail: `File exists but isn't valid JSON. Claude Code may fail to enumerate sessions for this project.`,
        target: indexPath,
        fix: { id: `delete:${indexPath}`, description: "Delete the broken index — Claude Code rebuilds it on next launch" },
      });
      continue;
    }
    const entries = (indexData?.entries as Array<{ sessionId?: string }> | undefined) || [];
    const indexedIds = new Set(entries.map(e => e.sessionId).filter(Boolean) as string[]);
    const onDisk = new Set(
      fs.readdirSync(projPath)
        .filter(f => f.endsWith(".jsonl") && !f.includes(".backup."))
        .map(f => f.slice(0, -6))
    );
    const projDecoded = decodeProjectPath(path.basename(projPath));
    for (const id of indexedIds) {
      if (!onDisk.has(id)) {
        findings.push({
          severity: "warning",
          category: "index",
          title: `Index references missing session: ${id.slice(0, 8)}`,
          detail: `Project: ${projDecoded}. sessions-index.json points at a .jsonl that no longer exists.`,
          target: indexPath,
          project: projDecoded,
          sessionId: id,
        });
      }
    }
    for (const id of onDisk) {
      if (!indexedIds.has(id)) {
        findings.push({
          severity: "info",
          category: "index",
          title: `Unindexed session: ${id.slice(0, 8)}`,
          detail: `Project: ${projDecoded}. Session file exists but isn't in sessions-index.json.`,
          target: path.join(projPath, `${id}.jsonl`),
          project: projDecoded,
          sessionId: id,
        });
      }
    }
  }

  // 3. Orphaned subagents/ directories.
  const subDirs = listSubagentDirs(projectDirs);
  for (const sub of subDirs) {
    if (!sessionIds.has(sub.sessionId)) {
      let totalSize = 0;
      try {
        for (const f of fs.readdirSync(sub.path)) {
          try { totalSize += fs.statSync(path.join(sub.path, f)).size; } catch { /* skip */ }
        }
      } catch { /* skip */ }
      const projDecoded = decodeProjectPath(sub.project);
      findings.push({
        severity: "info",
        category: "orphan",
        title: `Orphaned subagents dir: ${sub.sessionId.slice(0, 8)}`,
        detail: `Project: ${projDecoded}. ${(totalSize / 1024).toFixed(1)} KB of subagent state with no parent session.`,
        target: sub.path,
        project: projDecoded,
        sessionId: sub.sessionId,
        fix: { id: `rmdir:${sub.path}`, description: "Delete the orphaned directory" },
      });
    }
  }

  // 4. Stale per-session warning state files (the #13518 culprit).
  try {
    for (const f of fs.readdirSync(claudeDir)) {
      const m = f.match(/^security_warnings_state_([0-9a-f-]{36})\.json$/);
      if (!m) continue;
      const sid = m[1];
      if (!sessionIds.has(sid)) {
        findings.push({
          severity: "warning",
          category: "stale-state",
          title: `Stale warning state for missing session ${sid.slice(0, 8)}`,
          detail: `${f} keeps Claude Code in a wedged state for a session that no longer exists.`,
          target: path.join(claudeDir, f),
          fix: { id: `unlink:${path.join(claudeDir, f)}`, description: "Delete the stale warning state file" },
        });
      }
    }
  } catch { /* skip */ }

  // Sort: critical → warning → info, with corruption first inside each tier.
  const sevOrder: Record<DoctorSeverity, number> = { critical: 0, warning: 1, info: 2 };
  findings.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity]);

  return {
    findings,
    scanned: { sessions: sessions.length, projectDirs: projectDirs.length, subagentDirs: subDirs.length },
    generatedAt: new Date().toISOString(),
  };
}

export interface DoctorRepairOptions {
  /** If provided, only repair these finding ids. Default: all repairable findings. */
  ids?: string[];
  /** Allow `delete:` and `unlink:` actions. Default true — they're additive (just remove stale state). */
  allowDeletes?: boolean;
  /** Hook to perform the actual fix-image step (so this module doesn't import scanner directly). */
  fixFile: (filePath: string, createBackup: boolean) => { fixed: boolean; backupPath?: string };
  /** Hook for repairing corrupted JSONL. */
  repairSession: (sessionPath: string) => { success: boolean; backupPath?: string };
}

export function runDoctorRepair(report: DoctorReport, options: DoctorRepairOptions): DoctorRepairResult {
  const targets = report.findings.filter(f => f.fix && (!options.ids || options.ids.includes(f.fix.id)));
  const result: DoctorRepairResult = { attempted: 0, succeeded: 0, failed: 0, errors: [], perFinding: [] };
  const allowDeletes = options.allowDeletes !== false;

  for (const finding of targets) {
    if (!finding.fix) continue;
    const id = finding.fix.id;
    result.attempted++;

    try {
      if (id.startsWith("repair:")) {
        if (!finding.target) throw new Error("missing target path");
        const r = options.repairSession(finding.target);
        if (r.success) {
          result.succeeded++;
          result.perFinding.push({ id, ok: true, message: r.backupPath ? `repaired (backup: ${r.backupPath})` : "repaired" });
        } else {
          result.failed++;
          result.perFinding.push({ id, ok: false, message: "repair failed" });
        }
      } else if (id.startsWith("fix:")) {
        if (!finding.target) throw new Error("missing target path");
        const r = options.fixFile(finding.target, true);
        if (r.fixed) {
          result.succeeded++;
          result.perFinding.push({ id, ok: true, message: r.backupPath ? `scrubbed (backup: ${r.backupPath})` : "scrubbed" });
        } else {
          result.failed++;
          result.perFinding.push({ id, ok: false, message: "scrub had no effect" });
        }
      } else if (id.startsWith("rmdir:")) {
        if (!allowDeletes) throw new Error("delete actions disabled");
        const target = id.slice("rmdir:".length);
        fs.rmSync(target, { recursive: true, force: true });
        result.succeeded++;
        result.perFinding.push({ id, ok: true, message: `removed ${target}` });
      } else if (id.startsWith("unlink:") || id.startsWith("delete:")) {
        if (!allowDeletes) throw new Error("delete actions disabled");
        const target = id.startsWith("unlink:") ? id.slice("unlink:".length) : id.slice("delete:".length);
        if (fs.existsSync(target)) fs.unlinkSync(target);
        result.succeeded++;
        result.perFinding.push({ id, ok: true, message: `removed ${target}` });
      } else {
        throw new Error(`unknown fix id: ${id}`);
      }
    } catch (err) {
      result.failed++;
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`${id}: ${msg}`);
      result.perFinding.push({ id, ok: false, message: msg });
    }
  }

  return result;
}

export function formatDoctorReport(report: DoctorReport): string {
  if (report.findings.length === 0) {
    return `\x1b[32m✓ Doctor: no findings.\x1b[0m\n  Scanned ${report.scanned.sessions} session(s) across ${report.scanned.projectDirs} project dir(s).\n`;
  }

  const sevColor: Record<DoctorSeverity, string> = {
    critical: "\x1b[31m",
    warning: "\x1b[33m",
    info: "\x1b[36m",
  };

  let out = "Doctor report\n─────────────\n";
  out += `Scanned: ${report.scanned.sessions} session(s), ${report.scanned.projectDirs} project dir(s), ${report.scanned.subagentDirs} subagent dir(s).\n`;
  out += `Findings: ${report.findings.length}\n\n`;

  for (const f of report.findings) {
    out += `${sevColor[f.severity]}[${f.severity.toUpperCase()}]\x1b[0m  ${f.title}\n`;
    out += `  ${f.detail}\n`;
    if (f.fix) out += `  → \x1b[1mFix:\x1b[0m ${f.fix.description}  (id: ${f.fix.id})\n`;
    out += "\n";
  }

  const fixable = report.findings.filter(f => f.fix).length;
  if (fixable > 0) {
    out += `\x1b[32m${fixable} finding(s) repairable. Run: cct doctor --repair\x1b[0m\n`;
  }
  return out;
}

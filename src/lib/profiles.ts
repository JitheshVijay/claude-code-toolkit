import * as fs from "fs";
import * as path from "path";
import * as os from "os";

const HOME = os.homedir();
const ACTIVE_CONFIG = path.join(HOME, ".claude.json");
const PROFILES_DIR = path.join(HOME, ".claude", "profiles");
const ACTIVE_MARKER = path.join(HOME, ".claude", "profiles", ".active");

export interface ProfileSummary {
  name: string;
  path: string;
  size: number;
  modified: Date;
  active: boolean;
  /** Best-effort summary fields read from the JSON for display purposes. */
  installMethod?: string;
  numStartups?: number;
}

function ensureProfilesDir(): void {
  fs.mkdirSync(PROFILES_DIR, { recursive: true });
}

function readActiveMarker(): string | null {
  try {
    if (!fs.existsSync(ACTIVE_MARKER)) return null;
    const v = fs.readFileSync(ACTIVE_MARKER, "utf-8").trim();
    return v || null;
  } catch { return null; }
}

function writeActiveMarker(name: string | null): void {
  ensureProfilesDir();
  if (name === null) {
    try { fs.unlinkSync(ACTIVE_MARKER); } catch { /* skip */ }
    return;
  }
  fs.writeFileSync(ACTIVE_MARKER, name, "utf-8");
}

function safeReadJson(p: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch { return null; }
}

export function listProfiles(): ProfileSummary[] {
  ensureProfilesDir();
  const active = readActiveMarker();
  const entries: ProfileSummary[] = [];

  for (const file of fs.readdirSync(PROFILES_DIR)) {
    if (!file.endsWith(".json")) continue;
    if (file.startsWith(".")) continue; // skip dotfiles like .previous-* rollback snapshots
    const name = file.slice(0, -5);
    const fullPath = path.join(PROFILES_DIR, file);
    let stat: fs.Stats;
    try { stat = fs.statSync(fullPath); } catch { continue; }
    const data = safeReadJson(fullPath);
    entries.push({
      name,
      path: fullPath,
      size: stat.size,
      modified: stat.mtime,
      active: active === name,
      installMethod: data?.installMethod as string | undefined,
      numStartups: data?.numStartups as number | undefined,
    });
  }

  entries.sort((a, b) => b.modified.getTime() - a.modified.getTime());
  return entries;
}

export function saveProfile(name: string, options?: { overwrite?: boolean }): { saved: string; bytes: number } {
  if (!isValidProfileName(name)) {
    throw new Error(`Invalid profile name '${name}'. Use letters, digits, '-' and '_' only.`);
  }
  if (!fs.existsSync(ACTIVE_CONFIG)) {
    throw new Error(`No active config at ${ACTIVE_CONFIG} — nothing to save.`);
  }
  ensureProfilesDir();

  const dest = path.join(PROFILES_DIR, `${name}.json`);
  if (fs.existsSync(dest) && !options?.overwrite) {
    throw new Error(`Profile '${name}' already exists. Pass --overwrite to replace.`);
  }
  fs.copyFileSync(ACTIVE_CONFIG, dest);
  writeActiveMarker(name);

  return { saved: dest, bytes: fs.statSync(dest).size };
}

/** Cap on the number of `.previous-*` rollback snapshots we keep. */
const MAX_PREVIOUS_BACKUPS = 10;

export function switchProfile(name: string): { from: string | null; to: string; backupPath?: string } {
  if (!isValidProfileName(name)) {
    throw new Error(`Invalid profile name '${name}'.`);
  }
  const profilePath = path.join(PROFILES_DIR, `${name}.json`);
  if (!fs.existsSync(profilePath)) {
    throw new Error(`Profile '${name}' not found. Run \`cct profile list\` to see available profiles.`);
  }

  const from = readActiveMarker();
  let backupPath: string | undefined;

  // Always snapshot the current active config before swapping it out, so the
  // user can roll back even if they never explicitly saved the old profile.
  if (fs.existsSync(ACTIVE_CONFIG)) {
    ensureProfilesDir();
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    backupPath = path.join(PROFILES_DIR, `.previous-${ts}.json`);
    fs.copyFileSync(ACTIVE_CONFIG, backupPath);
    pruneOldBackups();
  }

  fs.copyFileSync(profilePath, ACTIVE_CONFIG);
  writeActiveMarker(name);

  return { from, to: name, backupPath };
}

function pruneOldBackups(): void {
  try {
    const backups = fs.readdirSync(PROFILES_DIR)
      .filter(f => f.startsWith(".previous-") && f.endsWith(".json"))
      .map(f => {
        const full = path.join(PROFILES_DIR, f);
        try { return { full, mtime: fs.statSync(full).mtime.getTime() }; } catch { return null; }
      })
      .filter((x): x is { full: string; mtime: number } => x !== null)
      .sort((a, b) => b.mtime - a.mtime);

    for (const old of backups.slice(MAX_PREVIOUS_BACKUPS)) {
      try { fs.unlinkSync(old.full); } catch { /* best-effort */ }
    }
  } catch { /* best-effort */ }
}

export function importProfile(filePath: string, name: string, options?: { overwrite?: boolean }): { imported: string; bytes: number } {
  if (!isValidProfileName(name)) {
    throw new Error(`Invalid profile name '${name}'.`);
  }
  if (!fs.existsSync(filePath)) {
    throw new Error(`Source file not found: ${filePath}`);
  }
  // Validate it parses as JSON before copying — protects against typos.
  if (safeReadJson(filePath) === null) {
    throw new Error(`Source file is not valid JSON: ${filePath}`);
  }

  ensureProfilesDir();
  const dest = path.join(PROFILES_DIR, `${name}.json`);
  if (fs.existsSync(dest) && !options?.overwrite) {
    throw new Error(`Profile '${name}' already exists. Pass --overwrite to replace.`);
  }
  fs.copyFileSync(filePath, dest);
  return { imported: dest, bytes: fs.statSync(dest).size };
}

export function deleteProfile(name: string): { deleted: string } {
  if (!isValidProfileName(name)) {
    throw new Error(`Invalid profile name '${name}'.`);
  }
  const profilePath = path.join(PROFILES_DIR, `${name}.json`);
  if (!fs.existsSync(profilePath)) {
    throw new Error(`Profile '${name}' not found.`);
  }
  fs.unlinkSync(profilePath);
  if (readActiveMarker() === name) writeActiveMarker(null);
  return { deleted: profilePath };
}

export function getActiveProfileName(): string | null {
  return readActiveMarker();
}

function isValidProfileName(name: string): boolean {
  return /^[A-Za-z0-9_-]{1,40}$/.test(name);
}

export function formatProfileList(profiles: ProfileSummary[]): string {
  if (profiles.length === 0) {
    return "No profiles saved yet. Save the active config with: cct profile save <name>\n";
  }
  let out = "Profiles\n────────\n";
  for (const p of profiles) {
    const marker = p.active ? "\x1b[32m●\x1b[0m" : " ";
    const sizeKb = (p.size / 1024).toFixed(1);
    const modified = p.modified.toISOString().slice(0, 19).replace("T", " ");
    out += `${marker} ${p.name.padEnd(20)} ${sizeKb.padStart(7)} KB  ${modified}\n`;
  }
  return out;
}

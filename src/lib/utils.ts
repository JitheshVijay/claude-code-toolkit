import * as crypto from "crypto";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function formatDate(date: Date): string {
  return date.toISOString().replace("T", " ").slice(0, 19);
}

export interface SecretPatternDef {
  name: string;
  type: string;
  regex: RegExp;
  severity: "critical" | "high" | "medium" | "low";
}

export const SECRET_PATTERNS: SecretPatternDef[] = [
  { name: "AWS Access Key ID", type: "aws_key", regex: /AKIA[0-9A-Z]{16}/g, severity: "critical" },
  { name: "AWS Secret Access Key", type: "aws_secret", regex: /(?:aws_secret_access_key|AWS_SECRET_ACCESS_KEY)['"=:\s]+([A-Za-z0-9/+=]{40})/gi, severity: "critical" },
  { name: "API Token (ghp_, xoxb-, sk-)", type: "api_token", regex: /(?:ghp_[A-Za-z0-9]{36,}|xoxb-[A-Za-z0-9-]+|xoxp-[A-Za-z0-9-]+)/g, severity: "high" },
  { name: "sk- API Key", type: "api_key", regex: /sk-[A-Za-z0-9]{20,}/g, severity: "high" },
  { name: "Private Key", type: "private_key", regex: /-----BEGIN\s+(?:RSA\s+)?PRIVATE\s+KEY-----/g, severity: "critical" },
  { name: "Connection String", type: "connection_string", regex: /(?:mongodb|postgres|mysql|redis|amqp):\/\/[^\s'"]+:[^\s'"]+@[^\s'"]+/g, severity: "high" },
  { name: "JWT Token", type: "jwt", regex: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, severity: "medium" },
  { name: "Password in Config", type: "password", regex: /(?:password|passwd|pwd)\s*[=:]\s*["'][^"']{4,}["']/gi, severity: "high" },
  { name: "Slack Token", type: "slack_token", regex: /xox[bpras]-[A-Za-z0-9-]+/g, severity: "high" },
  { name: "Generic Secret Assignment", type: "generic_secret", regex: /(?:secret|api_key|apikey|access_token)\s*[=:]\s*["'][A-Za-z0-9+/=]{16,}["']/gi, severity: "medium" },
];

export function contentHash(content: string, maxLen = 10000): string {
  return crypto.createHash("sha1").update(content.slice(0, maxLen)).digest("hex");
}

export function maskSecret(value: string): string {
  if (value.length <= 8) return "****";
  return value.slice(0, 4) + "****" + value.slice(-4);
}

export function openBrowser(url: string): void {
  const { execFile } = require("child_process");
  const platform = process.platform;
  if (platform === "darwin") {
    execFile("open", [url], () => { });
  } else if (platform === "win32") {
    execFile("cmd", ["/c", "start", "", url], () => { });
  } else {
    execFile("xdg-open", [url], () => { });
  }
}

export function commandExists(command: string): boolean {
  const { execFileSync } = require("child_process");
  const fs = require("fs");
  const path = require("path");
  if (path.isAbsolute(command)) {
    return fs.existsSync(command);
  }
  if (process.platform === "win32") {
    try {
      execFileSync("where", [command], { stdio: "pipe" });
      return true;
    } catch {
      return false;
    }
  }
  try {
    execFileSync("which", [command], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

export function parseIntArg(value: string | undefined, name: string): number {
  const n = parseInt(value ?? "", 10);
  if (!Number.isFinite(n)) {
    throw new Error(`Invalid value for ${name}: expected an integer, got "${value}"`);
  }
  return n;
}

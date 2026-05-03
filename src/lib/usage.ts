import * as fs from "fs";
import * as path from "path";
import * as os from "os";

const CLAUDE_DIR = path.join(os.homedir(), ".claude");
const PROJECTS_DIR = path.join(CLAUDE_DIR, "projects");

// Per-million-token prices in USD. These are *approximate* PAYG API prices —
// they will drift from the live Anthropic pricing page over time, and they do
// not reflect Pro/Max plan flat rates or enterprise contracts. Treat the
// resulting cost figures as an upper-bound estimate, not a billing source.
//
// Pricing model used:
//   input            = listed input rate
//   output           = listed output rate
//   cache read       = 10% of input rate (matches Anthropic's documented ratio)
//   cache write      = 1.25x input rate (matches Anthropic's documented ratio)
//   server tool use  = not priced here (flat per-call, varies by feature)
export interface ModelPrice {
  input: number;   // $ / 1M tokens
  output: number;  // $ / 1M tokens
  cacheRead: number;
  cacheWrite: number;
}

const MODEL_PRICES: Record<string, ModelPrice> = {
  // Opus tier
  "claude-opus-4-7": { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  "claude-opus-4-6": { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  "claude-opus-4-5": { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  "claude-opus-4": { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  "claude-3-opus": { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },

  // Sonnet tier
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-sonnet-4-5": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-sonnet-4": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-3-7-sonnet": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-3-5-sonnet": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },

  // Haiku tier
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  "claude-haiku-4": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  "claude-3-5-haiku": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  "claude-3-haiku": { input: 0.25, output: 1.25, cacheRead: 0.03, cacheWrite: 0.3 },
};

function tierForModel(model: string): "opus" | "sonnet" | "haiku" | "unknown" {
  if (/opus/i.test(model)) return "opus";
  if (/sonnet/i.test(model)) return "sonnet";
  if (/haiku/i.test(model)) return "haiku";
  return "unknown";
}

function priceFor(model: string): ModelPrice {
  if (MODEL_PRICES[model]) return MODEL_PRICES[model];

  // Fall back by tier so newly-released variants still produce sensible numbers.
  const tier = tierForModel(model);
  if (tier === "opus") return MODEL_PRICES["claude-opus-4-7"];
  if (tier === "sonnet") return MODEL_PRICES["claude-sonnet-4-6"];
  if (tier === "haiku") return MODEL_PRICES["claude-haiku-4-5"];

  // Unknown model — use Sonnet pricing as a middle-of-the-road guess.
  return MODEL_PRICES["claude-sonnet-4-6"];
}

export interface UsageBucket {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cost: number;
  messages: number;
  webSearches: number;
  webFetches: number;
}

export interface UsageReport {
  total: UsageBucket;
  byModel: Record<string, UsageBucket>;
  byProject: Record<string, UsageBucket>;
  byDay: Record<string, UsageBucket>;       // YYYY-MM-DD
  bySession: Array<{ id: string; project: string; modified: string } & UsageBucket>;
  burnRate: {
    last24h: UsageBucket;
    last7d: UsageBucket;
    last30d: UsageBucket;
    avgDaily30d: number;          // $/day
    projectedMonthly: number;     // $ projected from 30d average
  };
  filesScanned: number;
  unknownModels: string[];        // models we couldn't price exactly
  generatedAt: string;
}

function emptyBucket(): UsageBucket {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cost: 0,
    messages: 0,
    webSearches: 0,
    webFetches: 0,
  };
}

function addToBucket(target: UsageBucket, src: UsageBucket): void {
  target.inputTokens += src.inputTokens;
  target.outputTokens += src.outputTokens;
  target.cacheReadTokens += src.cacheReadTokens;
  target.cacheWriteTokens += src.cacheWriteTokens;
  target.cost += src.cost;
  target.messages += src.messages;
  target.webSearches += src.webSearches;
  target.webFetches += src.webFetches;
}

function listJsonlFiles(dir: string): string[] {
  const out: string[] = [];
  try {
    const projects = fs.readdirSync(dir, { withFileTypes: true });
    for (const proj of projects) {
      if (!proj.isDirectory()) continue;
      const projPath = path.join(dir, proj.name);
      try {
        for (const entry of fs.readdirSync(projPath)) {
          if (!entry.endsWith(".jsonl") || entry.includes(".backup.")) continue;
          out.push(path.join(projPath, entry));
        }
      } catch { /* skip */ }
    }
  } catch { /* skip */ }
  return out;
}

export interface UsageOptions {
  projectsDir?: string;
  /** If provided, only include records with timestamp >= this Date (UTC). */
  since?: Date;
  /** Hard cap on number of session-detail rows. */
  sessionLimit?: number;
}

export function generateUsageReport(options: UsageOptions = {}): UsageReport {
  const projectsDir = options.projectsDir ?? PROJECTS_DIR;
  const sessionLimit = options.sessionLimit ?? 200;
  const since = options.since;

  const total = emptyBucket();
  const byModel: Record<string, UsageBucket> = {};
  const byProject: Record<string, UsageBucket> = {};
  const byDay: Record<string, UsageBucket> = {};
  const sessions = new Map<string, { id: string; project: string; modified: string; bucket: UsageBucket }>();
  const unknownModels = new Set<string>();

  const files = listJsonlFiles(projectsDir);

  for (const filePath of files) {
    let raw: string;
    try { raw = fs.readFileSync(filePath, "utf-8"); } catch { continue; }

    const projectName = path.basename(path.dirname(filePath));
    const sessionId = path.basename(filePath, ".jsonl");
    let stat: fs.Stats | null = null;
    try { stat = fs.statSync(filePath); } catch { /* skip */ }

    const sessionBucket = emptyBucket();

    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let entry: Record<string, unknown>;
      try { entry = JSON.parse(trimmed); } catch { continue; }

      if (entry.type !== "assistant") continue;

      const tsRaw = entry.timestamp as string | undefined;
      const ts = tsRaw ? new Date(tsRaw) : null;
      if (since && ts && ts < since) continue;

      const message = entry.message as Record<string, unknown> | undefined;
      const usage = message?.usage as Record<string, unknown> | undefined;
      if (!usage) continue;

      const model = (message?.model as string | undefined) || "unknown";
      const price = priceFor(model);
      if (!MODEL_PRICES[model] && tierForModel(model) === "unknown") {
        unknownModels.add(model);
      }

      const inputT = Number(usage.input_tokens || 0);
      const outputT = Number(usage.output_tokens || 0);
      const cacheReadT = Number(usage.cache_read_input_tokens || 0);
      const cacheWriteT = Number(usage.cache_creation_input_tokens || 0);

      const stu = (usage.server_tool_use as Record<string, unknown> | undefined) || {};
      const webSearches = Number(stu.web_search_requests || 0);
      const webFetches = Number(stu.web_fetch_requests || 0);

      const cost =
        (inputT / 1_000_000) * price.input +
        (outputT / 1_000_000) * price.output +
        (cacheReadT / 1_000_000) * price.cacheRead +
        (cacheWriteT / 1_000_000) * price.cacheWrite;

      const event: UsageBucket = {
        inputTokens: inputT,
        outputTokens: outputT,
        cacheReadTokens: cacheReadT,
        cacheWriteTokens: cacheWriteT,
        cost,
        messages: 1,
        webSearches,
        webFetches,
      };

      addToBucket(total, event);
      if (!byModel[model]) byModel[model] = emptyBucket();
      addToBucket(byModel[model], event);
      if (!byProject[projectName]) byProject[projectName] = emptyBucket();
      addToBucket(byProject[projectName], event);

      if (ts) {
        const dayKey = ts.toISOString().slice(0, 10);
        if (!byDay[dayKey]) byDay[dayKey] = emptyBucket();
        addToBucket(byDay[dayKey], event);
      }

      addToBucket(sessionBucket, event);
    }

    if (sessionBucket.messages > 0) {
      sessions.set(sessionId, {
        id: sessionId,
        project: projectName,
        modified: stat ? stat.mtime.toISOString() : new Date().toISOString(),
        bucket: sessionBucket,
      });
    }
  }

  const bySession = Array.from(sessions.values())
    .sort((a, b) => b.bucket.cost - a.bucket.cost)
    .slice(0, sessionLimit)
    .map(s => ({ id: s.id, project: s.project, modified: s.modified, ...s.bucket }));

  const burnRate = computeBurnRate(byDay);

  return {
    total,
    byModel,
    byProject,
    byDay,
    bySession,
    burnRate,
    filesScanned: files.length,
    unknownModels: Array.from(unknownModels),
    generatedAt: new Date().toISOString(),
  };
}

function computeBurnRate(byDay: Record<string, UsageBucket>): UsageReport["burnRate"] {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const last24h = emptyBucket();
  const last7d = emptyBucket();
  const last30d = emptyBucket();

  for (const [dayKey, bucket] of Object.entries(byDay)) {
    const dayStart = new Date(dayKey + "T00:00:00Z").getTime();
    const age = now - dayStart;
    if (age < day) addToBucket(last24h, bucket);
    if (age < 7 * day) addToBucket(last7d, bucket);
    if (age < 30 * day) addToBucket(last30d, bucket);
  }

  const avgDaily30d = last30d.cost / 30;
  const projectedMonthly = avgDaily30d * 30;

  return { last24h, last7d, last30d, avgDaily30d, projectedMonthly };
}

export function formatUsageReport(report: UsageReport, options?: { topN?: number }): string {
  const topN = options?.topN ?? 10;

  const fmtUsd = (n: number) => `$${n.toFixed(2)}`;
  const fmtTok = (n: number) => n.toLocaleString();

  let out = "";
  out += "╔══════════════════════════════════════════════╗\n";
  out += "║              USAGE REPORT                    ║\n";
  out += "╚══════════════════════════════════════════════╝\n\n";

  out += `Files scanned: ${report.filesScanned}\n`;
  out += `Generated: ${report.generatedAt}\n\n`;

  out += "Lifetime totals\n";
  out += "───────────────\n";
  out += `  Input tokens:        ${fmtTok(report.total.inputTokens)}\n`;
  out += `  Output tokens:       ${fmtTok(report.total.outputTokens)}\n`;
  out += `  Cache read tokens:   ${fmtTok(report.total.cacheReadTokens)}\n`;
  out += `  Cache write tokens:  ${fmtTok(report.total.cacheWriteTokens)}\n`;
  out += `  Assistant messages:  ${fmtTok(report.total.messages)}\n`;
  out += `  Web searches:        ${fmtTok(report.total.webSearches)}\n`;
  out += `  Web fetches:         ${fmtTok(report.total.webFetches)}\n`;
  out += `  Estimated cost:      \x1b[36m${fmtUsd(report.total.cost)}\x1b[0m\n\n`;

  out += "Burn rate\n";
  out += "─────────\n";
  out += `  Last 24h:           ${fmtUsd(report.burnRate.last24h.cost)} (${fmtTok(report.burnRate.last24h.messages)} msg)\n`;
  out += `  Last 7d:            ${fmtUsd(report.burnRate.last7d.cost)} (${fmtTok(report.burnRate.last7d.messages)} msg)\n`;
  out += `  Last 30d:           ${fmtUsd(report.burnRate.last30d.cost)} (${fmtTok(report.burnRate.last30d.messages)} msg)\n`;
  out += `  Avg daily (30d):    ${fmtUsd(report.burnRate.avgDaily30d)}\n`;
  out += `  Projected monthly:  \x1b[33m${fmtUsd(report.burnRate.projectedMonthly)}\x1b[0m\n\n`;

  const modelEntries = Object.entries(report.byModel).sort((a, b) => b[1].cost - a[1].cost);
  if (modelEntries.length > 0) {
    out += "By model\n";
    out += "────────\n";
    for (const [model, bucket] of modelEntries) {
      out += `  ${model.padEnd(28)} ${fmtUsd(bucket.cost).padStart(9)}  (${fmtTok(bucket.messages)} msg)\n`;
    }
    out += "\n";
  }

  const projectEntries = Object.entries(report.byProject).sort((a, b) => b[1].cost - a[1].cost).slice(0, topN);
  if (projectEntries.length > 0) {
    out += `Top ${projectEntries.length} projects by cost\n`;
    out += "──────────────────────\n";
    for (const [project, bucket] of projectEntries) {
      const display = project.length > 40 ? project.slice(0, 37) + "..." : project;
      out += `  ${display.padEnd(40)} ${fmtUsd(bucket.cost).padStart(9)}  (${fmtTok(bucket.messages)} msg)\n`;
    }
    out += "\n";
  }

  if (report.unknownModels.length > 0) {
    out += `\x1b[33mNote:\x1b[0m unknown model(s) priced via tier fallback or Sonnet default: ${report.unknownModels.join(", ")}\n`;
  }

  out += "\n";
  out += "\x1b[33m⚠ Disclaimer:\x1b[0m these are *upper-bound PAYG estimates*. They do NOT reflect:\n";
  out += "  • Pro / Max / Team plan flat rates (your actual bill is the plan price, not these numbers)\n";
  out += "  • Enterprise contracts or volume discounts\n";
  out += "  • Free credits, prompt caching savings beyond the documented ratio, or service-tier multipliers\n";
  out += "Use \x1b[1mconsole.anthropic.com\x1b[0m for authoritative billing.\n";

  return out;
}

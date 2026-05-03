import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { generateUsageReport, formatUsageReport } from "../lib/usage.js";

const TMP = path.join(os.tmpdir(), `cct-usage-test-${process.pid}`);

function writeJsonl(project: string, sessionId: string, lines: object[]): string {
  const dir = path.join(TMP, project);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${sessionId}.jsonl`);
  fs.writeFileSync(filePath, lines.map(l => JSON.stringify(l)).join("\n"));
  return filePath;
}

function assistant(model: string, usage: Record<string, unknown>, ts?: string) {
  return {
    type: "assistant",
    timestamp: ts ?? new Date().toISOString(),
    message: { role: "assistant", model, usage },
  };
}

describe("usage report", () => {
  beforeEach(() => {
    if (fs.existsSync(TMP)) fs.rmSync(TMP, { recursive: true });
    fs.mkdirSync(TMP, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(TMP)) fs.rmSync(TMP, { recursive: true });
  });

  it("returns zeros when no JSONL files exist", () => {
    const report = generateUsageReport({ projectsDir: TMP });
    expect(report.filesScanned).toBe(0);
    expect(report.total.cost).toBe(0);
    expect(report.total.messages).toBe(0);
  });

  it("ignores user/system messages and rows without a usage field", () => {
    writeJsonl("p", "s1", [
      { type: "user", message: { role: "user", content: [] } },
      { type: "assistant", message: { role: "assistant", model: "claude-opus-4-7" } }, // no usage → skip
    ]);
    const report = generateUsageReport({ projectsDir: TMP });
    expect(report.filesScanned).toBe(1);
    expect(report.total.messages).toBe(0);
    expect(report.total.cost).toBe(0);
  });

  it("computes opus pricing correctly: 1M input tokens => $15", () => {
    writeJsonl("p", "s1", [
      assistant("claude-opus-4-7", { input_tokens: 1_000_000, output_tokens: 0 }),
    ]);
    const report = generateUsageReport({ projectsDir: TMP });
    expect(report.total.cost).toBeCloseTo(15, 5);
  });

  it("computes sonnet pricing correctly: 1M output tokens => $15", () => {
    writeJsonl("p", "s1", [
      assistant("claude-sonnet-4-6", { input_tokens: 0, output_tokens: 1_000_000 }),
    ]);
    const report = generateUsageReport({ projectsDir: TMP });
    expect(report.total.cost).toBeCloseTo(15, 5);
  });

  it("applies cache discount: cache_read at 10% of input tier", () => {
    writeJsonl("p", "s1", [
      assistant("claude-opus-4-7", { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1_000_000 }),
    ]);
    const report = generateUsageReport({ projectsDir: TMP });
    expect(report.total.cost).toBeCloseTo(1.5, 5);
  });

  it("aggregates by model and project", () => {
    writeJsonl("alpha", "s1", [
      assistant("claude-opus-4-7", { input_tokens: 100, output_tokens: 200 }),
    ]);
    writeJsonl("beta", "s2", [
      assistant("claude-sonnet-4-6", { input_tokens: 1000, output_tokens: 0 }),
    ]);
    const report = generateUsageReport({ projectsDir: TMP });
    expect(Object.keys(report.byModel).sort()).toEqual(["claude-opus-4-7", "claude-sonnet-4-6"]);
    expect(Object.keys(report.byProject).sort()).toEqual(["alpha", "beta"]);
    expect(report.byProject.alpha.messages).toBe(1);
    expect(report.byProject.beta.messages).toBe(1);
  });

  it("respects the `since` filter", () => {
    const old = "2024-01-01T00:00:00Z";
    const recent = new Date(Date.now() - 60_000).toISOString();
    writeJsonl("p", "s1", [
      assistant("claude-opus-4-7", { input_tokens: 1000, output_tokens: 0 }, old),
      assistant("claude-opus-4-7", { input_tokens: 1000, output_tokens: 0 }, recent),
    ]);
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const report = generateUsageReport({ projectsDir: TMP, since });
    expect(report.total.messages).toBe(1);
  });

  it("falls back to tier pricing for unknown opus variants", () => {
    writeJsonl("p", "s1", [
      assistant("claude-opus-9-9-future", { input_tokens: 1_000_000, output_tokens: 0 }),
    ]);
    const report = generateUsageReport({ projectsDir: TMP });
    // Unknown variants matching /opus/i → opus tier ($15/M input).
    expect(report.total.cost).toBeCloseTo(15, 5);
  });

  it("formatUsageReport always includes the upper-bound disclaimer", () => {
    writeJsonl("p", "s1", [assistant("claude-opus-4-7", { input_tokens: 100 })]);
    const report = generateUsageReport({ projectsDir: TMP });
    const text = formatUsageReport(report);
    expect(text).toMatch(/upper-bound PAYG estimates/i);
    expect(text).toMatch(/console\.anthropic\.com/);
  });

  it("burn-rate buckets respect the 24h / 7d / 30d windows", () => {
    const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();
    writeJsonl("p", "s1", [
      assistant("claude-opus-4-7", { input_tokens: 1000 }, daysAgo(0)),    // last 24h
      assistant("claude-opus-4-7", { input_tokens: 1000 }, daysAgo(3)),    // 7d
      assistant("claude-opus-4-7", { input_tokens: 1000 }, daysAgo(20)),   // 30d
      assistant("claude-opus-4-7", { input_tokens: 1000 }, daysAgo(45)),   // outside 30d
    ]);
    const report = generateUsageReport({ projectsDir: TMP });
    expect(report.burnRate.last24h.messages).toBe(1);
    expect(report.burnRate.last7d.messages).toBeGreaterThanOrEqual(2);
    expect(report.burnRate.last30d.messages).toBeGreaterThanOrEqual(3);
  });
});

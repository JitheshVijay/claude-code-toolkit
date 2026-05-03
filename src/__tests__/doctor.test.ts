import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { runDoctor, runDoctorRepair } from "../lib/doctor.js";

const TMP = path.join(os.tmpdir(), `cct-doctor-test-${process.pid}`);

function makeProjectDir(name: string): string {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function writeJsonl(project: string, sessionId: string, content: string): string {
  const dir = makeProjectDir(project);
  const filePath = path.join(dir, `${sessionId}.jsonl`);
  fs.writeFileSync(filePath, content);
  return filePath;
}

describe("doctor", () => {
  beforeEach(() => {
    if (fs.existsSync(TMP)) fs.rmSync(TMP, { recursive: true });
    fs.mkdirSync(TMP, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(TMP)) fs.rmSync(TMP, { recursive: true });
  });

  it("returns no findings for an empty projects directory", () => {
    const report = runDoctor({ projectsDir: TMP });
    expect(report.findings).toEqual([]);
    expect(report.scanned.sessions).toBe(0);
  });

  it("flags unparseable lines as corruption", () => {
    writeJsonl("p", "11111111-1111-4111-8111-111111111111",
      JSON.stringify({ type: "user", message: { role: "user" } }) + "\nnot json at all\nmore garbage");
    const report = runDoctor({ projectsDir: TMP });
    const corruption = report.findings.filter(f => f.category === "corruption");
    expect(corruption.length).toBeGreaterThan(0);
    expect(corruption[0].fix?.id.startsWith("repair:")).toBe(true);
  });

  it("flags oversized base64 images and offers a fix", () => {
    const big = "A".repeat(250_000);
    const line = JSON.stringify({
      type: "assistant",
      message: { role: "assistant", content: [{ type: "image", source: { type: "base64", data: big } }] },
    });
    writeJsonl("p", "22222222-2222-4222-8222-222222222222", line);
    const report = runDoctor({ projectsDir: TMP });
    const oversized = report.findings.filter(f => f.category === "oversized");
    expect(oversized.length).toBe(1);
    expect(oversized[0].fix?.id.startsWith("fix:")).toBe(true);
  });

  it("flags orphaned subagent dirs (no parent session JSONL)", () => {
    const proj = makeProjectDir("p");
    fs.mkdirSync(path.join(proj, "33333333-3333-4333-8333-333333333333"));
    fs.writeFileSync(path.join(proj, "33333333-3333-4333-8333-333333333333", "x.json"), "{}");
    // No parent .jsonl — should be detected as orphan.
    const report = runDoctor({ projectsDir: TMP });
    const orphans = report.findings.filter(f => f.category === "orphan");
    expect(orphans.length).toBe(1);
    expect(orphans[0].fix?.id.startsWith("rmdir:")).toBe(true);
  });

  it("flags index drift (indexed session missing on disk)", () => {
    const proj = makeProjectDir("p");
    fs.writeFileSync(path.join(proj, "sessions-index.json"), JSON.stringify({
      entries: [{ sessionId: "44444444-4444-4444-4444-444444444444" }],
    }));
    const report = runDoctor({ projectsDir: TMP });
    const indexFindings = report.findings.filter(f => f.category === "index");
    expect(indexFindings.some(f => f.title.includes("missing session"))).toBe(true);
  });

  it("does not flag healthy sessions", () => {
    const line = JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: "hi" }] } });
    writeJsonl("p", "55555555-5555-4555-8555-555555555555", line);
    const report = runDoctor({ projectsDir: TMP });
    expect(report.findings).toEqual([]);
  });

  it("repair is a no-op when ids list is empty", () => {
    const report = runDoctor({ projectsDir: TMP });
    const result = runDoctorRepair(report, {
      ids: [],
      fixFile: () => ({ fixed: false }),
      repairSession: () => ({ success: false }),
    });
    expect(result.attempted).toBe(0);
  });

  it("repair refuses delete actions when allowDeletes is false", () => {
    const proj = makeProjectDir("p");
    fs.mkdirSync(path.join(proj, "66666666-6666-4666-8666-666666666666"));
    fs.writeFileSync(path.join(proj, "66666666-6666-4666-8666-666666666666", "x.json"), "{}");
    const report = runDoctor({ projectsDir: TMP });
    const result = runDoctorRepair(report, {
      allowDeletes: false,
      fixFile: () => ({ fixed: false }),
      repairSession: () => ({ success: false }),
    });
    // The orphan deletion should fail because deletes are disabled.
    expect(result.failed).toBeGreaterThan(0);
    expect(result.errors.some(e => /delete/i.test(e))).toBe(true);
    // The orphan dir is still on disk.
    expect(fs.existsSync(path.join(proj, "66666666-6666-4666-8666-666666666666"))).toBe(true);
  });
});

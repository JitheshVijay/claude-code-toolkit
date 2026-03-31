import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import {
  checkAlerts,
  checkQuotas,
  formatAlertsReport,
  formatQuotasReport,
} from "../lib/alerts.js";

const TEST_DIR = path.join(os.tmpdir(), "cct-alerts-test");
const PROJECTS_DIR = path.join(TEST_DIR, "projects");

function createSession(projectName: string, fileName: string, content: string, sizeOverride?: number) {
  const dir = path.join(PROJECTS_DIR, projectName);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, fileName);
  fs.writeFileSync(filePath, content, "utf-8");
  return filePath;
}

function setFileAge(filePath: string, days: number) {
  const mtime = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  fs.utimesSync(filePath, mtime, mtime);
}

describe("Alerts Module", () => {
  beforeEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
    fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
  });

  describe("checkAlerts", () => {
    it("should return empty alerts when no projects dir exists", () => {
      const result = checkAlerts(path.join(TEST_DIR, "nonexistent"));
      expect(result.alerts).toHaveLength(0);
      expect(result.critical).toBe(0);
      expect(result.warning).toBe(0);
      expect(result.info).toBe(0);
    });

    it("should return no alerts for clean small session set", () => {
      createSession("proj1", "session1.jsonl", JSON.stringify({ type: "user", message: { role: "user", content: [] } }));
      const result = checkAlerts(TEST_DIR);
      expect(result.alerts.length).toBe(0);
    });

    it("should warn when session count exceeds limit", () => {
      for (let i = 0; i < 5; i++) {
        createSession(`proj${i}`, `session${i}.jsonl`, JSON.stringify({ type: "user" }));
      }
      const result = checkAlerts(TEST_DIR, { maxSessions: 3 });
      const sessionAlert = result.alerts.find(a => a.category === "session" && a.title.includes("count"));
      expect(sessionAlert).toBeDefined();
      expect(sessionAlert!.severity).toBe("warning");
    });

    it("should detect corrupted sessions", () => {
      createSession("proj1", "corrupt.jsonl", "not valid json");
      const result = checkAlerts(TEST_DIR);
      const corruptAlert = result.alerts.find(a => a.title.includes("Corrupted"));
      expect(corruptAlert).toBeDefined();
      expect(corruptAlert!.severity).toBe("warning");
    });

    it("should detect empty sessions when more than 3 exist", () => {
      for (let i = 0; i < 4; i++) {
        createSession("proj1", `empty${i}.jsonl`, "");
      }
      const result = checkAlerts(TEST_DIR);
      const emptyAlert = result.alerts.find(a => a.title.includes("Empty"));
      expect(emptyAlert).toBeDefined();
      expect(emptyAlert!.severity).toBe("info");
    });

    it("should create info alert for old sessions", () => {
      const f = createSession("proj1", "old.jsonl", JSON.stringify({ type: "user" }));
      setFileAge(f, 100);
      const result = checkAlerts(TEST_DIR, { maxRetentionDays: 30 });
      const retentionAlert = result.alerts.find(a => a.category === "retention");
      expect(retentionAlert).toBeDefined();
      expect(retentionAlert!.severity).toBe("info");
    });

    it("should sort alerts with critical first", () => {
      for (let i = 0; i < 5; i++) {
        createSession(`proj${i}`, `s${i}.jsonl`, JSON.stringify({ type: "user" }));
      }
      const f = createSession("oldproj", "old.jsonl", JSON.stringify({ type: "user" }));
      setFileAge(f, 100);
      const result = checkAlerts(TEST_DIR, { maxSessions: 3, maxRetentionDays: 30 });
      if (result.alerts.length > 1) {
        const severityOrder = { critical: 0, warning: 1, info: 2 };
        for (let i = 0; i < result.alerts.length - 1; i++) {
          expect(severityOrder[result.alerts[i].severity]).toBeLessThanOrEqual(
            severityOrder[result.alerts[i + 1].severity]
          );
        }
      }
    });

    it("should include actionable field and action text", () => {
      for (let i = 0; i < 5; i++) {
        createSession(`proj${i}`, `s${i}.jsonl`, JSON.stringify({ type: "user" }));
      }
      const result = checkAlerts(TEST_DIR, { maxSessions: 3 });
      const actionableAlerts = result.alerts.filter(a => a.actionable);
      expect(actionableAlerts.length).toBeGreaterThan(0);
      expect(actionableAlerts[0].action).toBeTruthy();
    });

    it("should count alert severities correctly", () => {
      createSession("proj1", "corrupt.jsonl", "not valid json");
      for (let i = 0; i < 5; i++) {
        createSession(`proj${i}`, `s${i}.jsonl`, JSON.stringify({ type: "user" }));
      }
      const result = checkAlerts(TEST_DIR, { maxSessions: 3 });
      expect(result.warning).toBe(result.alerts.filter(a => a.severity === "warning").length);
      expect(result.critical).toBe(result.alerts.filter(a => a.severity === "critical").length);
      expect(result.info).toBe(result.alerts.filter(a => a.severity === "info").length);
    });
  });

  describe("checkQuotas", () => {
    it("should return empty array when no projects dir exists", () => {
      const result = checkQuotas(undefined, path.join(TEST_DIR, "nonexistent"));
      expect(result).toHaveLength(0);
    });

    it("should return quotas for storage and session count", () => {
      createSession("proj1", "s1.jsonl", JSON.stringify({ type: "user" }));
      const result = checkQuotas({ maxStorageMB: 500, maxSessions: 100 }, TEST_DIR);
      const storageQuota = result.find(q => q.name === "Storage");
      const sessionQuota = result.find(q => q.name === "Sessions");
      expect(storageQuota).toBeDefined();
      expect(sessionQuota).toBeDefined();
    });

    it("should mark quota as exceeded when over limit", () => {
      for (let i = 0; i < 5; i++) {
        createSession(`proj${i}`, `s${i}.jsonl`, JSON.stringify({ type: "user" }));
      }
      const result = checkQuotas({ maxSessions: 3 }, TEST_DIR);
      const sessionQuota = result.find(q => q.name === "Sessions");
      expect(sessionQuota!.exceeded).toBe(true);
    });

    it("should not mark quota as exceeded when under limit", () => {
      createSession("proj1", "s1.jsonl", JSON.stringify({ type: "user" }));
      const result = checkQuotas({ maxSessions: 100 }, TEST_DIR);
      const sessionQuota = result.find(q => q.name === "Sessions");
      expect(sessionQuota!.exceeded).toBe(false);
    });
  });

  describe("formatAlertsReport", () => {
    it("should show clean message when no alerts", () => {
      const report = { alerts: [], critical: 0, warning: 0, info: 0, generatedAt: new Date() };
      const output = formatAlertsReport(report);
      expect(output).toContain("No alerts");
    });

    it("should include alert title and message in output", () => {
      const report = {
        alerts: [{
          id: "test",
          severity: "warning" as const,
          category: "session" as const,
          title: "Too many sessions",
          message: "100 sessions detected.",
          timestamp: new Date(),
          actionable: true,
          action: "Run cct retention",
        }],
        critical: 0,
        warning: 1,
        info: 0,
        generatedAt: new Date(),
      };
      const output = formatAlertsReport(report);
      expect(output).toContain("Too many sessions");
      expect(output).toContain("100 sessions detected.");
    });
  });

  describe("formatQuotasReport", () => {
    it("should show no quotas message when empty", () => {
      const output = formatQuotasReport([]);
      expect(output).toContain("No quotas");
    });

    it("should include quota name and percentage", () => {
      const output = formatQuotasReport([{
        name: "Storage",
        current: 50,
        limit: 500,
        unit: "MB",
        exceeded: false,
        percentage: 10,
      }]);
      expect(output).toContain("Storage");
      expect(output).toContain("10%");
    });

    it("should indicate exceeded quotas", () => {
      const output = formatQuotasReport([{
        name: "Sessions",
        current: 150,
        limit: 100,
        unit: "sessions",
        exceeded: true,
        percentage: 150,
      }]);
      expect(output).toContain("EXCEEDED");
    });
  });
});

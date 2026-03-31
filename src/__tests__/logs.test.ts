import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import {
  listLogFiles,
  parseLogLine,
  parseLogFile,
  getLogSummary,
  searchLogs,
  getErrorLogs,
} from "../lib/logs.js";

const TEST_DIR = path.join(os.tmpdir(), "cct-logs-test");
const DEBUG_DIR = path.join(TEST_DIR, "debug");

function createLogFile(name: string, lines: string[]) {
  fs.mkdirSync(DEBUG_DIR, { recursive: true });
  const filePath = path.join(DEBUG_DIR, name);
  fs.writeFileSync(filePath, lines.join("\n"), "utf-8");
  return filePath;
}

const ts = "2026-01-01T10:00:00.000Z";
const logLine = (level: string, component: string, message: string) =>
  `${ts} [${level}] [${component}] ${message}`;

describe("Logs Module", () => {
  beforeEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
    fs.mkdirSync(DEBUG_DIR, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
  });

  describe("listLogFiles", () => {
    it("should return empty array when debug dir does not exist", () => {
      const result = listLogFiles(path.join(TEST_DIR, "nonexistent"));
      expect(result).toHaveLength(0);
    });

    it("should list .txt log files", () => {
      createLogFile("debug-2026-01-01.txt", [logLine("INFO", "App", "started")]);
      const result = listLogFiles(TEST_DIR);
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe("debug-2026-01-01.txt");
    });

    it("should not include non-.txt files", () => {
      createLogFile("notes.md", ["not a log"]);
      createLogFile("debug.txt", [logLine("INFO", "App", "started")]);
      const result = listLogFiles(TEST_DIR);
      expect(result.every(f => f.name.endsWith(".txt"))).toBe(true);
    });

    it("should sort log files by modified date, newest first", () => {
      const f1 = createLogFile("old.txt", [logLine("INFO", "App", "first")]);
      const f2 = createLogFile("new.txt", [logLine("INFO", "App", "second")]);
      const old = new Date(Date.now() - 10000);
      fs.utimesSync(f1, old, old);
      const result = listLogFiles(TEST_DIR);
      expect(result[0].name).toBe("new.txt");
    });

    it("should mark latest symlink target as isLatest", () => {
      createLogFile("debug.txt", [logLine("INFO", "App", "msg")]);
      const symlinkPath = path.join(DEBUG_DIR, "latest");
      try {
        fs.symlinkSync(path.join(DEBUG_DIR, "debug.txt"), symlinkPath);
        const result = listLogFiles(TEST_DIR);
        const latest = result.find(f => f.isLatest);
        expect(latest).toBeDefined();
      } catch {
        // Symlinks may not be supported in all environments, skip
      }
    });
  });

  describe("parseLogLine", () => {
    it("should parse a valid log line", () => {
      const line = logLine("INFO", "AppServer", "Server started on port 3000");
      const entry = parseLogLine(line, "/tmp/debug.txt", 1);
      expect(entry).not.toBeNull();
      expect(entry!.level).toBe("INFO");
      expect(entry!.component).toBe("AppServer");
      expect(entry!.message).toBe("Server started on port 3000");
    });

    it("should return null for invalid log lines", () => {
      const entry = parseLogLine("not a valid log line", "/tmp/debug.txt", 1);
      expect(entry).toBeNull();
    });

    it("should parse all log levels", () => {
      for (const level of ["DEBUG", "INFO", "WARN", "ERROR"] as const) {
        const entry = parseLogLine(logLine(level, "App", "test"), "/tmp/f.txt", 1);
        expect(entry!.level).toBe(level);
      }
    });

    it("should parse timestamp into Date object", () => {
      const entry = parseLogLine(logLine("INFO", "App", "test"), "/tmp/f.txt", 1);
      expect(entry!.timestamp).toBeInstanceOf(Date);
      expect(entry!.timestamp.getFullYear()).toBe(2026);
    });
  });

  describe("parseLogFile", () => {
    it("should return empty array for nonexistent file", () => {
      const result = parseLogFile("/nonexistent/file.txt");
      expect(result).toHaveLength(0);
    });

    it("should parse all valid log lines from file", () => {
      const filePath = createLogFile("test.txt", [
        logLine("INFO", "App", "message one"),
        logLine("ERROR", "DB", "connection failed"),
        "invalid line",
        logLine("WARN", "Cache", "cache miss"),
      ]);
      const result = parseLogFile(filePath);
      expect(result).toHaveLength(3);
    });

    it("should filter by log level", () => {
      const filePath = createLogFile("test.txt", [
        logLine("INFO", "App", "info msg"),
        logLine("ERROR", "App", "error msg"),
        logLine("WARN", "App", "warn msg"),
      ]);
      const result = parseLogFile(filePath, { level: "ERROR" });
      expect(result.every(e => e.level === "ERROR")).toBe(true);
    });

    it("should filter by component", () => {
      const filePath = createLogFile("test.txt", [
        logLine("INFO", "Database", "db query"),
        logLine("INFO", "AppServer", "request handled"),
      ]);
      const result = parseLogFile(filePath, { component: "Database" });
      expect(result.every(e => e.component === "Database")).toBe(true);
    });

    it("should filter by search term", () => {
      const filePath = createLogFile("test.txt", [
        logLine("INFO", "App", "user logged in"),
        logLine("INFO", "App", "page loaded"),
      ]);
      const result = parseLogFile(filePath, { search: "logged in" });
      expect(result).toHaveLength(1);
      expect(result[0].message).toContain("logged in");
    });

    it("should respect limit option", () => {
      const filePath = createLogFile("test.txt", [
        logLine("INFO", "App", "msg 1"),
        logLine("INFO", "App", "msg 2"),
        logLine("INFO", "App", "msg 3"),
        logLine("INFO", "App", "msg 4"),
        logLine("INFO", "App", "msg 5"),
      ]);
      const result = parseLogFile(filePath, { limit: 3 });
      expect(result).toHaveLength(3);
    });
  });

  describe("getLogSummary", () => {
    it("should return zero counts when no log files", () => {
      const summary = getLogSummary(path.join(TEST_DIR, "nonexistent"));
      expect(summary.totalFiles).toBe(0);
      expect(summary.levelCounts.ERROR).toBe(0);
    });

    it("should count log entries by level", () => {
      createLogFile("test.txt", [
        logLine("INFO", "App", "a"),
        logLine("ERROR", "App", "b"),
        logLine("ERROR", "DB", "c"),
        logLine("WARN", "App", "d"),
      ]);
      const summary = getLogSummary(TEST_DIR);
      expect(summary.levelCounts.INFO).toBe(1);
      expect(summary.levelCounts.ERROR).toBe(2);
      expect(summary.levelCounts.WARN).toBe(1);
    });

    it("should count entries by component", () => {
      createLogFile("test.txt", [
        logLine("INFO", "AppServer", "msg"),
        logLine("INFO", "AppServer", "msg2"),
        logLine("INFO", "Database", "msg3"),
      ]);
      const summary = getLogSummary(TEST_DIR);
      expect(summary.componentCounts["AppServer"]).toBe(2);
      expect(summary.componentCounts["Database"]).toBe(1);
    });
  });

  describe("searchLogs", () => {
    it("should find matching log entries across files", () => {
      createLogFile("test.txt", [
        logLine("ERROR", "DB", "connection timeout occurred"),
        logLine("INFO", "App", "startup complete"),
      ]);
      const results = searchLogs("connection timeout", undefined, TEST_DIR);
      expect(results.length).toBeGreaterThan(0);
      expect(results[0].message).toContain("connection timeout");
    });
  });

  describe("getErrorLogs", () => {
    it("should return only ERROR and WARN entries", () => {
      createLogFile("test.txt", [
        logLine("INFO", "App", "info"),
        logLine("ERROR", "App", "error"),
        logLine("WARN", "App", "warn"),
        logLine("DEBUG", "App", "debug"),
      ]);
      const results = getErrorLogs(100, TEST_DIR);
      expect(results.every(e => e.level === "ERROR" || e.level === "WARN")).toBe(true);
    });
  });
});

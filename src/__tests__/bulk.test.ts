import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

const TEST_DIR = path.join(os.tmpdir(), "cct-bulk-test");
const PROJECTS_DIR = path.join(TEST_DIR, "projects");

function createSessionFile(projectName: string, sessionId: string, content: string): string {
  const dir = path.join(PROJECTS_DIR, projectName);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${sessionId}.jsonl`);
  fs.writeFileSync(filePath, content, "utf-8");
  return filePath;
}

function setFileAge(filePath: string, days: number) {
  const mtime = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  fs.utimesSync(filePath, mtime, mtime);
}

const userMsg = () =>
  JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: "hello" }] } });

const makeSession = (id: string, project: string, filePath: string, modifiedDaysAgo = 0) => ({
  id,
  project,
  filePath,
  projectPath: path.dirname(filePath),
  sizeBytes: 100,
  messageCount: 1,
  created: new Date(Date.now() - modifiedDaysAgo * 86400000),
  modified: new Date(Date.now() - modifiedDaysAgo * 86400000),
  isCorrupted: false,
});

describe("Bulk Module", () => {
  beforeEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
    fs.mkdirSync(PROJECTS_DIR, { recursive: true });
    vi.resetModules();
  });

  afterEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
    vi.restoreAllMocks();
  });

  async function getBulkWithSessions(sessions: ReturnType<typeof makeSession>[]) {
    vi.resetModules();
    vi.doMock("../lib/session-recovery.js", () => ({
      listSessions: vi.fn().mockReturnValue(sessions),
    }));
    vi.doMock("../lib/bookmarks.js", () => ({
      getSessionTags: vi.fn().mockReturnValue(null),
      clearSessionTags: vi.fn(),
    }));
    vi.doMock("../lib/export.js", () => ({
      bulkExport: vi.fn().mockReturnValue({ exported: [], errors: [], totalMessages: 0, totalSize: 0 }),
    }));
    return import("../lib/bulk.js");
  }

  describe("bulkDelete", () => {
    it("should dry run without deleting files", async () => {
      const filePath = createSessionFile("proj1", "session-old", userMsg());
      setFileAge(filePath, 60);
      const sessions = [makeSession("session-old", "proj1", filePath, 60)];
      const { bulkDelete } = await getBulkWithSessions(sessions);

      const result = bulkDelete({ olderThanDays: 30, dryRun: true });
      expect(result.dryRun).toBe(true);
      expect(fs.existsSync(filePath)).toBe(true);
    });

    it("should default to dryRun true when not specified", async () => {
      const filePath = createSessionFile("proj1", "session-old2", userMsg());
      setFileAge(filePath, 60);
      const sessions = [makeSession("session-old2", "proj1", filePath, 60)];
      const { bulkDelete } = await getBulkWithSessions(sessions);

      const result = bulkDelete({ olderThanDays: 30 });
      expect(result.dryRun).toBe(true);
    });

    it("should skip sessions that are too recent", async () => {
      const filePath = createSessionFile("proj1", "session-recent", userMsg());
      const sessions = [makeSession("session-recent", "proj1", filePath, 0)];
      const { bulkDelete } = await getBulkWithSessions(sessions);

      const result = bulkDelete({ olderThanDays: 30, dryRun: true });
      const skipped = result.skipped.find(s => s.reason === "Too recent");
      expect(skipped).toBeDefined();
    });

    it("should include old sessions in deleted list (dry run)", async () => {
      const filePath = createSessionFile("proj1", "session-old3", userMsg());
      setFileAge(filePath, 60);
      const sessions = [makeSession("session-old3", "proj1", filePath, 60)];
      const { bulkDelete } = await getBulkWithSessions(sessions);

      const result = bulkDelete({ olderThanDays: 30, dryRun: true });
      expect(result.deleted.length).toBeGreaterThan(0);
    });

    it("should filter by project name", async () => {
      const f1 = createSessionFile("frontend-app", "session-front", userMsg());
      const f2 = createSessionFile("backend-api", "session-back", userMsg());
      setFileAge(f1, 60);
      setFileAge(f2, 60);
      const sessions = [
        makeSession("session-front", "frontend-app", f1, 60),
        makeSession("session-back", "backend-api", f2, 60),
      ];
      const { bulkDelete } = await getBulkWithSessions(sessions);

      const result = bulkDelete({ projectFilter: "frontend", dryRun: true });
      expect(result.deleted.every(d => d.file.includes("frontend"))).toBe(true);
      expect(result.deleted.length).toBe(1);
    });

    it("should skip starred sessions by default", async () => {
      vi.resetModules();
      vi.doMock("../lib/session-recovery.js", () => ({
        listSessions: vi.fn().mockReturnValue([makeSession("session-starred", "proj1", "/tmp/starred.jsonl", 60)]),
      }));
      vi.doMock("../lib/bookmarks.js", () => ({
        getSessionTags: vi.fn().mockReturnValue({ starred: true }),
        clearSessionTags: vi.fn(),
      }));
      const { bulkDelete } = await import("../lib/bulk.js");

      const result = bulkDelete({ olderThanDays: 30, dryRun: true });
      const skipped = result.skipped.find(s => s.reason === "Starred");
      expect(skipped).toBeDefined();
    });

    it("should include starred sessions when includeStarred is true", async () => {
      vi.resetModules();
      const filePath = createSessionFile("proj1", "session-starred2", userMsg());
      setFileAge(filePath, 60);
      vi.doMock("../lib/session-recovery.js", () => ({
        listSessions: vi.fn().mockReturnValue([makeSession("session-starred2", "proj1", filePath, 60)]),
      }));
      vi.doMock("../lib/bookmarks.js", () => ({
        getSessionTags: vi.fn().mockReturnValue({ starred: true }),
        clearSessionTags: vi.fn(),
      }));
      const { bulkDelete } = await import("../lib/bulk.js");

      const result = bulkDelete({ olderThanDays: 30, dryRun: true, includeStarred: true });
      expect(result.deleted.length).toBeGreaterThan(0);
    });
  });

  describe("bulkArchiveSessions", () => {
    it("should dry run without moving files", async () => {
      const filePath = createSessionFile("proj1", "session-arc", userMsg());
      setFileAge(filePath, 60);
      const sessions = [makeSession("session-arc", "proj1", filePath, 60)];
      const { bulkArchiveSessions } = await getBulkWithSessions(sessions);

      const result = bulkArchiveSessions({ olderThanDays: 30, dryRun: true });
      expect(result.dryRun).toBe(true);
      expect(fs.existsSync(filePath)).toBe(true);
    });

    it("should include old sessions in archived list (dry run)", async () => {
      const filePath = createSessionFile("proj1", "session-to-archive", userMsg());
      setFileAge(filePath, 60);
      const sessions = [makeSession("session-to-archive", "proj1", filePath, 60)];
      const { bulkArchiveSessions } = await getBulkWithSessions(sessions);

      const result = bulkArchiveSessions({ olderThanDays: 30, dryRun: true });
      expect(result.archived.length).toBeGreaterThan(0);
    });

    it("should skip recent sessions", async () => {
      const filePath = createSessionFile("proj1", "session-new", userMsg());
      const sessions = [makeSession("session-new", "proj1", filePath, 0)];
      const { bulkArchiveSessions } = await getBulkWithSessions(sessions);

      const result = bulkArchiveSessions({ olderThanDays: 30, dryRun: true });
      const skipped = result.skipped.find(s => s.reason === "Too recent");
      expect(skipped).toBeDefined();
    });
  });

  describe("getSessionsForBulkOperation", () => {
    it("should return all sessions when no filters specified", async () => {
      const f1 = createSessionFile("proj1", "session-a", userMsg());
      const f2 = createSessionFile("proj2", "session-b", userMsg());
      const sessions = [makeSession("session-a", "proj1", f1), makeSession("session-b", "proj2", f2)];
      const { getSessionsForBulkOperation } = await getBulkWithSessions(sessions);

      const { eligible } = getSessionsForBulkOperation({});
      expect(eligible.length).toBe(2);
    });

    it("should exclude recent sessions when olderThanDays is set", async () => {
      const f = createSessionFile("proj1", "session-new2", userMsg());
      const sessions = [makeSession("session-new2", "proj1", f, 0)];
      const { getSessionsForBulkOperation } = await getBulkWithSessions(sessions);

      const { excluded } = getSessionsForBulkOperation({ olderThanDays: 30 });
      const recentExcluded = excluded.filter(e => e.reason === "Too recent");
      expect(recentExcluded.length).toBeGreaterThan(0);
    });

    it("should filter by specific session IDs", async () => {
      const f1 = createSessionFile("proj1", "session-target", userMsg());
      const f2 = createSessionFile("proj1", "session-other", userMsg());
      const sessions = [
        makeSession("session-target", "proj1", f1),
        makeSession("session-other", "proj1", f2),
      ];
      const { getSessionsForBulkOperation } = await getBulkWithSessions(sessions);

      const { eligible } = getSessionsForBulkOperation({ sessionIds: ["session-target"] });
      expect(eligible.every(s => s.id === "session-target")).toBe(true);
      expect(eligible.length).toBe(1);
    });
  });

  describe("formatBulkOperationReport", () => {
    it("should format delete report", async () => {
      const { formatBulkOperationReport } = await getBulkWithSessions([]);
      const result = {
        deleted: [{ sessionId: "abc", file: "/tmp/abc.jsonl", size: 1024 }],
        skipped: [],
        totalFreed: 1024,
        dryRun: true,
        errors: [],
      };
      const output = formatBulkOperationReport("delete", result);
      expect(output).toContain("Sessions deleted: 1");
      expect(output).toContain("Dry run: Yes");
    });

    it("should format archive report", async () => {
      const { formatBulkOperationReport } = await getBulkWithSessions([]);
      const result = {
        archived: [{ sessionId: "abc", file: "/tmp/abc.jsonl", archivePath: "/tmp/archive/abc.jsonl" }],
        skipped: [],
        totalSize: 2048,
        dryRun: false,
        errors: [],
      };
      const output = formatBulkOperationReport("archive", result);
      expect(output).toContain("Sessions archived: 1");
      expect(output).toContain("Dry run: No");
    });

    it("should include errors in report when present", async () => {
      const { formatBulkOperationReport } = await getBulkWithSessions([]);
      const result = {
        deleted: [],
        skipped: [],
        totalFreed: 0,
        dryRun: false,
        errors: ["session-xyz: Permission denied"],
      };
      const output = formatBulkOperationReport("delete", result);
      expect(output).toContain("Errors");
      expect(output).toContain("Permission denied");
    });

    it("should format space freed using human readable units", async () => {
      const { formatBulkOperationReport } = await getBulkWithSessions([]);
      const result = {
        deleted: [{ sessionId: "abc", file: "/tmp/abc.jsonl", size: 1024 * 1024 }],
        skipped: [],
        totalFreed: 1024 * 1024,
        dryRun: true,
        errors: [],
      };
      const output = formatBulkOperationReport("delete", result);
      expect(output).toMatch(/1\.0 MB|1 MB/);
    });
  });
});

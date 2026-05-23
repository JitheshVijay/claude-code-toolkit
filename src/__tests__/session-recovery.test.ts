import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import {
  listSessions,
  diagnoseSession,
  repairSession,
  extractSessionContent,
  formatSessionReport,
  formatSessionDiagnosticReport,
  formatSessionPreview,
  shortProjectName,
  unstickSession,
  type SessionInfo,
  type SessionExtract,
} from "../lib/session-recovery.js";

const TEST_DIR = path.join(os.tmpdir(), "cct-session-recovery-test");

function createFile(content: string, ...parts: string[]) {
  const filePath = path.join(TEST_DIR, ...parts);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf-8");
  return filePath;
}

function createJsonlFile(lines: object[], ...parts: string[]) {
  const content = lines.map(l => JSON.stringify(l)).join("\n");
  return createFile(content, ...parts);
}

describe("Session Recovery Module", () => {
  beforeEach(() => {
    if (fs.existsSync(TEST_DIR)) {
      fs.rmSync(TEST_DIR, { recursive: true });
    }
    fs.mkdirSync(TEST_DIR, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(TEST_DIR)) {
      fs.rmSync(TEST_DIR, { recursive: true });
    }
  });

  describe("listSessions", () => {
    it("should list sessions from sessions-index.json", () => {
      const sessionId = "abc-123-def";
      createJsonlFile(
        [
          { type: "user", message: { role: "user", content: [{ type: "text", text: "hello" }] } },
          { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "hi" }] } },
        ],
        "test-project", `${sessionId}.jsonl`
      );
      createFile(
        JSON.stringify({
          version: 1,
          entries: [{ sessionId, messageCount: 2, created: "2026-01-01T00:00:00Z", modified: "2026-01-01T01:00:00Z" }],
          originalPath: "/test/project",
        }),
        "test-project", "sessions-index.json"
      );

      const sessions = listSessions(TEST_DIR);
      expect(sessions.length).toBe(1);
      expect(sessions[0].id).toBe(sessionId);
      expect(sessions[0].status).toBe("healthy");
    });

    it("should detect orphaned sessions", () => {
      createJsonlFile(
        [{ type: "user", message: { role: "user", content: [{ type: "text", text: "test" }] } }],
        "test-project", "orphan-session.jsonl"
      );
      createFile(
        JSON.stringify({ version: 1, entries: [] }),
        "test-project", "sessions-index.json"
      );

      const sessions = listSessions(TEST_DIR);
      expect(sessions.length).toBe(1);
      expect(sessions[0].status).toBe("orphaned");
    });

    it("should detect empty sessions", () => {
      createFile("", "test-project", "empty-session.jsonl");
      createFile(
        JSON.stringify({ version: 1, entries: [] }),
        "test-project", "sessions-index.json"
      );

      const sessions = listSessions(TEST_DIR);
      expect(sessions.length).toBe(1);
      expect(sessions[0].status).toBe("empty");
    });

    it("should detect corrupted sessions", () => {
      createFile(
        "valid json\nnot valid {{{",
        "test-project", "corrupt-session.jsonl"
      );

      const sessions = listSessions(TEST_DIR);
      const corrupt = sessions.find(s => s.id === "corrupt-session");
      expect(corrupt).toBeDefined();
      expect(corrupt!.status).toBe("corrupted");
    });

    it("should return empty for non-existent directory", () => {
      const sessions = listSessions(path.join(TEST_DIR, "nonexistent"));
      expect(sessions).toEqual([]);
    });

    it("should count subagents", () => {
      const sessionId = "session-with-agents";
      createJsonlFile(
        [{ type: "user", message: { role: "user", content: [{ type: "text", text: "test" }] } }],
        "test-project", `${sessionId}.jsonl`
      );
      createFile("agent data", "test-project", sessionId, "subagents", "agent-1.jsonl");
      createFile("agent data", "test-project", sessionId, "subagents", "agent-2.jsonl");
      createFile(
        JSON.stringify({
          version: 1,
          entries: [{ sessionId, messageCount: 1 }],
        }),
        "test-project", "sessions-index.json"
      );

      const sessions = listSessions(TEST_DIR);
      expect(sessions[0].subagentCount).toBe(2);
    });
  });

  describe("diagnoseSession", () => {
    it("should diagnose a healthy session", () => {
      const filePath = createJsonlFile(
        [
          { type: "user", message: { role: "user", content: [{ type: "text", text: "hello" }] } },
          { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "hi" }] } },
        ],
        "healthy.jsonl"
      );

      const diag = diagnoseSession(filePath);
      expect(diag.validLines).toBe(2);
      expect(diag.corruptedLines).toBe(0);
      expect(diag.estimatedRecovery).toBe(100);
      expect(diag.issues.length).toBe(0);
    });

    it("should detect truncated lines", () => {
      const filePath = createFile(
        '{"type":"user","message":{"role":"user","content":[{"type":"text","text":"hello"}]}}\n{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"hi',
        "truncated.jsonl"
      );

      const diag = diagnoseSession(filePath);
      expect(diag.truncatedLines).toBe(1);
      expect(diag.issues.some(i => i.type === "truncated")).toBe(true);
    });

    it("should detect invalid JSON", () => {
      const filePath = createFile(
        '{"valid":"json"}\nnot json at all}',
        "invalid.jsonl"
      );

      const diag = diagnoseSession(filePath);
      expect(diag.corruptedLines).toBe(1);
    });

    it("should detect missing content", () => {
      const filePath = createJsonlFile(
        [{ type: "user", message: { role: "user" } }],
        "no-content.jsonl"
      );

      const diag = diagnoseSession(filePath);
      expect(diag.issues.some(i => i.type === "missing_content")).toBe(true);
    });

    it("should detect consecutive same-role messages", () => {
      const filePath = createJsonlFile(
        [
          { type: "user", message: { role: "user", content: [{ type: "text", text: "msg1" }] } },
          { type: "user", message: { role: "user", content: [{ type: "text", text: "msg2" }] } },
        ],
        "sequence.jsonl"
      );

      const diag = diagnoseSession(filePath);
      expect(diag.issues.some(i => i.type === "sequence_error")).toBe(true);
    });

    it("should calculate recovery percentage", () => {
      const filePath = createFile(
        '{"type":"user","message":{"role":"user","content":[]}}\n{"type":"user","message":{"role":"user","content":[]}}\ninvalid\ninvalid',
        "mixed.jsonl"
      );

      const diag = diagnoseSession(filePath);
      expect(diag.estimatedRecovery).toBe(50);
    });

    it("should handle unreadable file", () => {
      const diag = diagnoseSession(path.join(TEST_DIR, "nonexistent.jsonl"));
      expect(diag.recoverable).toBe(false);
      expect(diag.estimatedRecovery).toBe(0);
    });
  });

  describe("repairSession", () => {
    it("should create backup and remove invalid lines", () => {
      const filePath = createFile(
        '{"valid":"line1"}\ninvalid json\n{"valid":"line2"}',
        "repair.jsonl"
      );

      const result = repairSession(filePath);
      expect(result.success).toBe(true);
      expect(result.linesRemoved).toBe(1);
      expect(result.backupPath).toBeTruthy();
      expect(fs.existsSync(result.backupPath)).toBe(true);

      const repaired = fs.readFileSync(filePath, "utf-8");
      expect(repaired.trim().split("\n").length).toBe(2);
    });

    it("should skip backup when option set", () => {
      const filePath = createFile('{"valid":"line"}', "no-backup.jsonl");

      const result = repairSession(filePath, { backup: false });
      expect(result.success).toBe(true);
      expect(result.backupPath).toBe("");
    });

    it("should handle nonexistent file", () => {
      const result = repairSession(path.join(TEST_DIR, "nope.jsonl"));
      expect(result.success).toBe(false);
      expect(result.error).toBeTruthy();
    });
  });

  describe("extractSessionContent", () => {
    it("should extract user and assistant messages", () => {
      const filePath = createJsonlFile(
        [
          { type: "user", message: { role: "user", content: [{ type: "text", text: "What is 2+2?" }] } },
          { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "4" }] } },
        ],
        "extract.jsonl"
      );

      const extract = extractSessionContent(filePath);
      expect(extract.userMessages).toContain("What is 2+2?");
      expect(extract.assistantMessages).toContain("4");
    });

    it("should extract file edits", () => {
      const filePath = createJsonlFile(
        [{
          type: "assistant",
          message: {
            role: "assistant",
            content: [{
              type: "tool_use",
              name: "Write",
              input: { file_path: "/tmp/test.ts", content: "console.log('hello')" },
            }],
          },
        }],
        "edits.jsonl"
      );

      const extract = extractSessionContent(filePath);
      expect(extract.fileEdits.length).toBe(1);
      expect(extract.fileEdits[0].path).toBe("/tmp/test.ts");
    });

    it("should extract commands", () => {
      const filePath = createJsonlFile(
        [{
          type: "assistant",
          message: {
            role: "assistant",
            content: [{
              type: "tool_use",
              name: "Bash",
              input: { command: "npm test" },
            }],
          },
        }],
        "commands.jsonl"
      );

      const extract = extractSessionContent(filePath);
      expect(extract.commandsRun).toContain("npm test");
    });

    it("should handle empty file", () => {
      const filePath = createFile("", "empty.jsonl");
      const extract = extractSessionContent(filePath);
      expect(extract.userMessages).toEqual([]);
    });
  });

  describe("formatSessionReport", () => {
    it("should format a session report", () => {
      const sessions: SessionInfo[] = [{
        id: "test-session-id",
        project: "test-project",
        projectPath: "/test",
        filePath: "/tmp/test.jsonl",
        messageCount: 10,
        created: new Date(),
        modified: new Date(),
        sizeBytes: 1024,
        status: "healthy",
        subagentCount: 0,
      }];

      const report = formatSessionReport(sessions);
      expect(report).toContain("SESSION OVERVIEW");
      expect(report).toContain("Healthy: 1");
    });

    it("includes a project column with the basename", () => {
      const sessions: SessionInfo[] = [{
        id: "402d7059-aaaa-bbbb-cccc-dddddddddddd",
        project: "-Users-jithe-flo101",
        projectPath: "/Users/jithe/flo101",
        filePath: "/tmp/test.jsonl",
        messageCount: 10,
        created: new Date(),
        modified: new Date(),
        sizeBytes: 1024,
        status: "healthy",
        subagentCount: 0,
      }];

      const report = formatSessionReport(sessions);
      expect(report).toContain("Project");
      expect(report).toContain("flo101");
    });
  });

  describe("formatSessionPreview", () => {
    const session: SessionInfo = {
      id: "402d7059-aaaa-bbbb-cccc-dddddddddddd",
      project: "-Users-jithe-flo101",
      projectPath: "/Users/jithe/flo101",
      filePath: "/tmp/402d7059.jsonl",
      messageCount: 37690,
      created: new Date("2026-05-22T03:39:12Z"),
      modified: new Date("2026-05-23T15:07:38Z"),
      sizeBytes: 196_000_000,
      status: "healthy",
      subagentCount: 0,
    };

    it("includes the short id, project, size, and message count in the header", () => {
      const extract: SessionExtract = {
        sessionId: session.id,
        userMessages: ["Build a youtube summary maker"],
        assistantMessages: [],
        fileEdits: [],
        commandsRun: [],
        exportedAt: new Date(),
      };
      const out = formatSessionPreview(session, extract);
      expect(out).toContain("402d7059");
      expect(out).toContain("flo101");
      expect(out).toContain("37690 msgs");
      expect(out).toContain("Build a youtube summary maker");
      expect(out).toContain(`claude --resume ${session.id}`);
    });

    it("shows both first and last user messages when there are at least two", () => {
      const extract: SessionExtract = {
        sessionId: session.id,
        userMessages: ["first prompt", "middle prompt", "last prompt"],
        assistantMessages: [],
        fileEdits: [],
        commandsRun: [],
        exportedAt: new Date(),
      };
      const out = formatSessionPreview(session, extract);
      expect(out).toContain("first prompt");
      expect(out).toContain("last prompt");
      expect(out).not.toContain("middle prompt");
    });

    it("truncates long user messages and collapses whitespace", () => {
      const longText = "a".repeat(500);
      const extract: SessionExtract = {
        sessionId: session.id,
        userMessages: [longText],
        assistantMessages: [],
        fileEdits: [],
        commandsRun: [],
        exportedAt: new Date(),
      };
      const out = formatSessionPreview(session, extract);
      expect(out).toContain("…");
      expect(out).not.toContain(longText);
    });

    it("dedupes repeated file paths and shows the count", () => {
      const extract: SessionExtract = {
        sessionId: session.id,
        userMessages: ["q"],
        assistantMessages: [],
        fileEdits: [
          { path: "/Users/jithe/flo101/a.ts", content: "" },
          { path: "/Users/jithe/flo101/a.ts", content: "" },
          { path: "/Users/jithe/flo101/b.ts", content: "" },
        ],
        commandsRun: [],
        exportedAt: new Date(),
      };
      const out = formatSessionPreview(session, extract);
      expect(out).toContain("Files touched (2)");
      expect(out).toContain("a.ts");
      expect(out).toContain("b.ts");
    });

    it("shows a 'more' count when files exceed the display cap", () => {
      const fileEdits = Array.from({ length: 9 }, (_, i) => ({ path: `/f${i}.ts`, content: "" }));
      const extract: SessionExtract = {
        sessionId: session.id,
        userMessages: ["q"],
        assistantMessages: [],
        fileEdits,
        commandsRun: [],
        exportedAt: new Date(),
      };
      const out = formatSessionPreview(session, extract);
      expect(out).toContain("Files touched (9)");
      expect(out).toContain("4 more");
    });

    it("handles an empty session without crashing", () => {
      const extract: SessionExtract = {
        sessionId: session.id,
        userMessages: [],
        assistantMessages: [],
        fileEdits: [],
        commandsRun: [],
        exportedAt: new Date(),
      };
      const out = formatSessionPreview(session, extract);
      expect(out).toContain("No user messages");
      expect(out).toContain(`claude --resume ${session.id}`);
    });
  });

  describe("unstickSession breakdown", () => {
    it("aggregates scrubbed items by contentType and sums bytesFreed", () => {
      const result = unstickSession("/tmp/fake.jsonl", "11111111-1111-1111-1111-111111111111", {
        fixFile: () => ({
          fixed: true,
          issues: [
            { line: 1, contentType: "image", estimatedSize: 1024 * 1024 },
            { line: 2, contentType: "image", estimatedSize: 2 * 1024 * 1024 },
            { line: 3, contentType: "pdf", estimatedSize: 4 * 1024 * 1024 },
          ],
        }),
      });

      expect(result.oversizedItemsScrubbed).toBe(3);
      expect(result.scrubbedByType).toEqual({ image: 2, pdf: 1 });
      expect(result.bytesFreed).toBe(7 * 1024 * 1024);
    });

    it("handles a clean fix result without crashing", () => {
      const result = unstickSession("/tmp/fake.jsonl", "22222222-2222-2222-2222-222222222222", {
        fixFile: () => ({ fixed: false }),
      });

      expect(result.oversizedItemsScrubbed).toBe(0);
      expect(result.scrubbedByType).toEqual({});
      expect(result.bytesFreed).toBe(0);
    });
  });

  describe("shortProjectName", () => {
    it("returns the basename of projectPath when available", () => {
      expect(shortProjectName({ project: "-Users-jithe-flo101", projectPath: "/Users/jithe/flo101" })).toBe("flo101");
    });

    it("decodes the project dir name when projectPath is empty", () => {
      expect(shortProjectName({ project: "-Users-jithe-flo101", projectPath: "" })).toBe("flo101");
    });

    it("falls back to the raw project when decoding yields nothing useful", () => {
      expect(shortProjectName({ project: "weird-name", projectPath: "" })).toBe("name");
    });
  });

  describe("formatSessionDiagnosticReport", () => {
    it("should format a diagnostic report", () => {
      const filePath = createJsonlFile(
        [{ type: "user", message: { role: "user", content: [] } }],
        "diag.jsonl"
      );
      const diag = diagnoseSession(filePath);
      const report = formatSessionDiagnosticReport(diag);
      expect(report).toContain("Session Diagnosis");
      expect(report).toContain("Recovery estimate");
    });
  });
});

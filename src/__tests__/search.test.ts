import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import {
  searchConversations,
  formatSearchReport,
  formatSessionDiff,
  type SessionDiff,
} from "../lib/search.js";

const TEST_DIR = path.join(os.tmpdir(), "cct-search-test");
const PROJECTS_DIR = path.join(TEST_DIR, "projects");

function createSession(projectName: string, fileName: string, lines: object[]) {
  const dir = path.join(PROJECTS_DIR, projectName);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, fileName);
  fs.writeFileSync(filePath, lines.map(l => JSON.stringify(l)).join("\n"), "utf-8");
  return filePath;
}

const userLine = (text: string) => ({
  type: "user",
  timestamp: "2026-01-01T10:00:00Z",
  message: { role: "user", content: [{ type: "text", text }] },
});

const assistantLine = (text: string) => ({
  type: "assistant",
  timestamp: "2026-01-01T10:01:00Z",
  message: { role: "assistant", content: [{ type: "text", text }] },
});

describe("Search Module", () => {
  beforeEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
    fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
  });

  describe("searchConversations", () => {
    it("should find matching text in user messages", () => {
      createSession("proj1", "s1.jsonl", [userLine("Hello world from user")]);
      const result = searchConversations({ query: "Hello world" }, TEST_DIR);
      expect(result.totalMatches).toBeGreaterThan(0);
      expect(result.results[0].preview).toContain("Hello world");
    });

    it("should find matching text in assistant messages", () => {
      createSession("proj1", "s1.jsonl", [assistantLine("Here is the solution to your problem")]);
      const result = searchConversations({ query: "solution" }, TEST_DIR);
      expect(result.totalMatches).toBeGreaterThan(0);
      expect(result.results[0].role).toBe("assistant");
    });

    it("should return empty results when no matches found", () => {
      createSession("proj1", "s1.jsonl", [userLine("completely unrelated content")]);
      const result = searchConversations({ query: "xyz_no_match_here" }, TEST_DIR);
      expect(result.totalMatches).toBe(0);
      expect(result.results).toHaveLength(0);
    });

    it("should respect case insensitive search by default", () => {
      createSession("proj1", "s1.jsonl", [userLine("TypeScript is awesome")]);
      const result = searchConversations({ query: "typescript" }, TEST_DIR);
      expect(result.totalMatches).toBeGreaterThan(0);
    });

    it("should respect case sensitive search option", () => {
      createSession("proj1", "s1.jsonl", [userLine("TypeScript is awesome")]);
      const resultSensitive = searchConversations({ query: "typescript", caseSensitive: true }, TEST_DIR);
      const resultInsensitive = searchConversations({ query: "typescript", caseSensitive: false }, TEST_DIR);
      expect(resultSensitive.totalMatches).toBe(0);
      expect(resultInsensitive.totalMatches).toBeGreaterThan(0);
    });

    it("should filter by role when specified", () => {
      createSession("proj1", "s1.jsonl", [
        userLine("user asks about testing"),
        assistantLine("assistant discusses testing"),
      ]);
      const result = searchConversations({ query: "testing", role: "user" }, TEST_DIR);
      expect(result.results.every(r => r.role === "user")).toBe(true);
    });

    it("should respect result limit", () => {
      createSession("proj1", "s1.jsonl", [
        userLine("keyword one"),
        userLine("keyword two"),
        userLine("keyword three"),
      ]);
      const result = searchConversations({ query: "keyword", limit: 2 }, TEST_DIR);
      expect(result.results.length).toBeLessThanOrEqual(2);
    });

    it("should track filesSearched count", () => {
      createSession("proj1", "s1.jsonl", [userLine("content a")]);
      createSession("proj2", "s2.jsonl", [userLine("content b")]);
      const result = searchConversations({ query: "content" }, TEST_DIR);
      expect(result.filesSearched).toBe(2);
    });

    it("should mark truncated when more results exist than limit", () => {
      for (let i = 0; i < 5; i++) {
        createSession(`proj${i}`, "s.jsonl", [userLine("keyword in every session")]);
      }
      const result = searchConversations({ query: "keyword", limit: 3 }, TEST_DIR);
      if (result.totalMatches > 3) {
        expect(result.truncated).toBe(true);
      }
    });
  });

  describe("formatSearchReport", () => {
    it("should include query in output", () => {
      const report = {
        query: "my search term",
        results: [],
        totalMatches: 0,
        filesSearched: 5,
        truncated: false,
      };
      const output = formatSearchReport(report);
      expect(output).toContain("my search term");
      expect(output).toContain("No matches found");
    });

    it("should show results grouped by project", () => {
      const report = {
        query: "test",
        results: [
          {
            file: "proj1/s1.jsonl",
            sessionId: "session-abc",
            project: "myproject",
            line: 1,
            role: "user" as const,
            preview: "test content",
          },
        ],
        totalMatches: 1,
        filesSearched: 1,
        truncated: false,
      };
      const output = formatSearchReport(report);
      expect(output).toContain("myproject");
      expect(output).toContain("session-");
    });
  });

  describe("formatSessionDiff", () => {
    it("should format a session diff report", () => {
      const diff: SessionDiff = {
        session1: { id: "session-aaa", file: "/tmp/s1.jsonl", messageCount: 10, modified: new Date("2026-01-01") },
        session2: { id: "session-bbb", file: "/tmp/s2.jsonl", messageCount: 15, modified: new Date("2026-01-02") },
        commonTopics: ["typescript", "testing"],
        uniqueToSession1: ["authentication"],
        uniqueToSession2: ["deployment"],
        messagesDelta: 5,
        sizeDelta: 1024,
        toolsUsedBoth: ["Bash", "Read"],
        toolsOnlyIn1: ["Write"],
        toolsOnlyIn2: [],
      };
      const output = formatSessionDiff(diff);
      expect(output).toContain("Session Comparison");
      expect(output).toContain("Bash");
      expect(output).toContain("+5");
    });
  });
});

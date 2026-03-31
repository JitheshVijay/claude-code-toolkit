import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as path from "path";
import * as fs from "fs";

// bookmarks.ts computes BOOKMARKS_FILE at module load using os.homedir().
// Use a hardcoded path to avoid circular mock issues.
const TEST_DIR = "/tmp/cct-bookmarks-test";
const BOOKMARKS_FILE = path.join(TEST_DIR, ".claude", "bookmarks.json");

vi.mock("os", () => ({
  homedir: () => TEST_DIR,
  tmpdir: () => "/tmp",
}));

async function getModule() {
  vi.resetModules();
  return import("../lib/bookmarks.js");
}

describe("Bookmarks Module", () => {
  beforeEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
    fs.mkdirSync(path.join(TEST_DIR, ".claude"), { recursive: true });
    vi.resetModules();
  });

  afterEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
  });

  describe("addBookmark", () => {
    it("should create a new bookmark and save it", async () => {
      const { addBookmark } = await getModule();
      const bm = addBookmark("session-abc", 5, { label: "Important" });
      expect(bm.sessionId).toBe("session-abc");
      expect(bm.lineNumber).toBe(5);
      expect(bm.label).toBe("Important");
      expect(bm.id).toMatch(/^bm_/);
    });

    it("should return existing bookmark when adding duplicate", async () => {
      const { addBookmark } = await getModule();
      const bm1 = addBookmark("session-abc", 5);
      const bm2 = addBookmark("session-abc", 5);
      expect(bm1.id).toBe(bm2.id);
    });

    it("should update label on existing bookmark", async () => {
      const { addBookmark } = await getModule();
      addBookmark("session-abc", 5, { label: "Old Label" });
      const updated = addBookmark("session-abc", 5, { label: "New Label" });
      expect(updated.label).toBe("New Label");
    });

    it("should persist bookmarks to disk", async () => {
      const { addBookmark } = await getModule();
      addBookmark("session-xyz", 10);
      const data = JSON.parse(fs.readFileSync(BOOKMARKS_FILE, "utf-8"));
      expect(data.bookmarks.some((b: { sessionId: string }) => b.sessionId === "session-xyz")).toBe(true);
    });
  });

  describe("removeBookmark", () => {
    it("should remove an existing bookmark and return true", async () => {
      const { addBookmark, removeBookmark } = await getModule();
      const bm = addBookmark("session-abc", 3);
      const result = removeBookmark(bm.id);
      expect(result).toBe(true);
    });

    it("should return false when bookmark does not exist", async () => {
      const { removeBookmark } = await getModule();
      const result = removeBookmark("nonexistent-id");
      expect(result).toBe(false);
    });
  });

  describe("getSessionBookmarks", () => {
    it("should return bookmarks for a session sorted by line number", async () => {
      const { addBookmark, getSessionBookmarks } = await getModule();
      addBookmark("session-abc", 10);
      addBookmark("session-abc", 2);
      addBookmark("session-abc", 7);
      const bms = getSessionBookmarks("session-abc");
      expect(bms.map(b => b.lineNumber)).toEqual([2, 7, 10]);
    });

    it("should return empty array when no bookmarks for session", async () => {
      const { getSessionBookmarks } = await getModule();
      const bms = getSessionBookmarks("session-no-bookmarks");
      expect(bms).toHaveLength(0);
    });
  });

  describe("tagSession", () => {
    it("should create a new session tag entry", async () => {
      const { tagSession } = await getModule();
      const tag = tagSession("session-abc", { tags: ["frontend", "bug"], name: "My Session" });
      expect(tag.sessionId).toBe("session-abc");
      expect(tag.tags).toContain("frontend");
      expect(tag.name).toBe("My Session");
    });

    it("should deduplicate tags", async () => {
      const { tagSession } = await getModule();
      const tag = tagSession("session-abc", { tags: ["frontend", "frontend", "bug"] });
      expect(tag.tags.filter((t: string) => t === "frontend")).toHaveLength(1);
    });

    it("should update existing session tag", async () => {
      const { tagSession } = await getModule();
      tagSession("session-abc", { name: "First Name" });
      const updated = tagSession("session-abc", { name: "Second Name" });
      expect(updated.name).toBe("Second Name");
    });
  });

  describe("starSession / getStarredSessions", () => {
    it("should star a session", async () => {
      const { starSession, getStarredSessions } = await getModule();
      starSession("session-abc");
      const starred = getStarredSessions();
      expect(starred.some((s: { sessionId: string }) => s.sessionId === "session-abc")).toBe(true);
    });

    it("should unstar a session", async () => {
      const { starSession, getStarredSessions, tagSession } = await getModule();
      starSession("session-abc");
      tagSession("session-abc", { starred: false });
      const starred = getStarredSessions();
      expect(starred.some((s: { sessionId: string }) => s.sessionId === "session-abc")).toBe(false);
    });
  });

  describe("addTagToSession / removeTagFromSession", () => {
    it("should add a tag to a session", async () => {
      const { addTagToSession } = await getModule();
      const result = addTagToSession("session-abc", "important");
      expect(result.tags).toContain("important");
    });

    it("should not duplicate tags when adding same tag twice", async () => {
      const { addTagToSession } = await getModule();
      addTagToSession("session-abc", "important");
      const result = addTagToSession("session-abc", "important");
      expect(result.tags.filter((t: string) => t === "important")).toHaveLength(1);
    });

    it("should remove a tag from a session", async () => {
      const { addTagToSession, removeTagFromSession } = await getModule();
      addTagToSession("session-abc", "to-remove");
      const result = removeTagFromSession("session-abc", "to-remove");
      expect(result!.tags).not.toContain("to-remove");
    });

    it("should return null when session not found for removeTagFromSession", async () => {
      const { removeTagFromSession } = await getModule();
      const result = removeTagFromSession("nonexistent-session", "tag");
      expect(result).toBeNull();
    });
  });

  describe("clearAllBookmarks", () => {
    it("should clear all bookmarks and tags and return counts", async () => {
      const { addBookmark, tagSession, clearAllBookmarks } = await getModule();
      addBookmark("session-1", 1);
      addBookmark("session-2", 2);
      tagSession("session-1", { name: "Test" });
      const result = clearAllBookmarks();
      expect(result.bookmarksCleared).toBe(2);
      expect(result.tagsCleared).toBe(1);
    });
  });

  describe("formatBookmarkReport", () => {
    it("should format summary report correctly", async () => {
      const { formatBookmarkReport } = await getModule();
      const summary = {
        totalBookmarks: 3,
        totalTaggedSessions: 2,
        starredSessions: 1,
        totalTags: 4,
        topTags: [{ tag: "frontend", count: 2 }],
        recentBookmarks: [],
      };
      const output = formatBookmarkReport(summary);
      expect(output).toContain("Total Bookmarks: 3");
      expect(output).toContain("frontend");
    });
  });
});

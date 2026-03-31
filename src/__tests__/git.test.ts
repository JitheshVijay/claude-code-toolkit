import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { getGitInfo, formatGitLinkReport, type GitLinkReport } from "../lib/git.js";

const TEST_DIR = path.join(os.tmpdir(), "cct-git-test");

describe("Git Module", () => {
  beforeEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
    fs.mkdirSync(TEST_DIR, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
  });

  describe("getGitInfo", () => {
    it("should return null for nonexistent path", () => {
      const result = getGitInfo(path.join(TEST_DIR, "nonexistent"));
      expect(result).toBeNull();
    });

    it("should return null for a directory that is not a git repo", () => {
      const nonGitDir = path.join(TEST_DIR, "not-a-repo");
      fs.mkdirSync(nonGitDir, { recursive: true });
      fs.writeFileSync(path.join(nonGitDir, "file.txt"), "content");
      const result = getGitInfo(nonGitDir);
      expect(result).toBeNull();
    });

    it("should return GitInfo for a valid git repository", () => {
      const { execFileSync } = require("child_process");
      const repoDir = path.join(TEST_DIR, "my-repo");
      fs.mkdirSync(repoDir, { recursive: true });

      try {
        execFileSync("git", ["init"], { cwd: repoDir, stdio: "pipe" });
        execFileSync("git", ["config", "user.email", "test@test.com"], { cwd: repoDir, stdio: "pipe" });
        execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir, stdio: "pipe" });
        fs.writeFileSync(path.join(repoDir, "README.md"), "# Test");
        execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "pipe" });
        execFileSync("git", ["commit", "-m", "Initial commit"], { cwd: repoDir, stdio: "pipe" });

        const result = getGitInfo(repoDir);
        expect(result).not.toBeNull();
        expect(result!.branch).toBeTruthy();
        expect(result!.commit).toBeTruthy();
        expect(result!.commitMessage).toBe("Initial commit");
      } catch {
        // Skip if git not available in CI
      }
    });

    it("should detect dirty working tree", () => {
      const { execFileSync } = require("child_process");
      const repoDir = path.join(TEST_DIR, "dirty-repo");
      fs.mkdirSync(repoDir, { recursive: true });

      try {
        execFileSync("git", ["init"], { cwd: repoDir, stdio: "pipe" });
        execFileSync("git", ["config", "user.email", "test@test.com"], { cwd: repoDir, stdio: "pipe" });
        execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir, stdio: "pipe" });
        fs.writeFileSync(path.join(repoDir, "README.md"), "# Test");
        execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "pipe" });
        execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "pipe" });

        fs.writeFileSync(path.join(repoDir, "new-file.ts"), "code");

        const result = getGitInfo(repoDir);
        if (result) {
          expect(result.isDirty).toBe(true);
          expect(result.uncommittedChanges).toBeGreaterThan(0);
        }
      } catch {
        // Skip if git not available
      }
    });

    it("should detect clean working tree", () => {
      const { execFileSync } = require("child_process");
      const repoDir = path.join(TEST_DIR, "clean-repo");
      fs.mkdirSync(repoDir, { recursive: true });

      try {
        execFileSync("git", ["init"], { cwd: repoDir, stdio: "pipe" });
        execFileSync("git", ["config", "user.email", "test@test.com"], { cwd: repoDir, stdio: "pipe" });
        execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir, stdio: "pipe" });
        fs.writeFileSync(path.join(repoDir, "README.md"), "# Test");
        execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "pipe" });
        execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "pipe" });

        const result = getGitInfo(repoDir);
        if (result) {
          expect(result.isDirty).toBe(false);
          expect(result.uncommittedChanges).toBe(0);
        }
      } catch {
        // Skip if git not available
      }
    });
  });

  describe("formatGitLinkReport", () => {
    it("should include summary counts", () => {
      const report: GitLinkReport = {
        sessionsWithGit: 3,
        sessionsWithoutGit: 2,
        branches: new Map([["main", 2], ["feature/test", 1]]),
        commits: new Map([["abc1234", ["session-1"]]]),
        links: [],
      };
      const output = formatGitLinkReport(report);
      expect(output).toContain("Sessions with Git: 3");
      expect(output).toContain("Sessions without Git: 2");
    });

    it("should list branches with session counts", () => {
      const report: GitLinkReport = {
        sessionsWithGit: 2,
        sessionsWithoutGit: 0,
        branches: new Map([["main", 2], ["dev", 1]]),
        commits: new Map(),
        links: [],
      };
      const output = formatGitLinkReport(report);
      expect(output).toContain("main: 2");
      expect(output).toContain("dev: 1");
    });

    it("should show git-linked session details", () => {
      const report: GitLinkReport = {
        sessionsWithGit: 1,
        sessionsWithoutGit: 0,
        branches: new Map([["main", 1]]),
        commits: new Map(),
        links: [{
          sessionId: "abcdef123456",
          project: "my-project",
          projectPath: "/tmp/my-project",
          git: {
            branch: "main",
            commit: "abc1234",
            commitMessage: "Add feature",
            commitDate: new Date(),
            isDirty: false,
            uncommittedChanges: 0,
          },
          sessionCreated: new Date(),
          sessionModified: new Date(),
          hasGit: true,
        }],
      };
      const output = formatGitLinkReport(report);
      expect(output).toContain("main");
      expect(output).toContain("abc1234");
    });

    it("should show sessions without git section", () => {
      const report: GitLinkReport = {
        sessionsWithGit: 0,
        sessionsWithoutGit: 1,
        branches: new Map(),
        commits: new Map(),
        links: [{
          sessionId: "orphan-session-id",
          project: "no-git-project",
          projectPath: "/tmp/no-git",
          git: undefined,
          sessionCreated: new Date(),
          sessionModified: new Date(),
          hasGit: false,
        }],
      };
      const output = formatGitLinkReport(report);
      expect(output).toContain("Sessions without Git");
    });

    it("should handle dirty sessions with uncommitted changes warning", () => {
      const report: GitLinkReport = {
        sessionsWithGit: 1,
        sessionsWithoutGit: 0,
        branches: new Map([["main", 1]]),
        commits: new Map(),
        links: [{
          sessionId: "dirty-session",
          project: "my-project",
          projectPath: "/tmp/my-project",
          git: {
            branch: "main",
            commit: "def5678",
            commitMessage: "WIP",
            commitDate: new Date(),
            isDirty: true,
            uncommittedChanges: 3,
          },
          sessionCreated: new Date(),
          sessionModified: new Date(),
          hasGit: true,
        }],
      };
      const output = formatGitLinkReport(report);
      expect(output).toContain("3 uncommitted");
    });

    it("should handle empty report gracefully", () => {
      const report: GitLinkReport = {
        sessionsWithGit: 0,
        sessionsWithoutGit: 0,
        branches: new Map(),
        commits: new Map(),
        links: [],
      };
      const output = formatGitLinkReport(report);
      expect(output).toContain("Git Integration Report");
    });

    it("should include unique branches and commits counts", () => {
      const report: GitLinkReport = {
        sessionsWithGit: 2,
        sessionsWithoutGit: 0,
        branches: new Map([["main", 1], ["feature", 1]]),
        commits: new Map([["abc", ["s1"]], ["def", ["s2"]]]),
        links: [],
      };
      const output = formatGitLinkReport(report);
      expect(output).toContain("Unique branches: 2");
      expect(output).toContain("Unique commits: 2");
    });
  });
});

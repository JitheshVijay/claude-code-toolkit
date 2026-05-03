import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

// vi.mock factories are hoisted above top-level statements, so HOME has to be
// hoisted too — otherwise the mock fires during module init and crashes.
const { HOME } = vi.hoisted(() => ({
  HOME: require("path").join(require("os").tmpdir(), `cct-profiles-test-${process.pid}-${Date.now()}`),
}));

vi.mock("os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("os")>();
  return { ...actual, homedir: () => HOME };
});

import {
  listProfiles,
  saveProfile,
  switchProfile,
  importProfile,
  deleteProfile,
  getActiveProfileName,
} from "../lib/profiles.js";

const ACTIVE = path.join(HOME, ".claude.json");
const PROFILES_DIR = path.join(HOME, ".claude", "profiles");

function seedActiveConfig(content: object = { numStartups: 1, installMethod: "global" }): void {
  fs.mkdirSync(path.join(HOME, ".claude"), { recursive: true });
  fs.writeFileSync(ACTIVE, JSON.stringify(content));
}

describe("profiles", () => {
  beforeEach(() => {
    if (fs.existsSync(HOME)) fs.rmSync(HOME, { recursive: true });
    fs.mkdirSync(HOME, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(HOME)) fs.rmSync(HOME, { recursive: true });
  });

  describe("name validation (path-traversal defense)", () => {
    it.each([
      "../escape",
      "a/b",
      "with;semi",
      ".hidden",
      "name with spaces",
      "x".repeat(41),
      "",
    ])("rejects unsafe name %p", (bad) => {
      seedActiveConfig();
      expect(() => saveProfile(bad)).toThrow(/invalid profile name/i);
    });

    it("accepts safe names", () => {
      seedActiveConfig();
      expect(() => saveProfile("work")).not.toThrow();
      expect(() => saveProfile("personal_2026")).not.toThrow();
      expect(() => saveProfile("client-acme")).not.toThrow();
    });
  });

  it("save → list → switch → delete round-trip", () => {
    seedActiveConfig({ flag: "first" });
    saveProfile("first");
    expect(getActiveProfileName()).toBe("first");

    // Mutate active config and snapshot a second profile.
    fs.writeFileSync(ACTIVE, JSON.stringify({ flag: "second" }));
    saveProfile("second");
    expect(getActiveProfileName()).toBe("second");

    const before = listProfiles();
    expect(before.map(p => p.name).sort()).toEqual(["first", "second"]);

    const switched = switchProfile("first");
    expect(switched.to).toBe("first");
    expect(switched.backupPath).toBeDefined();
    expect(JSON.parse(fs.readFileSync(ACTIVE, "utf-8"))).toEqual({ flag: "first" });

    deleteProfile("second");
    expect(listProfiles().map(p => p.name)).toEqual(["first"]);
  });

  it("save refuses to overwrite without --overwrite", () => {
    seedActiveConfig();
    saveProfile("dup");
    expect(() => saveProfile("dup")).toThrow(/already exists/i);
    expect(() => saveProfile("dup", { overwrite: true })).not.toThrow();
  });

  it("switch refuses to point at a missing profile", () => {
    seedActiveConfig();
    expect(() => switchProfile("nonexistent")).toThrow(/not found/i);
  });

  it("import validates JSON before copying", () => {
    seedActiveConfig();
    const bad = path.join(HOME, "bad.txt");
    fs.writeFileSync(bad, "{ this is not json");
    expect(() => importProfile(bad, "imported")).toThrow(/not valid json/i);

    const good = path.join(HOME, "good.json");
    fs.writeFileSync(good, JSON.stringify({ from: "import" }));
    expect(() => importProfile(good, "imported")).not.toThrow();
  });

  it("auto-prunes .previous-* backups, keeping at most 10", () => {
    seedActiveConfig({ flag: "active" });
    saveProfile("a");
    saveProfile("b", { overwrite: true });
    // Trigger 15 switches → 15 backups before pruning kicks in
    for (let i = 0; i < 15; i++) {
      switchProfile(i % 2 === 0 ? "a" : "b");
    }
    const previousBackups = fs.readdirSync(PROFILES_DIR).filter(f => f.startsWith(".previous-"));
    expect(previousBackups.length).toBeLessThanOrEqual(10);
  });
});

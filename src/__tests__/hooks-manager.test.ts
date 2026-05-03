import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

// vi.mock factories are hoisted above top-level statements, so HOME has to be
// hoisted too — otherwise the mock fires during module init and crashes.
const { HOME } = vi.hoisted(() => ({
  HOME: require("path").join(require("os").tmpdir(), `cct-hooks-test-${process.pid}-${Date.now()}`),
}));

vi.mock("os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("os")>();
  return { ...actual, homedir: () => HOME };
});

import {
  listHooks,
  validateHooks,
  listTemplates,
  addHook,
  removeHook,
  HOOK_EVENTS,
} from "../lib/hooks-manager.js";

const USER_SETTINGS = path.join(HOME, ".claude", "settings.json");

describe("hooks-manager", () => {
  beforeEach(() => {
    if (fs.existsSync(HOME)) fs.rmSync(HOME, { recursive: true });
    fs.mkdirSync(path.join(HOME, ".claude"), { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(HOME)) fs.rmSync(HOME, { recursive: true });
  });

  it("returns empty when no settings.json exists", () => {
    if (fs.existsSync(USER_SETTINGS)) fs.unlinkSync(USER_SETTINGS);
    const report = listHooks();
    expect(report.hooks).toEqual([]);
  });

  it("harvests user-scope hooks from settings.json", () => {
    fs.writeFileSync(USER_SETTINGS, JSON.stringify({
      hooks: {
        SessionStart: [{ matcher: "*", hooks: [{ type: "command", command: "echo hi" }] }],
      },
    }));
    const report = listHooks();
    expect(report.hooks.length).toBe(1);
    expect(report.hooks[0].event).toBe("SessionStart");
    expect(report.hooks[0].command).toBe("echo hi");
    expect(report.hooks[0].scope).toBe("user");
  });

  it("ships at least one template per recommended event", () => {
    const tpls = listTemplates();
    expect(tpls.length).toBeGreaterThanOrEqual(5);
    for (const t of tpls) {
      expect(HOOK_EVENTS).toContain(t.event);
      expect(t.command).toBeTruthy();
      expect(t.id).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it("addHook persists the entry and removeHook reverses it", () => {
    fs.writeFileSync(USER_SETTINGS, JSON.stringify({}));
    const entry = addHook("user", "SessionStart", "*", "echo from-test");
    expect(entry.id).toBeTruthy();

    const report = listHooks();
    expect(report.hooks.length).toBe(1);
    expect(report.hooks[0].command).toBe("echo from-test");

    const removed = removeHook(entry.id);
    expect(removed.ok).toBe(true);
    expect(listHooks().hooks.length).toBe(0);
  });

  it("removeHook returns ok=false for unknown ids", () => {
    fs.writeFileSync(USER_SETTINGS, JSON.stringify({}));
    const r = removeHook("bogus-id");
    expect(r.ok).toBe(false);
  });

  it("detects duplicate hooks across the same scope", () => {
    fs.writeFileSync(USER_SETTINGS, JSON.stringify({}));
    addHook("user", "SessionStart", "*", "duplicate-cmd");
    addHook("user", "SessionStart", "*", "duplicate-cmd"); // same key
    const report = listHooks();
    expect(report.duplicates.length).toBe(1);
    expect(report.duplicates[0].instances.length).toBe(2);
  });

  it("validates: unknown event => warning", () => {
    fs.writeFileSync(USER_SETTINGS, JSON.stringify({
      hooks: {
        TotallyMadeUpEvent: [{ matcher: "*", hooks: [{ type: "command", command: "true" }] }],
      },
    }));
    const report = listHooks();
    const validations = validateHooks(report);
    expect(validations[0].ok).toBe(false);
    expect(validations[0].warnings.some(w => /unknown event/i.test(w))).toBe(true);
  });

  it("validates: missing binary => warning", () => {
    fs.writeFileSync(USER_SETTINGS, JSON.stringify({
      hooks: {
        SessionStart: [{ matcher: "*", hooks: [{ type: "command", command: "this-binary-does-not-exist-xyz123 --arg" }] }],
      },
    }));
    const report = listHooks();
    const validations = validateHooks(report);
    expect(validations[0].warnings.some(w => /not found on PATH/i.test(w))).toBe(true);
  });

  it("addHook reuses an existing matcher block instead of creating a new one", () => {
    fs.writeFileSync(USER_SETTINGS, JSON.stringify({}));
    addHook("user", "PostToolUse", "Write", "first");
    addHook("user", "PostToolUse", "Write", "second");
    const data = JSON.parse(fs.readFileSync(USER_SETTINGS, "utf-8"));
    const blocks = data.hooks.PostToolUse;
    expect(blocks.length).toBe(1); // single matcher block, two commands inside
    expect(blocks[0].hooks.length).toBe(2);
  });
});

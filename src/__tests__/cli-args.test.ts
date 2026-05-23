import { describe, it, expect } from "vitest";
import { parseArgs } from "../cli.js";

describe("parseArgs positional handling", () => {
  it("unstick accepts a positional session id", () => {
    const args = parseArgs(["unstick", "402d7059"]);
    expect(args.command).toBe("unstick");
    expect(args.file).toBe("402d7059");
  });

  it("unstick still accepts -f for the session id", () => {
    const args = parseArgs(["unstick", "-f", "402d7059"]);
    expect(args.command).toBe("unstick");
    expect(args.file).toBe("402d7059");
  });

  it("unstick with no id leaves file undefined", () => {
    const args = parseArgs(["unstick"]);
    expect(args.command).toBe("unstick");
    expect(args.file).toBeUndefined();
  });

  it("unstick passes --no-backup alongside a positional id", () => {
    const args = parseArgs(["unstick", "402d7059", "--no-backup"]);
    expect(args.file).toBe("402d7059");
    expect(args.noBackup).toBe(true);
  });

  it("preview accepts a positional session id", () => {
    const args = parseArgs(["preview", "402d7059"]);
    expect(args.command).toBe("preview");
    expect(args.file).toBe("402d7059");
  });

  it("existing positional consumers still work (restore)", () => {
    const args = parseArgs(["restore", "/tmp/foo.jsonl.backup.2026"]);
    expect(args.command).toBe("restore");
    expect(args.file).toBe("/tmp/foo.jsonl.backup.2026");
  });

  it("existing positional consumers still work (audit)", () => {
    const args = parseArgs(["audit", "402d7059"]);
    expect(args.command).toBe("audit");
    expect(args.file).toBe("402d7059");
  });

  it("existing positional consumers still work (recover)", () => {
    const args = parseArgs(["recover", "402d7059", "--repair"]);
    expect(args.command).toBe("recover");
    expect(args.file).toBe("402d7059");
    expect(args.repair).toBe(true);
  });
});

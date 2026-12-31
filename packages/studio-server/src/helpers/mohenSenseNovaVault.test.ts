// @vitest-environment node
import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWindowsSenseNovaVault } from "./mohenSenseNovaVault.js";

describe("SenseNova credential storage", () => {
  it("writes only protected data, restores and clears; protect failure creates no file", () => {
    const dir = mkdtempSync(join(tmpdir(), "mohen-vault-fixture-"));
    const key = "sk-fake-test-key-only";
    const file = join(dir, "MoHenStudio", "credentials", "sensenova.dpapi");
    // Reversible fixture, not production cryptography; production uses Windows DPAPI.
    const protect = (data: Buffer) => Buffer.from(data.map((v) => v ^ 0x9f));
    try {
      const first = createWindowsSenseNovaVault(dir, protect)!;
      expect(first.save(key)).toBe(true);
      expect(readFileSync(file).includes(key)).toBe(false);
      const second = createWindowsSenseNovaVault(dir, protect)!;
      expect(second.load()).toBe(key);
      expect(second.clear()).toBe(true);
      expect(second.load()).toBeUndefined();
      const broken = createWindowsSenseNovaVault(dir, () => {
        throw Error("fixture");
      })!;
      expect(broken.save(key)).toBe(false);
      expect(broken.load()).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

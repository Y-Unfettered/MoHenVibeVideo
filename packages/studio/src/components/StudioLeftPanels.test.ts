import { describe, expect, it } from "vitest";
import { shouldShowContextualLint } from "./StudioLeftPanels";

describe("MoHen diagnostics entry consolidation", () => {
  it("removes only neutral duplicate Lint entry in a complete MoHen host", () => {
    expect(shouldShowContextualLint(true, false, 0, false)).toBe(false);
    expect(shouldShowContextualLint(true, false)).toBe(false);
  });
  it("keeps warnings, errors and actual checks visible in other panels", () => {
    expect(shouldShowContextualLint(true, false, 1, false)).toBe(true);
    expect(shouldShowContextualLint(true, false, 2, true)).toBe(true);
    expect(shouldShowContextualLint(true, false, 0, true)).toBe(true);
    expect(shouldShowContextualLint(true, true, 0, false)).toBe(true);
  });
  it("retains native or restricted host entry even if nothing was found", () => {
    expect(shouldShowContextualLint(false, false, 0, false)).toBe(true);
  });
});

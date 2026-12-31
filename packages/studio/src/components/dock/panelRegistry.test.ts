import { describe, expect, it } from "vitest";
import { PANEL_IDS, panelTitle } from "./panelRegistry";

describe("panel naming", () => {
  it("distinguishes native compositions from the MoHen global project tree", () => {
    expect(panelTitle("compositions", PANEL_IDS)).toBe("合成");
    expect(panelTitle("compositions", ["preview", "compositions", "timeline"])).toBe(
      "Compositions",
    );
  });
});

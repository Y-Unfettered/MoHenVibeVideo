import { describe, expect, it } from "vitest";
import { countOf } from "./countOf";

describe("countOf", () => {
  it("names one thing in the singular and two in the plural", () => {
    expect(countOf(1, "片段")).toBe("1 片段");
    expect(countOf(2, "片段")).toBe("2 片段");
    expect(countOf(0, "关键帧")).toBe("0 关键帧");
  });
});

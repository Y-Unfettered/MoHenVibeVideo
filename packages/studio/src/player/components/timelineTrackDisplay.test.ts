import { describe, expect, it } from "vitest";
import {
  localizeDisplayName,
  timelineTrackOrder,
  trackDisplayNumber,
  trackDisplaySuffix,
} from "./timelineTrackDisplay";

describe("timelineTrackOrder", () => {
  it("is the ascending distinct key order, fractional sub-comp keys included", () => {
    const elements = [{ track: 1 }, { track: 0 }, { track: 1 / 6 }, { track: 1 }];

    expect(timelineTrackOrder(elements)).toEqual([0, 1 / 6, 1]);
  });
});

describe("trackDisplayNumber", () => {
  it("is the key's 1-based row, not the fractional key itself", () => {
    const order = timelineTrackOrder([{ track: 0 }, { track: 1 / 6 }, { track: 1 }]);

    expect(trackDisplayNumber(order, 1 / 6)).toBe(2);
    expect(trackDisplayNumber(order, 1)).toBe(3);
  });

  it("is null for a key with no row rather than a plausible-looking one", () => {
    // The old end-row fallback announced "track 4" for a track the user cannot
    // see at row 4, and nothing upstream could tell that apart from a real row.
    expect(trackDisplayNumber([0, 1, 2], 7)).toBeNull();
  });
});

describe("trackDisplaySuffix", () => {
  it("names the row when there is one", () => {
    expect(`隐藏轨道${trackDisplaySuffix(3)}`).toBe("隐藏轨道 3");
  });

  it("drops the number entirely when there is no row", () => {
    expect(`隐藏轨道${trackDisplaySuffix(null)}`).toBe("隐藏轨道");
  });
});

describe("localizeDisplayName", () => {
  it("maps a generated layer name word by word", () => {
    expect(localizeDisplayName("Windows 2 window b")).toBe("窗口 2 窗口 b");
    expect(localizeDisplayName("Track 1")).toBe("轨道 1");
    expect(localizeDisplayName("Voiceover")).toBe("旁白");
  });

  it("leaves authored names and raw ids untouched", () => {
    expect(localizeDisplayName("My Video Essay")).toBe("My Video Essay");
    expect(localizeDisplayName("clip-1")).toBe("clip-1");
    expect(localizeDisplayName("div")).toBe("div");
  });

  it("does not rewrite user names built from mapped words without a generated suffix", () => {
    // Every word is in the map, but there is no number/single-letter suffix,
    // so these read as names the user chose — keep them verbatim.
    expect(localizeDisplayName("Video Title")).toBe("Video Title");
    expect(localizeDisplayName("Main Window")).toBe("Main Window");
    expect(localizeDisplayName("Window Track")).toBe("Window Track");
    expect(localizeDisplayName("New Text")).toBe("New Text");
    expect(localizeDisplayName("Music Video")).toBe("Music Video");
  });

  it("still maps system defaults and suffixed generated names", () => {
    expect(localizeDisplayName("Untitled")).toBe("未命名");
    expect(localizeDisplayName("Scene 2")).toBe("场景 2");
    expect(localizeDisplayName("Window B")).toBe("窗口 B");
    expect(localizeDisplayName("Caption Track 3")).toBe("字幕轨道 3");
  });
});

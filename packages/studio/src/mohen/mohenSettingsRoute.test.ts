import { describe, expect, it } from "vitest";
import { buildSettingsHash, parseSettingsHash } from "./mohenSettingsRoute";

describe("MoHen settings routes", () => {
  it("recognizes the entry and both real settings categories", () => {
    expect(parseSettingsHash("#home/settings")).toEqual({ section: "agents" });
    expect(parseSettingsHash("#home/settings/agents")).toEqual({ section: "agents" });
    expect(parseSettingsHash("#home/settings/permissions")).toEqual({ section: "permissions" });
    expect(parseSettingsHash("#home/settings/unknown")).toBeNull();
    expect(parseSettingsHash("#home/projects")).toBeNull();
  });
  it("roundtrips the exact native project position and active chat across categories", () => {
    const returnHash = "#project/%E6%B5%8B%E8%AF%95?t=3.2&tab=design&selId=title";
    const context = { returnHash, chat: "review" };
    const route = parseSettingsHash(buildSettingsHash("permissions", context));
    expect(route).toEqual({ ...context, project: "测试", section: "permissions" });
    expect(parseSettingsHash(buildSettingsHash("agents", route!))).toEqual({
      ...context,
      project: "测试",
      section: "agents",
    });
  });
  it("ignores external destinations, invalid project paths and orphan chats", () => {
    const params = new URLSearchParams({ from: "https://example.com", chat: "review" });
    expect(parseSettingsHash("#home/settings?" + params)).toEqual({ section: "agents" });
    params.set("from", "#project/../sensitive");
    expect(parseSettingsHash("#home/settings?" + params)).toEqual({ section: "agents" });
    params.set("from", "#project/valid");
    params.set("chat", "..");
    expect(parseSettingsHash("#home/settings?" + params)?.chat).toBeUndefined();
    expect(parseSettingsHash("#home/settings?chat=review")).toEqual({ section: "agents" });
    expect(buildSettingsHash("agents", { returnHash: "https://example.com", chat: "review" })).toBe(
      "#home/settings/agents",
    );
  });
});

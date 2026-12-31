import { describe, expect, it } from "vitest";
import { buildNewChatHash, isNewChatHash, newChatTarget } from "./mohenNewChatRoute";

describe("new conversation routing", () => {
  it("preserves project identity, including Chinese and reserved characters", () => {
    expect(buildNewChatHash()).toBe("#home/chat");
    const name = "作品 #2";
    const hash = buildNewChatHash(name);
    expect(isNewChatHash(hash)).toBe(true);
    expect(newChatTarget(hash)).toBe(name);
    expect(newChatTarget("#project/作品")).toBe("");
  });
  it("never creates a route target from a path traversal", () => {
    expect(buildNewChatHash("../项目")).toBe("#home/chat");
    expect(newChatTarget("#home/chat?project=..%2F项目")).toBe("");
    expect(isNewChatHash("#home/chat-other")).toBe(false);
  });
});

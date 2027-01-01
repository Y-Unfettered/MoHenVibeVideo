import { describe, expect, it } from "vitest";
import {
  listWorkspaceFiles,
  projectFileKind,
  resolveMarkdownImage,
  projectPreviewUrl,
} from "./mohenFileWorkspaceModel";
describe("project file viewer", () => {
  it("recognizes actual previewable formats and hides internal records", () => {
    const files = listWorkspaceFiles(
      [
        "docs/策划.md",
        "assets/a.png",
        "assets/a.mp4",
        "a.wav",
        "index.html",
        "mohen-workspace.json",
        ".env",
        ".hyperframes/run.json",
        "../other.md",
        "credentials/token.txt",
        "plan.pdf",
      ],
      [],
    );
    expect(files.map((f) => f.kind)).toEqual(["markdown", "image", "video", "audio", "text"]);
    expect(projectFileKind("a.markdown")).toBe("markdown");
  });
  it("only resolves images in the current project", () => {
    const files = ["assets/a b.png", "docs/notes.md"];
    expect(resolveMarkdownImage("测试", "docs/notes.md", "../assets/a%20b.png", files)).toBe(
      projectPreviewUrl("测试", "assets/a b.png"),
    );
    for (const path of [
      "https://example.org/a.png",
      "//host/a.png",
      "file:///tmp/a.png",
      "../../a.png",
      "../assets/missing.png",
      "%2Fassets/a.png",
      "../docs/notes.md",
    ])
      expect(resolveMarkdownImage("测试", "docs/notes.md", path, files)).toBeUndefined();
  });
});

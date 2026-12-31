// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import {
  newCue,
  splitCue,
  mergeCue,
  editCueText,
  renderMohenCaptions,
  parseMohenCaptions,
  writeCaptionRegion,
  importSrt,
} from "./mohenCaptions";
describe("MoHen native subtitle track", () => {
  it("preserves timing, highlights and styles across split and merge", () => {
    const a = newCue("视频制作很简单", 0, 4, { size: 62 });
    a.highlights = [0, 2, 4];
    a.suggested = [3, 4];
    const result = splitCue([a], a.id, 3)!;
    expect(result.cues.map((x) => x.text)).toEqual(["视频制", "作很简单"]);
    expect(result.cues.map((x) => x.highlights)).toEqual([[0, 2], [1]]);
    expect(result.cues[0]!.end).toBe(result.cues[1]!.start);
    expect(result.cues.map((x) => x.style.size)).toEqual([62, 62]);
    expect(mergeCue(result.cues, result.nextId)?.cues).toEqual([a]);
  });
  it("keeps stable project-content colours independent of the workbench palette", () => {
    const cue = newCue("text", 0, 2, { background: true, stroke: 1 });
    expect(cue.style.color).toBe("#ffffff");
    expect(cue.style.emphasis).toBe("#ffd180");
    expect(cue.style.strokeColor).toBe("#282924");
    const html = renderMohenCaptions([cue]);
    expect(html).toContain("text-shadow:0 2px 5px #00000099");
    expect(html).toContain("background:#00000099");
    expect(html).not.toContain("var(--mohen-palette");
  });
  it("remaps surviving highlights after text edits", () => {
    const a = newCue("现在试试", 0, 3);
    a.highlights = [0, 2, 3];
    expect(editCueText(a, "现在认真试试").highlights).toEqual([0, 4, 5]);
  });
  it("serializes real timed native clips and protects surrounding code", () => {
    const a = newCue('字幕 <script> & "字"', 0, 3, { underline: true, align: "right" });
    a.translation = "Words & <tags>";
    a.highlights = [0];
    const html = renderMohenCaptions([a], 7),
      doc = "<head>original</head><div>" + html + "</div>";
    expect(parseMohenCaptions(doc)).toEqual([a]);
    expect(html).toContain('data-start="0" data-duration="3" data-track-index="7"');
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("text-align:right");
    const next = writeCaptionRegion(doc, [{ ...a, text: "新字幕" }]);
    expect(next.startsWith("<head>original</head><div>")).toBe(true);
    expect(next).toContain('data-track-index="7"');
    expect(() => writeCaptionRegion("<div>unmanaged</div>", [a])).toThrow();
  });
  it("keeps native canvas position when editing a subtitle", () => {
    const a = newCue("one", 0, 2);
    const html = renderMohenCaptions([a]).replace("left:7%", "left:130px;translate:20px 30px");
    const next = writeCaptionRegion(html, [{ ...a, text: "two" }]);
    expect(next).toMatch(/left:\s*130px/);
    expect(next).toMatch(/translate:\s*20px 30px/);
    expect(parseMohenCaptions(next)?.[0]?.text).toBe("two");
  });
  it("imports ordered SRT cues, refusing overlap", () => {
    const s = "1\n00:00:00,300 --> 00:00:01,200\n你好\n\n2\n00:00:01,200 --> 00:00:02,000\n世界";
    expect(importSrt(s).map((c) => [c.start, c.end, c.text])).toEqual([
      [0.3, 1.2, "你好"],
      [1.2, 2, "世界"],
    ]);
    expect(() =>
      importSrt(s.replace("00:00:01,200 --> 00:00:02", "00:00:01,100 --> 00:00:02")),
    ).toThrow();
  });
});

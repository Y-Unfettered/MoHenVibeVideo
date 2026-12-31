import { toHexColor } from "../components/editor/colorValue";

// MoHen's editable subtitles are an explicitly owned region in the native HTML.
// Unmanaged/third-party caption compositions are not rewritten.
export const CAPTION_START = "<!-- mohen:captions:start -->";
export const CAPTION_END = "<!-- mohen:captions:end -->";
export type CaptionAlign = "left" | "center" | "right";
export interface MohenTextStyle {
  font: string;
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string;
  emphasis: string;
  letter: number;
  line: number;
  align: CaptionAlign;
  stroke: number;
  strokeColor: string;
  shadow: boolean;
  background: boolean;
}
// These are project-content defaults, not workbench chrome; serialize stable
// sRGB values into the project so changing the app theme cannot recolour video.
const projectColor = (red: number, green: number, blue: number) => toHexColor({ red, green, blue });
const captionShade = projectColor(0, 0, 0) + "99"; // 60% alpha (the original 4-digit hex expanded).
export const DEFAULT_MOHEN_STYLE: MohenTextStyle = {
  font: "Arial, sans-serif",
  size: 48,
  bold: true,
  italic: false,
  underline: false,
  color: projectColor(255, 255, 255),
  emphasis: projectColor(255, 209, 128),
  letter: 0,
  line: 1.35,
  align: "center",
  stroke: 0,
  strokeColor: projectColor(40, 41, 36),
  shadow: true,
  background: false,
};
export interface MohenCue {
  id: string;
  start: number;
  end: number;
  text: string;
  translation: string;
  highlights: number[];
  suggested: number[];
  style: MohenTextStyle;
}
export const MOHEN_FONTS = [
  "Arial, sans-serif",
  "Microsoft YaHei, sans-serif",
  "PingFang SC, sans-serif",
  "Noto Sans CJK SC, sans-serif",
  "Georgia, serif",
  "monospace",
];
const esc = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const ms = (s: number) => Math.round(s * 1000) / 1000;
const id = () =>
  "mohen-sub-" +
  (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)).replaceAll("-", "");
const chars = (s: string) => Array.from(s);
const validIndices = (values: unknown, length: number) =>
  Array.isArray(values)
    ? [
        ...new Set(
          values.filter(
            (v): v is number =>
              typeof v === "number" && Number.isInteger(v) && v >= 0 && v < length,
          ),
        ),
      ].sort((a, b) => a - b)
    : [];
function number(v: unknown, fallback: number, min: number, max: number) {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}
function color(v: unknown, fallback: string) {
  return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
}
export function normalizeStyle(s: Partial<MohenTextStyle> = {}): MohenTextStyle {
  const d = DEFAULT_MOHEN_STYLE;
  return {
    font: MOHEN_FONTS.includes(s.font ?? "") ? s.font! : d.font,
    size: number(s.size, d.size, 12, 240),
    bold: s.bold ?? d.bold,
    italic: s.italic ?? d.italic,
    underline: s.underline ?? d.underline,
    color: color(s.color, d.color),
    emphasis: color(s.emphasis, d.emphasis),
    letter: number(s.letter, d.letter, -10, 40),
    line: number(s.line, d.line, 0.7, 3),
    align: s.align === "left" || s.align === "right" ? s.align : "center",
    stroke: number(s.stroke, d.stroke, 0, 12),
    strokeColor: color(s.strokeColor, d.strokeColor),
    shadow: s.shadow ?? d.shadow,
    background: s.background ?? d.background,
  };
}
export function newCue(
  text: string,
  start: number,
  end: number,
  style: Partial<MohenTextStyle> = {},
): MohenCue {
  return {
    id: id(),
    start: ms(start),
    end: ms(end),
    text,
    translation: "",
    highlights: [],
    suggested: [],
    style: normalizeStyle(style),
  };
}
export function readCaptionRegion(
  source: string,
): { start: number; end: number; html: string } | null {
  const start = source.indexOf(CAPTION_START),
    close = source.indexOf(CAPTION_END);
  if (
    start < 0 ||
    close < start ||
    source.indexOf(CAPTION_START, start + 1) !== -1 ||
    source.indexOf(CAPTION_END, close + 1) !== -1
  )
    return null;
  const end = close + CAPTION_END.length;
  return { start, end, html: source.slice(start, end) };
}
export function parseMohenCaptions(source: string): MohenCue[] | null {
  const region = readCaptionRegion(source);
  if (!region) return null;
  const doc = new DOMParser().parseFromString(region.html, "text/html");
  const cues: MohenCue[] = [];
  const seen = new Set<string>();
  for (const el of doc.querySelectorAll("[data-mohen-cue]")) {
    const raw = JSON.parse(decodeURIComponent(el.getAttribute("data-mohen-cue") ?? ""));
    const start = Number(el.getAttribute("data-start")),
      duration = Number(el.getAttribute("data-duration"));
    if (
      !raw.id ||
      !/^mohen-sub-[a-z0-9]+$/i.test(raw.id) ||
      seen.has(raw.id) ||
      typeof raw.text !== "string" ||
      !Number.isFinite(start) ||
      start < 0 ||
      !Number.isFinite(duration) ||
      duration <= 0
    )
      throw new Error("字幕轨数据损坏，未覆盖源文件");
    seen.add(raw.id);
    cues.push({
      id: raw.id,
      start: ms(start),
      end: ms(start + duration),
      text: raw.text,
      translation: typeof raw.translation === "string" ? raw.translation : "",
      highlights: validIndices(raw.highlights, chars(raw.text).length),
      suggested: validIndices(raw.suggested, chars(raw.text).length),
      style: normalizeStyle(raw.style),
    });
  }
  return cues.sort((a, b) => a.start - b.start);
}
function renderText(cue: MohenCue) {
  const marked = new Set(cue.highlights);
  let result = "",
    highlighted = false;
  chars(cue.text).forEach((ch, i) => {
    const mark = marked.has(i);
    if (mark !== highlighted) {
      result += mark ? '<span style="color:' + cue.style.emphasis + '">' : "</span>";
      highlighted = mark;
    }
    result += esc(ch);
  });
  return result + (highlighted ? "</span>" : "");
}
export function renderMohenCaptions(cues: MohenCue[], track = 5): string {
  const lines = cues.map((cue, index) => {
    const s = normalizeStyle(cue.style);
    const data = encodeURIComponent(JSON.stringify({ ...cue, style: s }));
    const style = [
      "position:absolute",
      "left:7%",
      "bottom:5%",
      "width:86%",
      "height:auto",
      "box-sizing:border-box",
      "z-index:100",
      "pointer-events:auto",
      "white-space:pre-wrap",
      "overflow-wrap:anywhere",
      "font-family:" + s.font,
      "font-size:" + s.size + "px",
      "font-weight:" + (s.bold ? 700 : 400),
      "font-style:" + (s.italic ? "italic" : "normal"),
      "text-decoration:" + (s.underline ? "underline" : "none"),
      "color:" + s.color,
      "letter-spacing:" + s.letter + "px",
      "line-height:" + s.line,
      "text-align:" + s.align,
      s.stroke ? "-webkit-text-stroke:" + s.stroke + "px " + s.strokeColor : "",
      s.shadow ? "text-shadow:0 2px 5px " + captionShade : "",
      s.background ? "background:" + captionShade + ";border-radius:12px;padding:10px 22px" : "",
    ]
      .filter(Boolean)
      .join(";");
    return (
      '  <div id="' +
      esc(cue.id) +
      '" class="clip mohen-subtitle" data-start="' +
      ms(cue.start) +
      '" data-duration="' +
      ms(cue.end - cue.start) +
      '" data-track-index="' +
      track +
      '" data-timeline-label="字幕 ' +
      String(index + 1).padStart(2, "0") +
      " · " +
      esc(cue.text.slice(0, 28)) +
      '" data-mohen-cue="' +
      esc(data) +
      '" style="' +
      esc(style) +
      '">' +
      renderText({ ...cue, style: s }) +
      (cue.translation
        ? '<div style="font-size:0.63em;line-height:1.25;margin-top:0.12em">' +
          esc(cue.translation) +
          "</div>"
        : "") +
      "</div>"
    );
  });
  return CAPTION_START + "\n" + lines.join("\n") + "\n" + CAPTION_END;
}
export function writeCaptionRegion(source: string, cues: MohenCue[]): string {
  const region = readCaptionRegion(source);
  if (!region) throw new Error("当前工程没有 MoHen 管理字幕轨，未改动源文件。");
  const track = Number(/data-track-index="(\d+)"/.exec(region.html)?.[1] ?? 5);
  // Preserve native canvas positioning, transforms, sizes and persisted editing
  // identifiers of existing cues; typography remains owned by the subtitle panel.
  const oldDoc = new DOMParser().parseFromString(region.html, "text/html");
  const rendered = renderMohenCaptions(cues, track);
  const nextDoc = new DOMParser().parseFromString(rendered, "text/html");
  const owned = new Set([
    "font-family",
    "font-size",
    "font-weight",
    "font-style",
    "text-decoration",
    "color",
    "letter-spacing",
    "line-height",
    "text-align",
    "-webkit-text-stroke",
    "text-shadow",
    "background",
    "border-radius",
    "padding",
    "white-space",
    "overflow-wrap",
  ]);
  const oldEls = new Map(
    Array.from(oldDoc.querySelectorAll<HTMLElement>("[data-mohen-cue]")).map((el) => [el.id, el]),
  );
  const nextEls = Array.from(nextDoc.querySelectorAll<HTMLElement>("[data-mohen-cue]"));
  for (const el of nextEls) {
    const previous = oldEls.get(el.id);
    if (!previous) continue;
    for (let i = 0; i < previous.style.length; i++) {
      const key = previous.style.item(i);
      if (!owned.has(key))
        el.style.setProperty(
          key,
          previous.style.getPropertyValue(key),
          previous.style.getPropertyPriority(key),
        );
    }
    for (const attr of Array.from(previous.attributes))
      if (attr.name.startsWith("data-hf-")) el.setAttribute(attr.name, attr.value);
  }
  const updated =
    CAPTION_START + "\n" + nextEls.map((el) => "  " + el.outerHTML).join("\n") + "\n" + CAPTION_END;
  return source.slice(0, region.start) + updated + source.slice(region.end);
}
export function editCueText(cue: MohenCue, text: string): MohenCue {
  const old = chars(cue.text),
    next = chars(text);
  let head = 0,
    tail = 0;
  while (head < old.length && head < next.length && old[head] === next[head]) head++;
  while (
    tail < old.length - head &&
    tail < next.length - head &&
    old[old.length - 1 - tail] === next[next.length - 1 - tail]
  )
    tail++;
  const remap = (list: number[]) =>
    list.flatMap((i) =>
      i < head ? [i] : i >= old.length - tail ? [i + next.length - old.length] : [],
    );
  return { ...cue, text, highlights: remap(cue.highlights), suggested: remap(cue.suggested) };
}
export function splitCue(
  cues: MohenCue[],
  cueId: string,
  caret: number,
): { cues: MohenCue[]; nextId: string } | null {
  const i = cues.findIndex((c) => c.id === cueId),
    cue = cues[i];
  if (!cue || caret <= 0 || caret >= cue.text.length || cue.end - cue.start < 0.1) return null;
  const left = cue.text.slice(0, caret),
    right = cue.text.slice(caret),
    n = chars(left).length,
    total = chars(cue.text).length;
  if (!left.trim() || !right.trim() || n >= total) return null;
  const split = ms(
    Math.max(
      cue.start + 0.05,
      Math.min(cue.end - 0.05, cue.start + ((cue.end - cue.start) * n) / total),
    ),
  );
  const nextId = id(),
    before = {
      ...cue,
      text: left,
      end: split,
      highlights: cue.highlights.filter((x) => x < n),
      suggested: cue.suggested.filter((x) => x < n),
    };
  const after = {
    ...cue,
    id: nextId,
    start: split,
    text: right,
    translation: "",
    highlights: cue.highlights.filter((x) => x >= n).map((x) => x - n),
    suggested: cue.suggested.filter((x) => x >= n).map((x) => x - n),
  };
  return { cues: [...cues.slice(0, i), before, after, ...cues.slice(i + 1)], nextId };
}
export function mergeCue(
  cues: MohenCue[],
  cueId: string,
): { cues: MohenCue[]; nextId: string; caret: number } | null {
  const i = cues.findIndex((c) => c.id === cueId);
  if (i <= 0) return null;
  const a = cues[i - 1]!,
    b = cues[i]!,
    n = chars(a.text).length;
  const next = {
    ...a,
    text: a.text + b.text,
    end: b.end,
    translation: [a.translation, b.translation].filter(Boolean).join(" "),
    highlights: [...a.highlights, ...b.highlights.map((x) => x + n)],
    suggested: [...a.suggested, ...b.suggested.map((x) => x + n)],
  };
  return {
    cues: [...cues.slice(0, i - 1), next, ...cues.slice(i + 1)],
    nextId: a.id,
    caret: a.text.length,
  };
}
export function importSrt(source: string): MohenCue[] {
  const parseTime = (h: string, m: string, s: string, ms: string) =>
    +h * 3600 + +m * 60 + +s + +ms.padEnd(3, "0") / 1000;
  const rows = source
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n\s*\r?\n/)
    .map((block) => {
      const lines = block.split(/\r?\n/);
      const i = lines.findIndex((l) => l.includes("-->"));
      if (i < 0) throw new Error("SRT 时间行无效");
      const m =
        /(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/.exec(
          lines[i] ?? "",
        );
      if (!m) throw new Error("SRT 时间格式无效");
      const start = parseTime(m[1]!, m[2]!, m[3]!, m[4]!),
        end = parseTime(m[5]!, m[6]!, m[7]!, m[8]!);
      if (
        end <= start ||
        !lines
          .slice(i + 1)
          .join("\n")
          .trim()
      )
        throw new Error("SRT 字幕为空或时间无效");
      return newCue(lines.slice(i + 1).join("\n"), start, end);
    })
    .sort((a, b) => a.start - b.start);
  if (!rows.length || rows.some((r, i) => i > 0 && r.start < rows[i - 1]!.end))
    throw new Error("SRT 字幕时间重叠，先修正后导入。");
  return rows;
}

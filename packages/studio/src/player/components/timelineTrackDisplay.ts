/**
 * The one owner of "what track number does the user see".
 *
 * `TimelineElement.track` is a z-order SORT key, not a row number. Every
 * whether it is rendered by a component or baked into an undo-history label,
 * routes through here; the raw key stays in callbacks and lookups only.
 */

/** Ascending distinct track keys; the drawn rows also group audio (`displayTrackOrder`). */
export function timelineTrackOrder(elements: readonly { track: number }[]): number[] {
  return [...new Set(elements.map((element) => element.track))].sort((a, b) => a - b);
}

/**
 * A track key's 1-based display row, or null when the key is not in
 * `trackOrder` at all.
 *
 * Both callers build `trackOrder` from the same elements the key came from, so
 * null is unreachable by construction today. It is null rather than a number
 * because the only numbers available to return (the end row, the last row) are
 * indistinguishable from a real answer: a label would announce a row the user
 * can see is wrong, and nothing upstream would ever learn it had guessed.
 */
export function trackDisplayNumber(trackOrder: readonly number[], track: number): number | null {
  const row = trackOrder.indexOf(track);
  return row < 0 ? null : row + 1;
}

/**
 * The `" 3"` in `Hide track 3`, empty when there is no display row to name.
 * Announcing "Hide track" is thin; announcing an invented row is wrong.
 */
export function trackDisplaySuffix(displayNumber: number | null): string {
  return displayNumber === null ? "" : ` ${displayNumber}`;
}

/**
 * Display-only Chinese mapping for names generated from an element's id/class
 * (e.g. "Windows 2 window b" → "窗口 2 窗口 b"). The underlying project data is
 * never touched. A name is only mapped when it looks system-generated:
 * every word is a known generated-name word and it carries a number or
 * single-letter suffix (or it is an exact system default). User-authored
 * names are shown exactly as written.
 */
const DISPLAY_NAME_WORDS: Record<string, string> = {
  window: "窗口",
  windows: "窗口",
  layer: "图层",
  layers: "图层",
  track: "轨道",
  tracks: "轨道",
  clip: "片段",
  clips: "片段",
  scene: "场景",
  scenes: "场景",
  element: "元素",
  elements: "元素",
  text: "文本",
  image: "图片",
  images: "图片",
  video: "视频",
  audio: "音频",
  caption: "字幕",
  captions: "字幕",
  subtitle: "字幕",
  subtitles: "字幕",
  background: "背景",
  title: "标题",
  button: "按钮",
  panel: "面板",
  frame: "帧",
  group: "组",
  voiceover: "旁白",
  narration: "旁白",
  voice: "人声",
  music: "音乐",
  container: "容器",
  wrapper: "包裹层",
  header: "页眉",
  footer: "页脚",
  sidebar: "侧边栏",
  modal: "弹窗",
  dialog: "对话框",
  menu: "菜单",
  card: "卡片",
  icon: "图标",
  main: "主",
  top: "顶部",
  bottom: "底部",
  left: "左",
  right: "右",
  center: "居中",
  centre: "居中",
  new: "新建",
  untitled: "未命名",
  copy: "副本",
  div: "div",
  index: "index",
};

/**
 * Single-word names the system itself assigns (a user naming a layer exactly
 * one of these is indistinguishable from the default, and the default is by
 * far the common case).
 */
const SYSTEM_DEFAULT_NAMES: Record<string, string> = {
  voiceover: "旁白",
  narration: "旁白",
  untitled: "未命名",
};

export function localizeDisplayName(name: string): string {
  // A raw id/class ("clip-1", "window_b") is an identifier, not a generated
  // display name — only the humanized, space-separated form is mapped.
  if (/[-_]/.test(name)) return name;
  const exact = SYSTEM_DEFAULT_NAMES[name.trim().toLowerCase()];
  if (exact) return exact;
  const tokens = name.split(/(\s+)/);
  const words = tokens.filter((token) => /[A-Za-z]/.test(token));
  // Conservative: a multi-word name is only treated as system-generated when
  // it carries a generated suffix — a number ("Track 1") or a single letter
  // ("window b") — and every word is a known generated-name word. A name a
  // user authored from plain words ("Video Title", "Main Window", "New
  // Text") has no such suffix and is shown exactly as written, even when
  // every word happens to be in the map.
  const hasGeneratedSuffix = tokens.some(
    (token) => /^\d+$/.test(token) || /^[A-Za-z]$/.test(token),
  );
  const generated =
    hasGeneratedSuffix &&
    words.every(
      (word) =>
        word.length === 1 ||
        Object.hasOwn(DISPLAY_NAME_WORDS, word.toLowerCase()) ||
        /^\d+$/.test(word),
    );
  if (!generated || words.length === 0) return name;
  return tokens
    .map((token) => DISPLAY_NAME_WORDS[token.toLowerCase()] ?? token)
    .join("")
    .replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "$1");
}

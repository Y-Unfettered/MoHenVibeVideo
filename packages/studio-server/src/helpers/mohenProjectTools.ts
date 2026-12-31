import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { replaceFileAtomically } from "@hyperframes/core/atomic-file";
import { parse, type DefaultTreeAdapterMap } from "parse5";

export class ProjectToolError extends Error {}
function tool(name: string, description: string, fields: string[] = []) {
  return {
    type: "function",
    name,
    description,
    parameters: {
      type: "object",
      properties: Object.fromEntries(fields.map((name) => [name, { type: "string" }])),
      required: fields,
      additionalProperties: false,
    },
  };
}
export const projectTools = [
  tool("list_project", "列出本工程可读源码、字幕和素材名称。"),
  tool("read_project", "读取列出的 UTF-8 合成、样式、脚本或字幕。path 必须是列表中的相对路径。", [
    "path",
  ]),
  tool("read_hyperframes", "只读查看工作台内置 HyperFrames 规范。"),
  tool(
    "replace_text",
    "仅当用户要求修改时，暂存已读取 HTML 中唯一一处普通文字替换。before 和 after 均为纯文本。一轮限一个文件，正常结束后才保存。",
    ["path", "before", "after"],
  ),
];

const source = /\.(?:html|css|js|mjs|srt|vtt)$/i;
const asset = /\.(?:mp4|webm|mov|png|jpg|jpeg|svg|webp|wav|mp3|m4a|woff2?)$/i;
const safeName = /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,150}$/u;
const failure = () =>
  new ProjectToolError("文件不在可读清单、已变化或超出限制。请检查工程后重试。");

function readChecked(file: string) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 256_000 || realpathSync(file) !== file)
    throw failure();
  const fd = openSync(file, "r");
  try {
    const actual = fstatSync(fd);
    if (
      stat.dev !== actual.dev ||
      stat.ino !== actual.ino ||
      actual.nlink !== 1 ||
      actual.size > 256_000
    )
      throw failure();
    const data = readFileSync(fd);
    const text = data.toString("utf8");
    if (
      !Buffer.from(text).equals(data) ||
      text.includes("\0") ||
      /(?:sk-[\w-]{12,}|-----BEGIN [\w ]*PRIVATE KEY|(?:api[_-]?key|access[_-]?token|password)\s*["']?\s*[:=])/i.test(
        text,
      )
    )
      throw failure();
    return text;
  } finally {
    closeSync(fd);
  }
}

function replaceVisibleText(html: string, before: string, after: string) {
  const offsets: number[] = [];
  if (
    !before.trim() ||
    !after.trim() ||
    before === after ||
    /[<>&\p{Cc}]/u.test(before + after) ||
    before.length > 2000 ||
    after.length > 2000
  )
    throw new ProjectToolError("请使用唯一、无标签且有变化的短文本。");
  function matches(node: DefaultTreeAdapterMap["node"], inBody = false): void {
    if (
      "tagName" in node &&
      [
        "script",
        "style",
        "noscript",
        "template",
        "textarea",
        "iframe",
        "object",
        "svg",
        "math",
        "xmp",
        "plaintext",
      ].includes(node.tagName)
    )
      return;
    const loc = node.sourceCodeLocation;
    if ("value" in node && node.nodeName === "#text" && loc && inBody) {
      const text = html.slice(loc.startOffset, loc.endOffset);
      if (text !== node.value) return;
      const index = text.indexOf(before);
      if (index < 0) return;
      if (index !== text.lastIndexOf(before)) throw new ProjectToolError("请指定唯一的正文片段。");
      offsets.push(loc.startOffset + index);
    }
    if ("childNodes" in node)
      for (const n of node.childNodes) matches(n, inBody || node.nodeName === "body");
  }
  matches(parse(html, { sourceCodeLocationInfo: true }));
  const [at] = offsets;
  if (at === undefined || offsets.length !== 1)
    throw new ProjectToolError("仅支持替换 HTML 正文中的唯一普通文本。");
  return html.slice(0, at) + after + html.slice(at + before.length);
}

/** A turn owns its snapshot. Model input is never passed to a shell or resolved as an arbitrary path. */
export function createProjectTools(dir: string, skillPath: string, verify: () => void) {
  const root = resolve(dir);
  const snapshots = new Map<string, string>();
  let pending: { path: string; text: string } | undefined;
  function scan() {
    verify();
    if (realpathSync(root) !== root || lstatSync(root).isSymbolicLink()) throw failure();
    const paths = new Map<string, string>();
    for (const folder of ["", "compositions", "styles", "scripts", "assets", "subtitles"]) {
      const base = join(root, folder);
      try {
        if (!lstatSync(base).isDirectory() || realpathSync(base) !== base) continue;
        for (const entry of readdirSync(base, { withFileTypes: true })) {
          if (paths.size >= 500) break;
          if (
            !entry.isFile() ||
            !safeName.test(entry.name) ||
            (!source.test(entry.name) && !asset.test(entry.name))
          )
            continue;
          paths.set(folder ? folder + "/" + entry.name : entry.name, join(base, entry.name));
        }
      } catch {
        continue;
      }
    }
    return paths;
  }
  function checked(path: string) {
    const file = scan().get(path);
    if (!file || !source.test(path)) throw failure();
    return file;
  }
  return {
    call(name: string, args: Record<string, unknown>) {
      verify();
      const spec = projectTools.find((t) => t.name === name);
      if (
        !spec ||
        Object.keys(args).length !== spec.parameters.required.length ||
        spec.parameters.required.some((k) => typeof args[k] !== "string")
      )
        throw new ProjectToolError("商汤请求了不支持的工具或参数，本轮已停止。");
      if (name === "list_project") return [...scan().keys()];
      if (name === "read_hyperframes") return readChecked(resolve(skillPath)).slice(0, 24000);
      const { path, before, after } = args;
      if (typeof path !== "string") throw failure();
      const current = readChecked(checked(path));
      if (name === "read_project") {
        if (pending?.path === path) return pending.text;
        snapshots.set(path, current);
        return current;
      }
      if (
        typeof before !== "string" ||
        typeof after !== "string" ||
        !path.endsWith(".html") ||
        snapshots.get(path) !== current ||
        (pending && pending.path !== path)
      )
        throw failure();
      pending = { path, text: replaceVisibleText(pending?.text ?? current, before, after) };
      return "已暂存，本轮正常结束后保存。";
    },
    commit() {
      if (!pending) return;
      const file = checked(pending.path);
      if (readChecked(file) !== snapshots.get(pending.path)) throw failure();
      verify();
      replaceFileAtomically(file, pending.text);
      pending = undefined;
    },
  };
}

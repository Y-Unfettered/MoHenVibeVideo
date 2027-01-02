import {
  closeSync,
  copyFileSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import type { NativeProjectRunner, NativeCommand } from "./mohenNativeProjectCommands.js";
import { isWritableInProject, isPrivateProjectPath } from "./safePath.js";
import { createFileAtomically, replaceFileAtomically } from "@hyperframes/core/atomic-file";
import { parse, parseFragment, type DefaultTreeAdapterMap } from "parse5";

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
  tool(
    "read_project",
    "读取列出的 UTF-8 合成、样式、脚本或字幕；原生模式可读取 SVG，长 SVG 请走 read_project_range。path 必须是列表中的相对路径。",
    ["path"],
  ),
  tool("read_hyperframes", "只读查看工作台内置 HyperFrames 规范。"),
  tool(
    "replace_text",
    "仅当用户要求修改时，暂存已读取 HTML 中唯一一处普通文字替换。before 和 after 均为纯文本。一轮限一个文件，正常结束后才保存。",
    ["path", "before", "after"],
  ),
];

export const nativeProjectTools = [
  tool(
    "read_project_range",
    "读取同一工程源码文件的指定字符区间。offset 为从 0 开始的 UTF-16 字符偏移，length 为 1 至 24000 的十进制字符串。长文件分段读取，返回 total 和 nextOffset。",
    ["path", "offset", "length"],
  ),
  tool(
    "write_source",
    "在隔离草稿中创建或完整重写 HTML/CSS/JS/字幕、安全的静态SVG及 Markdown/纯文本策划文档。已有文件必须先 read_project；新文件使用相对路径。每轮成功后统一保存。",
    ["path", "content"],
  ),
  tool(
    "edit_source",
    "在草稿中精确替换源码中唯一的片段，可修改标签、CSS、GSAP 或字幕；先 read_project。",
    ["path", "before", "after"],
  ),
  tool(
    "run_hyperframes",
    "真实调用本机 HyperFrames：command=lint（静态规范）、check（运行时/布局/对比度/实际画面视觉质检与截图）、check_range（仅指定全片时间区间内的运行时检查，静态lint仍全工程）、snapshot（实际帧截图）或 render（MP4）。times 为逗号分隔秒数，最多 6 个；lint 使用空字符串；render 全片使用空字符串；render 分段使用两个升序全片秒数（start,end），保留对应音轨；check_range 同样使用两个升序全片秒数，局部检查不代表全片验收。仅允许这些命令，不接受任意终端参数。",
    ["command", "times"],
  ),
  tool(
    "read_skill_reference",
    "读取 HyperFrames 内置规范引用文档，例如 references/format.md 或 references/runtimes.md。",
    ["path"],
  ),
];
export type NativeProjectOptions = {
  runner: NativeProjectRunner;
  signal: AbortSignal;
  outputDir: string;
  projectId: string;
  authorizeMutation?: () => Promise<boolean>;
  onCommittedDocuments?: (paths: string[]) => void;
};
const source = /\.(?:html|css|js|mjs|srt|vtt|md|markdown|txt)$/i;
const svgSource = /\.svg$/i;
const documentFile = /\.(?:md|markdown|txt)$/i;
const asset = /\.(?:mp4|webm|mov|png|jpg|jpeg|svg|webp|wav|mp3|m4a|woff2?)$/i;
const safeName = /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,150}$/u;
const blocked = new Set([
  "node_modules",
  "vendor",
  "build",
  "dist",
  "renders",
  "outputs",
  "coverage",
  "secrets",
  "credentials",
  "auth",
  "config",
]);
const approvedFolders = new Set([
  "compositions",
  "styles",
  "scripts",
  "assets",
  "subtitles",
  "docs",
  "fonts",
  "images",
  "audio",
  "video",
  "media",
]);
const reserved = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
function validRelative(path: string) {
  const parts = path.split("/");
  return (
    path.length < 400 &&
    parts.length <= 8 &&
    parts.every(
      (p) =>
        safeName.test(p) && !/[. ]$/.test(p) && !reserved.test(p) && !blocked.has(p.toLowerCase()),
    ) &&
    !isPrivateProjectPath(path)
  );
}
function missing(path: string) {
  try {
    lstatSync(path);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT";
  }
}
function checkedContent(text: string) {
  if (
    !text ||
    Buffer.byteLength(text) > 256_000 ||
    text.includes("\0") ||
    /(?:sk-[\w-]{12,}|-----BEGIN [\w ]*PRIVATE KEY|(?:api[_-]?key|access[_-]?token|password)\s*["']?\s*[:=])/i.test(
      text,
    )
  )
    throw failure();
  return text;
}
function safeSourceForNative(text: string) {
  // A project-only native render must not resolve absolute local file URLs or
  // remote media/stylesheet URLs in source. Runtime requests are also isolated by
  // the native browser's local-only network policy. Conventional GSAP URLs are
  // retained for HyperFrames' built-in local GSAP substitution.
  if (/(?:file:\/\/|["'=(]\s*[a-z]:[\\/]|["'=(]\s*\\\\)/i.test(text))
    throw new ProjectToolError("项目源码包含绝对文件路径，请先导入素材并改成工程内相对路径。");
  return text;
}
function validateStaticSvg(text: string) {
  // The project may contain already-imported opaque SVG assets. Editing one
  // through the Agent is limited to static SVG in the existing project scope.
  // Do not permit new script/event handlers, foreign content, DTDs, external
  // references, CSS imports or escaped entities in URI-bearing attributes.
  if (
    !/^\s*(?:<\?xml\s+[^?]*\?>\s*)?<svg\b(?:[^>]*\/>|[\s\S]*<\/svg>)\s*$/i.test(text) ||
    /<!\s*(?:DOCTYPE|ENTITY)|<\?(?!xml\s)|<\/?\s*[\w-]+:|<\s*(?:script|foreignObject|iframe|object|embed|style|animate|set|animateTransform|animateMotion|mpath|a)\b|\bon[a-z]+\s*=|@import|javascript\s*:|\\|\b(?:https?|file|ftp):\/\//i.test(
      text.replace(/\bxmlns(?::[\w-]+)?\s*=\s*(["'])http:\/\/www\.w3\.org\/[^"']+\1/gi, ""),
    )
  )
    throw new ProjectToolError("仅允许工程内静态 SVG 矢量源码，不允许脚本、外部引用或活动内容。");
  // Inspect browser-decoded values too: numeric entities can otherwise hide
  // URL tokens or an external reference from the raw-text guard. This is a
  // conservative static SVG subset; actual XML decoding is verified separately.
  const fragment = parseFragment(text);
  const roots = fragment.childNodes.filter((node) => "tagName" in node);
  if (roots.length !== 1 || roots[0]?.tagName !== "svg")
    throw new ProjectToolError("仅允许一个静态 SVG 根节点。");
  const visit = (node: DefaultTreeAdapterMap["node"]) => {
    if ("tagName" in node) {
      if (
        node.namespaceURI !== "http://www.w3.org/2000/svg" ||
        /^(?:script|foreignObject|iframe|object|embed|style|animate|set|animateTransform|animateMotion|mpath|a)$/i.test(
          node.tagName,
        )
      )
        throw new ProjectToolError("SVG 包含非静态矢量内容。");
      for (const attr of node.attrs) {
        const name = attr.name.toLowerCase();
        const value = attr.value.trim();
        if (name === "xmlns" || attr.prefix === "xmlns") {
          if (!/^http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)$/.test(value))
            throw new ProjectToolError("不支持额外 SVG 命名空间。");
          continue;
        }
        if (
          /^on[a-z]+$/.test(name) ||
          name === "base" ||
          name === "xml:base" ||
          /@import|javascript\s*:|\\|(?:https?|file|ftp):\/\//i.test(value)
        )
          throw new ProjectToolError("SVG 属性包含活动内容或外部引用。");
        if (name === "href" || name === "src") {
          if (
            !/^#[\w.-]+$/.test(value) &&
            !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(value)
          )
            throw new ProjectToolError("SVG 引用仅允许本文件片段或嵌入的静态位图。");
        }
        for (const match of value.matchAll(/url\(\s*([^)]*)\)/gi)) {
          if (!/^["']?#[\w.-]+["']?$/.test((match[1] ?? "").trim()))
            throw new ProjectToolError("SVG CSS url() 仅允许本文件内的矢量定义。");
        }
      }
    }
    if ("childNodes" in node) for (const child of node.childNodes) visit(child);
  };
  visit(roots[0]);
}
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

/** Load the checked-in official skill once at the host before inference.
 * MoHen owns the local preview/history and permission boundaries. Official
 * telemetry, cloud downloads, installs and publishing are not authorization. */
export function readHyperFramesSkill(skillPath: string): string {
  return readChecked(resolve(skillPath));
}

export function hyperFramesSkillContext(skill: string): string {
  return [
    "【MoHen 已从本机载入 HyperFrames 官方 Skill】创作任务必须遵循其合成契约、可编辑性、时间线、相关类型参考及检查/截图/修复流程；最后一次修改后必须按真实工具能力检查并修正问题；用户明确要求成片才渲染，不把未验证的内容当成成功。普通问答不修改工程。",
    "官方 Skill 中的命令示例须映射为当前 Agent 已获授权的本地工具（如 read_skill_reference 路径 references/types/explainer.md、run_hyperframes lint/check/check_range/snapshot/render），Codex 可使用其已获授权的本地 CLI。MoHen 已管理工程历史和预览。默认不执行 telemetry/events、联网、安装、云渲染、分享、发布等外部行为；没有工具时如实说明，不虚构执行。不要为了重复读取已经提供的 SKILL.md 浪费请求。",
    "本工作台的 check / check_range 已接入确定性视觉质检：使用实际采样画面检查纯色/空帧、文字越界/重叠及对比度，关注 visualQa.findings 的严重度、精确全局秒数与截图证据；先修复客观问题再复查。已获授权的本机 HyperFrames CLI 可显式使用 check --visual-qa --snapshots，局部检查加 --range start,end。无实际采样不得称通过，采样不是逐帧穷尽，也不是对主观审美或故事是否清楚的证明；有艺术意图的纯色转场请如实说明并结合真实画面审查，不伪造通过。",
    "以下是本机 Skill 原文：",
    skill,
    "【HyperFrames Skill 原文结束】",
  ].join("\n");
}
/** A turn owns its snapshot. Model input is never passed to a shell or resolved as an arbitrary path.
 * Native checks run on a private copy. Only a host-verified recovery checkpoint may be
 * published as partial; cancelled or unverified drafts never publish. */
export function createProjectTools(
  dir: string,
  skillPath: string,
  verify: () => void,
  native?: NativeProjectOptions,
) {
  const root = resolve(dir);
  const snapshots = new Map<string, string | null>();
  const pending = new Map<string, string>();
  let stage: string | undefined;
  let stageDir: string | undefined;
  let revision = 0;
  const artifacts: { path: string; name: string; revision: number }[] = [];
  let verifiedCheckpoint: { pending: Map<string, string>; artifacts: typeof artifacts } | undefined;
  const copied = new Map<string, { size: number; mtime: number; ino: number }>();
  function assertRoot() {
    verify();
    if (realpathSync(root) !== root || lstatSync(root).isSymbolicLink()) throw failure();
  }
  function scan() {
    assertRoot();
    const paths = new Map<string, string>();
    function walk(folder: string, depth: number) {
      const base = join(root, folder);
      if (depth > 6 || paths.size >= 500) return;
      try {
        if (!lstatSync(base).isDirectory() || realpathSync(base) !== base) return;
        for (const entry of readdirSync(base, { withFileTypes: true })) {
          if (paths.size >= 500) break;
          const path = folder ? folder + "/" + entry.name : entry.name;
          if (!validRelative(path)) continue;
          if (
            entry.isDirectory() &&
            native &&
            (folder || approvedFolders.has(entry.name.toLowerCase()))
          )
            walk(path, depth + 1);
          if (entry.isFile() && (source.test(path) || asset.test(path)))
            paths.set(path, join(root, path));
        }
      } catch {
        /* an unreadable folder is not an allowed target */
      }
    }
    walk("", 0);
    // Existing callers (legacy tests/limited providers) retain the old shallow folders.
    if (!native)
      for (const folder of ["compositions", "styles", "scripts", "assets", "subtitles"])
        walk(folder, 1);
    return paths;
  }
  function checked(path: string) {
    const file = scan().get(path);
    if (!file) throw failure();
    if (!source.test(path) && !(native && svgSource.test(path))) {
      if (asset.test(path))
        throw new ProjectToolError(
          "该路径是可引用的素材而非当前可编辑源码。请使用相对素材路径引用它，不要反复调用 read_project 或 read_project_range；SVG 源码修复可先通过工作台文件工具处理。",
        );
      throw failure();
    }
    return file;
  }
  function target(path: string, create = false) {
    assertRoot();
    if (
      !validRelative(path) ||
      !(source.test(path) || (native && svgSource.test(path))) ||
      !isWritableInProject(root, path, "file")
    )
      throw failure();
    const parts = path.split("/");
    if (parts.length > 1 && !approvedFolders.has(parts[0]!.toLowerCase())) throw failure();
    const full = join(root, ...parts);
    let ancestor = root;
    for (const part of parts.slice(0, -1)) {
      ancestor = join(ancestor, part);
      if (missing(ancestor)) {
        if (!create) throw failure();
        continue;
      }
      if (realpathSync(ancestor) !== ancestor || !lstatSync(ancestor).isDirectory())
        throw failure();
    }
    if (create) {
      if (!missing(full)) throw failure();
    } else if (checked(path) !== full) throw failure();
    return full;
  }
  function readSource(path: string) {
    if (pending.has(path)) return pending.get(path)!;
    const current = readChecked(checked(path));
    snapshots.set(path, current);
    return current;
  }
  function stageSource(path: string, content: string, existingOnly = false) {
    checkedContent(content);
    if (native && !documentFile.test(path)) safeSourceForNative(content);
    if (native && svgSource.test(path)) validateStaticSvg(content);
    if (native) {
      let sourceBytes = Buffer.byteLength(content);
      for (const [other, text] of pending)
        if (other !== path) sourceBytes += Buffer.byteLength(text);
      if (sourceBytes > 64_000_000)
        throw new ProjectToolError("当前暂存源码超过 64 MB，请拆分大型工程文件。");
    }
    if (!snapshots.has(path)) {
      if (existingOnly) throw failure();
      // A new file may be created only in a real existing folder, never via an arbitrary path.
      target(path, true);
      snapshots.set(path, null);
    } else {
      const before = snapshots.get(path);
      const full = target(path, before === null);
      if (before !== null && readChecked(full) !== before) throw failure();
    }
    pending.set(path, content);
    // Planning documents are not executable composition inputs. Preserve the
    // previous render closure and already captured frames when only docs change.
    if (!documentFile.test(path)) revision++;
    if (stageDir && !documentFile.test(path)) {
      const file = join(stageDir, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    return { staged: path, saved: false, revision };
  }
  async function ensureStage() {
    if (stageDir) return stageDir;
    assertRoot();
    stage = mkdtempSync(join(tmpdir(), "mohen-native-draft-"));
    stageDir = join(stage, "project");
    mkdirSync(stageDir, { mode: 0o700 });
    let bytes = 0;
    const sourceFiles = new Map([...scan()].filter(([path]) => !documentFile.test(path)));
    if (sourceFiles.size >= 500)
      throw new ProjectToolError("当前隔离草稿最多支持 499 个工程文件，请缩小工程范围。");
    for (const [path, file] of sourceFiles) {
      verify();
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.nlink !== 1 || realpathSync(file) !== file) throw failure();
      bytes += stat.size;
      if (bytes > 4_000_000_000)
        throw new ProjectToolError("工程素材过大，当前单轮隔离预览上限为 4 GB；请缩小工程范围。");
      const dest = join(stageDir, path);
      mkdirSync(dirname(dest), { recursive: true });
      if (source.test(path)) {
        // Never stage secrets or absolute outside-file references for native execution.
        const contents = safeSourceForNative(readChecked(file));
        writeFileSync(dest, contents);
      } else await copyFile(file, dest, constants.COPYFILE_FICLONE);
      verify();
      const after = lstatSync(file);
      if (
        after.ino !== stat.ino ||
        after.size !== stat.size ||
        after.mtimeMs !== stat.mtimeMs ||
        realpathSync(file) !== file
      )
        throw failure();
      copied.set(path, { size: stat.size, mtime: stat.mtimeMs, ino: stat.ino });
    }
    // The Studio scaffold ships its own known local GSAP. Stage it without
    // exposing vendor scripts to the cloud model or allowing edits to them.
    const gsap = join(root, "vendor", "gsap.min.js");
    if (!missing(gsap)) {
      const stat = lstatSync(gsap);
      if (!stat.isFile() || stat.nlink !== 1 || realpathSync(gsap) !== gsap || stat.size > 256_000)
        throw failure();
      mkdirSync(join(stageDir, "vendor"), { recursive: true });
      copyFileSync(gsap, join(stageDir, "vendor", "gsap.min.js"));
      copied.set("vendor/gsap.min.js", { size: stat.size, mtime: stat.mtimeMs, ino: stat.ino });
    }
    for (const [path, content] of pending) {
      if (documentFile.test(path)) continue;
      const file = join(stageDir, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    return stageDir;
  }
  function assertCopiedUnchanged() {
    if (!copied.size) return;
    const current = scan();
    if ([...current.keys()].some((path) => !documentFile.test(path) && !copied.has(path)))
      throw failure();
    for (const [path, old] of copied) {
      const file = path === "vendor/gsap.min.js" ? join(root, path) : current.get(path);
      if (!file) throw failure();
      const stat = lstatSync(file);
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        realpathSync(file) !== file ||
        old.ino !== stat.ino ||
        old.size !== stat.size ||
        old.mtime !== stat.mtimeMs
      )
        throw failure();
    }
  }
  function publicReport(report: unknown, evidenceNames: ReadonlyMap<string, string> = new Map()) {
    if (!report || typeof report !== "object") return null;
    // Return only known findings and scalar measures. No raw CLI stdout,
    // absolute paths, credentials, or unrelated command data reach the model.
    const r = report as Record<string, unknown>;
    const safeText = (value: unknown) =>
      typeof value === "string"
        ? value
            .replaceAll(root, "<project>")
            .replaceAll(stage ?? "<nothing>", "<draft>")
            .replace(/(?:[A-Za-z]:[\\/]|\/home\/|\/Users\/|\/tmp\/)[^\s"'<>]+/g, "<local-path>")
            .slice(0, 360)
        : undefined;
    const filter = (value: unknown) => {
      if (!value || typeof value !== "object") return undefined;
      const section = value as Record<string, unknown>;
      const findings = Array.isArray(section.findings)
        ? section.findings.filter((raw) => raw && typeof raw === "object")
        : [];
      return {
        errors:
          section.errorCount ??
          section.errors ??
          (Array.isArray(section.findings)
            ? findings.filter((f) => f.severity === "error").length
            : undefined),
        warnings:
          section.warningCount ??
          section.warnings ??
          (Array.isArray(section.findings)
            ? findings.filter((f) => f.severity === "warning").length
            : undefined),
        ok: section.ok,
        duration: section.duration,
        samples: section.samples,
        checked: section.checked,
        passed: section.passed,
        start:
          typeof section.start === "number" && Number.isFinite(section.start)
            ? section.start
            : undefined,
        end:
          typeof section.end === "number" && Number.isFinite(section.end) ? section.end : undefined,
        frames:
          typeof section.frames === "number" && Number.isSafeInteger(section.frames)
            ? section.frames
            : undefined,
        findings: findings.slice(0, 24).map((raw) => {
          const f = raw as Record<string, unknown>;
          return {
            code: safeText(f.code),
            rule: safeText(f.rule),
            elementId: safeText(f.elementId),
            evidencePath:
              typeof f.evidencePath === "string"
                ? evidenceNames.get(f.evidencePath.replaceAll("\\", "/"))
                : undefined,
            severity: safeText(f.severity),
            message: safeText(f.message),
            fixHint: safeText(f.fixHint),
            selector: safeText(f.selector),
            file: safeText(f.file ?? f.sourceFile),
            time: typeof f.time === "number" ? f.time : undefined,
            bbox: f.bbox,
          };
        }),
      };
    };
    const results = Array.isArray(r.results)
      ? r.results
      : Array.isArray(r.files)
        ? r.files.filter((v) => v && typeof v === "object")
        : undefined;
    return {
      ok: r.ok,
      browserSkipped: r.browserSkipped,
      errors: r.errors,
      warnings: r.warnings,
      lint: filter(r.lint ?? (Array.isArray(r.findings) ? r : undefined)),
      runtime: filter(r.runtime),
      layout: filter(r.layout),
      motion: filter(r.motion),
      contrast: filter(r.contrast),
      visualQa: filter(r.visualQa),
      craft: filter(r.craft),
      audio: filter(r.audio),
      results: results?.slice(0, 20).map((item) => {
        const f = item as Record<string, unknown>;
        return { file: safeText(f.file), result: filter(f.result ?? f) };
      }),
      message: safeText(r.message),
      error:
        typeof r.error === "string"
          ? safeText(r.error)
          : r.error && typeof r.error === "object"
            ? {
                code: safeText((r.error as Record<string, unknown>).code),
                message: safeText((r.error as Record<string, unknown>).message),
              }
            : undefined,
    };
  }
  function addArtifact(file: string, ext: ".png" | ".mp4") {
    const stat = lstatSync(file);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      realpathSync(file) !== file ||
      !file.startsWith(stage! + sep) ||
      !stat.size
    )
      throw failure();
    const fd = openSync(file, "r");
    try {
      const head = Buffer.alloc(12);
      const got = readSync(fd, head, 0, head.length, 0);
      if (
        got < 8 ||
        (ext === ".png"
          ? !head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          : head.toString("ascii", 4, 8) !== "ftyp")
      )
        throw new ProjectToolError("原生工具未生成有效的媒体文件。");
    } finally {
      closeSync(fd);
    }
    const name = `${native!.projectId.replace(/[^\p{L}\p{N}_ -]/gu, "_")}_agent_${randomUUID()}${ext}`;
    artifacts.push({ path: file, name, revision });
    return name;
  }
  async function runNative(command: string, rawTimes: string) {
    if (!native || !["lint", "check", "check_range", "snapshot", "render"].includes(command))
      throw new ProjectToolError(
        "仅支持本机 HyperFrames lint/check/snapshot/render。禁止任意命令。",
      );
    const times =
      rawTimes === ""
        ? []
        : rawTimes.split(",").map((x) => (/^\d+(?:\.\d{1,3})?$/.test(x.trim()) ? Number(x) : NaN));
    if (
      times.length > 6 ||
      times.some(
        (x) => !Number.isFinite(x) || x < 0 || !Number.isSafeInteger(Math.round(x * 1000)),
      ) ||
      new Set(times).size !== times.length ||
      (command === "lint" && times.length) ||
      (command === "render" &&
        times.length !== 0 &&
        (times.length !== 2 || times[0]! >= times[1]!)) ||
      (command === "check_range" && (times.length !== 2 || times[0]! >= times[1]!))
    )
      throw new ProjectToolError(
        "时间参数无效：check/snapshot 至多六个非负秒数；lint 空串；render 空串全片或两个升序起止秒数；check_range 必须两个升序起止秒数。",
      );
    const draft = await ensureStage();
    const output = join(stage!, `native-${randomUUID()}${command === "render" ? ".mp4" : ""}`);
    if (command === "snapshot") mkdirSync(output);
    const res = await native.runner({
      command: command as NativeCommand,
      dir: draft,
      output,
      times,
      signal: native.signal,
    });
    verify();
    const frames: { file: string; time?: number }[] = [];
    const evidenceNames = new Map<string, string>();
    function addFrame(path: unknown, time: unknown, base: string) {
      if (typeof path !== "string") return;
      const file = resolve(base, path);
      if (!file.startsWith(base + sep) || !file.endsWith(".png")) return;
      const evidenceKey = path.replaceAll("\\", "/");
      if (evidenceNames.has(evidenceKey)) return;
      const name = addArtifact(file, ".png");
      evidenceNames.set(evidenceKey, name);
      frames.push({
        file: name,
        ...(typeof time === "number" && Number.isFinite(time) ? { time } : {}),
      });
    }
    if (command === "snapshot" && res.code === 0) {
      const report = res.report as { frames?: { path?: unknown; time?: unknown }[] } | undefined;
      for (const frame of report?.frames?.slice(0, 10) ?? [])
        addFrame(frame.path, frame.time, output);
    }
    if (command === "check" || command === "check_range") {
      const report = res.report as
        | { snapshots?: { files?: unknown[]; times?: unknown[] } }
        | undefined;
      const files = report?.snapshots?.files?.slice(0, 10) ?? [];
      files.forEach((file, index) => addFrame(file, report?.snapshots?.times?.[index], draft));
      // Visual QA findings can point to a distinct unannotated snapshot.
      // Only publish validated local PNG evidence from this exact draft.
      const visual = (
        res.report as
          | { visualQa?: { findings?: { evidencePath?: unknown; time?: unknown }[] } }
          | undefined
      )?.visualQa;
      for (const finding of visual?.findings?.slice(0, 24) ?? []) {
        if (frames.length >= 10 || !finding || typeof finding.evidencePath !== "string") continue;
        const path = finding.evidencePath;
        if (
          path.includes("\\") ||
          path.includes(":") ||
          path.startsWith("/") ||
          path.split("/").some((p) => p === ".." || p === "." || !p)
        )
          continue;
        if (
          !path.startsWith(".hyperframes/artifacts/") ||
          !path.endsWith(".png") ||
          !existsSync(resolve(draft, path))
        )
          continue;
        addFrame(path, finding.time, draft);
      }
    }
    if (command === "snapshot" && res.code === 0 && !frames.length)
      throw new ProjectToolError("HyperFrames 未生成有效截图，不能视为完成画面检查。");
    if (
      (command === "check" || command === "check_range") &&
      res.code === 0 &&
      (res.report as { browserSkipped?: unknown } | undefined)?.browserSkipped === true
    )
      throw new ProjectToolError("HyperFrames 跳过了浏览器检查，不能视为真实画面验收。");
    const images = frames.map((frame) => frame.file);
    const video = command === "render" && res.code === 0 ? addArtifact(output, ".mp4") : undefined;
    return {
      command,
      ...(command === "render" && times.length === 2
        ? { renderRange: { start: times[0], end: times[1] } }
        : {}),
      ...(command === "check_range"
        ? { checkRange: { start: times[0], end: times[1] }, fullProjectRuntimeCheck: false }
        : {}),
      exitCode: res.code,
      actualNativeExecution: true,
      revision,
      report: publicReport(res.report, evidenceNames),
      images,
      frames,
      video,
      pendingPublication: true,
      visualNote:
        "截图为真实本机画面，但当前模型只收到结构化检测信息和文件名，并未直接看图。仅可根据报告判断。",
    };
  }
  function publish(publishPending: Map<string, string>, publishArtifacts: typeof artifacts) {
    verify();
    assertCopiedUnchanged();
    const plans = Array.from(publishPending, ([path, text]) => {
      const old = snapshots.get(path);
      const file = target(path, old === null);
      if (old === undefined || (old !== null && readChecked(file) !== old)) throw failure();
      return { file, old, text };
    });
    const published: string[] = [];
    const changed: typeof plans = [];
    const createdDirs: string[] = [];
    try {
      for (const plan of plans) {
        verify();
        if (plan.old === null) {
          let parent = root;
          for (const part of relative(root, dirname(plan.file)).split(sep).filter(Boolean)) {
            parent = join(parent, part);
            if (missing(parent)) {
              mkdirSync(parent);
              createdDirs.push(parent);
            }
            if (!lstatSync(parent).isDirectory() || realpathSync(parent) !== parent)
              throw failure();
          }
          createFileAtomically(plan.file, plan.text);
        } else {
          if (readChecked(plan.file) !== plan.old) throw failure();
          replaceFileAtomically(plan.file, plan.text);
        }
        changed.push(plan);
      }
      if (native && publishArtifacts.length) {
        const outputDir = resolve(native.outputDir);
        const outputParent = dirname(outputDir);
        if (realpathSync(outputParent) !== outputParent || !lstatSync(outputParent).isDirectory())
          throw failure();
        if (missing(outputDir)) mkdirSync(outputDir);
        if (realpathSync(outputDir) !== outputDir || !lstatSync(outputDir).isDirectory())
          throw failure();
        for (const a of publishArtifacts) {
          verify();
          const dest = join(outputDir, basename(a.name));
          copyFileSync(a.path, dest, constants.COPYFILE_EXCL);
          published.push(dest);
        }
      }
    } catch (error) {
      for (const dest of published) {
        try {
          unlinkSync(dest);
        } catch {
          /* own unique artifacts only */
        }
      }
      for (const plan of changed.reverse()) {
        try {
          if (realpathSync(plan.file) === plan.file && readChecked(plan.file) === plan.text) {
            if (plan.old === null) unlinkSync(plan.file);
            else replaceFileAtomically(plan.file, plan.old);
          }
        } catch {
          /* don't overwrite divergent user changes; history remains available */
        }
      }
      for (const folder of createdDirs.reverse()) {
        try {
          rmdirSync(folder);
        } catch {
          /* retain user files */
        }
      }
      throw error;
    }
    native?.onCommittedDocuments?.(
      [...publishPending.keys()].filter((path) => documentFile.test(path)),
    );
    pending.clear();
    verifiedCheckpoint = undefined;
    return published.map((path) => basename(path));
  }
  return {
    toolSpecs: native ? [...projectTools, ...nativeProjectTools] : projectTools,
    // The provider cannot supply a path: only our generated, current-revision
    // PNG artifacts in the isolated staging directory can be attached.
    readCapturedFrame(name: string, maxBytes: number) {
      verify();
      const artifact = artifacts.find((a) => a.name === name && a.revision === revision);
      if (!artifact || !name.endsWith(".png") || !stage || !artifact.path.startsWith(stage + sep))
        return undefined;
      const stat = lstatSync(artifact.path);
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.size > maxBytes ||
        realpathSync(artifact.path) !== artifact.path
      )
        return undefined;
      const fd = openSync(artifact.path, "r");
      try {
        const current = fstatSync(fd);
        if (
          current.ino !== stat.ino ||
          current.dev !== stat.dev ||
          current.nlink !== 1 ||
          current.size !== stat.size
        )
          return undefined;
        const data = readFileSync(fd);
        if (
          data.length !== stat.size ||
          !data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        )
          return undefined;
        return data;
      } finally {
        closeSync(fd);
      }
    },
    call(name: string, args: Record<string, unknown>) {
      verify();
      const spec = (native ? [...projectTools, ...nativeProjectTools] : projectTools).find(
        (t) => t.name === name,
      );
      if (
        !spec ||
        Object.keys(args).length !== spec.parameters.required.length ||
        spec.parameters.required.some((k) => typeof args[k] !== "string")
      )
        throw new ProjectToolError("商汤请求了不支持的工具或参数，本轮已停止。");
      if (name === "list_project")
        return [...new Set([...scan().keys(), ...pending.keys()])].sort();
      if (name === "read_hyperframes") return readHyperFramesSkill(skillPath);
      if (name === "read_skill_reference") {
        const path = args.path as string;
        if (!/^references\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.md$/.test(path)) throw failure();
        return readChecked(join(dirname(resolve(skillPath)), path)).slice(0, 24000);
      }
      if (name === "run_hyperframes")
        return runNative(args.command as string, args.times as string);
      const path = args.path as string;
      if (name === "read_project") {
        const content = readSource(path);
        if (native && svgSource.test(path) && content.length > 24_000)
          throw new ProjectToolError(
            "SVG 内容较长，请使用 read_project_range 分段读取，每次最多 24000 字符，避免输出超限。",
          );
        return content;
      }
      if (name === "read_project_range") {
        const rawOffset = args.offset as string,
          rawLength = args.length as string;
        if (!/^\d{1,6}$/.test(rawOffset) || !/^\d{1,5}$/.test(rawLength)) throw failure();
        const offset = Number(rawOffset),
          length = Number(rawLength);
        const content = readSource(path);
        if (length < 1 || length > 24_000 || offset >= content.length) throw failure();
        const end = Math.min(offset + length, content.length);
        return {
          content: content.slice(offset, end),
          offset,
          total: content.length,
          nextOffset: end < content.length ? end : null,
        };
      }
      if (name === "write_source") return stageSource(path, args.content as string);
      const before = args.before as string,
        after = args.after as string;
      if (name === "edit_source") {
        if (!snapshots.has(path) || !before || before === after) throw failure();
        const text = pending.get(path) ?? readChecked(checked(path));
        const at = text.indexOf(before);
        if (at < 0 || at !== text.lastIndexOf(before))
          throw new ProjectToolError("源码片段不存在或不唯一，请先读取当前文件。");
        return stageSource(path, text.slice(0, at) + after + text.slice(at + before.length), true);
      }
      if (
        !path.endsWith(".html") ||
        !snapshots.has(path) ||
        (!native && pending.size && !pending.has(path))
      )
        throw failure();
      const text = pending.get(path) ?? readChecked(checked(path));
      stageSource(path, replaceVisibleText(text, before, after), true);
      return "已暂存，本轮正常结束后保存。";
    },
    // Host-only: the model cannot request these as tools. The WorkBuddy
    // execution controller calls this only after lint AND browser check pass
    // at the same exact revision. Keep one immutable checkpoint; subsequent
    // unvalidated edits cannot change its source bytes or artifact manifest.
    rememberVerifiedRevision() {
      verify();
      if (!native || !pending.size) return false;
      verifiedCheckpoint = {
        pending: new Map(pending),
        artifacts: artifacts.filter((a) => a.revision === revision),
      };
      return true;
    },
    commitVerifiedRevision() {
      verify();
      if (!verifiedCheckpoint) throw new ProjectToolError("没有可保存的已验证阶段性版本。");
      return publish(verifiedCheckpoint.pending, verifiedCheckpoint.artifacts);
    },
    commit() {
      return publish(
        pending,
        artifacts.filter((a) => a.revision === revision),
      );
    },
    close() {
      if (stage) rmSync(stage, { recursive: true, force: true });
    },
  };
}

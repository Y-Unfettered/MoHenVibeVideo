import type { DomEditSelection } from "../components/editor/domEditing";
import { buildElementAgentPrompt } from "../components/editor/domEditingAgentPrompt";
import type { CompositionDimensions } from "../components/renders/RenderQueue";

export type MohenAnchorRole = "point" | "A" | "B";
export interface MohenAnchor {
  id: string;
  role: MohenAnchorRole;
  objectKey: string;
  tagName?: string;
  label: string;
  sourceFile: string;
  compositionPath: string;
  domId: string | null;
  hfId: string | null;
  selector: string | null;
  selectorIndex: number | null;
  seconds: number;
  coordinateSpace: {
    width: number;
    height: number;
    origin: "composition-top-left";
    unit: "px";
  } | null;
  bounds: { x: number; y: number; width: number; height: number };
  center: { x: number; y: number };
  nativeLayout?: { width: number; height: number };
  styles: Record<string, string>;
}
export interface MohenReference {
  id: string;
  kind: "position" | "motion";
  anchors: MohenAnchor[];
  duration?: number;
  delta?: { x: number; y: number };
}
export interface MohenMessage {
  id: string;
  text: string;
  role?: "assistant";
  agentRunId?: string;
  provider?: "codex" | "sensenova" | "workbuddy";
  references: MohenReference[];
  assets?: string[];
  scope?: { composition: string; time: number };
  createdAt?: string;
}
export interface MohenChat {
  id: string;
  name: string;
  draft?: string;
  pending: MohenReference[];
  pendingAssets?: string[];
  messages: MohenMessage[];
}
export interface MohenWorkspace {
  active: string;
  chats: MohenChat[];
}

export const MOHEN_EVENT = "mohen:references-changed";
const round = (n: number) => Math.round(n * 1000) / 1000;
const newId = () => globalThis.crypto?.randomUUID?.() ?? String(Date.now()) + Math.random();
const keyFor = (project: string) => "mohen.native.workspace.v1." + encodeURIComponent(project);

function defaultWorkspace(): MohenWorkspace {
  return {
    active: "main",
    chats: [{ id: "main", name: "本期 · 制作与精修", pending: [], messages: [] }],
  };
}

export type MohenWorkspaceMeta = { dirty: boolean; baseVersion?: string | null };
const metaKey = (project: string) => keyFor(project) + ".sync";

export function serializeMohenWorkspace(workspace: MohenWorkspace): string {
  return JSON.stringify(workspace, null, 2) + "\n";
}

function validReference(value: unknown): value is MohenReference {
  if (!value || typeof value !== "object") return false;
  const ref = value as Partial<MohenReference>;
  return (
    typeof ref.id === "string" &&
    (ref.kind === "position" || ref.kind === "motion") &&
    Array.isArray(ref.anchors) &&
    ref.anchors.length > 0 &&
    ref.anchors.every(
      (anchor) =>
        anchor &&
        typeof anchor.id === "string" &&
        typeof anchor.label === "string" &&
        typeof anchor.sourceFile === "string" &&
        Number.isFinite(anchor.seconds) &&
        Number.isFinite(anchor.center?.x) &&
        Number.isFinite(anchor.center?.y),
    )
  );
}
function validAssets(value: unknown): boolean {
  return (
    value === undefined || (Array.isArray(value) && value.every((path) => typeof path === "string"))
  );
}

export function parseMohenWorkspace(raw: string): MohenWorkspace | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (
      value &&
      typeof value === "object" &&
      "active" in value &&
      typeof value.active === "string" &&
      "chats" in value &&
      Array.isArray(value.chats) &&
      value.chats.every(
        (chat) =>
          chat &&
          typeof chat.id === "string" &&
          typeof chat.name === "string" &&
          (chat.draft === undefined || typeof chat.draft === "string") &&
          validAssets(chat.pendingAssets) &&
          Array.isArray(chat.pending) &&
          chat.pending.every(validReference) &&
          Array.isArray(chat.messages) &&
          chat.messages.every(
            (message: MohenMessage) =>
              message &&
              typeof message.id === "string" &&
              typeof message.text === "string" &&
              validAssets(message.assets) &&
              Array.isArray(message.references) &&
              message.references.every(validReference),
          ),
      ) &&
      value.chats.some((chat) => chat.id === value.active)
    ) {
      return { active: value.active, chats: value.chats };
    }
  } catch {
    // Invalid JSON isn't a workspace. Never replace an invalid project file automatically.
  }
  return null;
}

export function readStoredMohenWorkspace(project: string): MohenWorkspace | null {
  try {
    return parseMohenWorkspace(localStorage.getItem(keyFor(project)) ?? "");
  } catch {
    return null;
  }
}

export function readMohenWorkspace(project: string): MohenWorkspace {
  return readStoredMohenWorkspace(project) ?? defaultWorkspace();
}

export function readMohenWorkspaceMeta(project: string): MohenWorkspaceMeta {
  try {
    const meta = JSON.parse(
      localStorage.getItem(metaKey(project)) ?? "null",
    ) as MohenWorkspaceMeta | null;
    return meta && typeof meta.dirty === "boolean" ? meta : { dirty: false };
  } catch {
    return { dirty: false };
  }
}

function writeMeta(project: string, meta: MohenWorkspaceMeta): void {
  localStorage.setItem(metaKey(project), JSON.stringify(meta));
}

export function writeMohenWorkspace(
  project: string,
  workspace: MohenWorkspace,
  origin: "local" | "disk" = "local",
): boolean {
  try {
    localStorage.setItem(keyFor(project), JSON.stringify(workspace));
    if (origin === "local") writeMeta(project, { ...readMohenWorkspaceMeta(project), dirty: true });
    window.dispatchEvent(new CustomEvent(MOHEN_EVENT, { detail: { project, origin } }));
    return true;
  } catch {
    return false;
  }
}

export function markMohenWorkspaceSynced(
  project: string,
  snapshot: string,
  version: string | null,
): void {
  try {
    writeMeta(project, {
      dirty: serializeMohenWorkspace(readMohenWorkspace(project)) !== snapshot,
      baseVersion: version,
    });
  } catch {
    // Browser cache is best-effort; the project file is the durable copy.
  }
}

export function setMohenChatDraft(project: string, chatId: string, draft: string): boolean {
  const workspace = readMohenWorkspace(project);
  const chat = workspace.chats.find((item) => item.id === chatId);
  if (!chat) return false;
  if ((chat.draft ?? "") === draft) return true;
  chat.draft = draft;
  return writeMohenWorkspace(project, workspace);
}

export function activeMohenChat(workspace: MohenWorkspace): MohenChat {
  return workspace.chats.find((chat) => chat.id === workspace.active) ?? workspace.chats[0];
}

export function newMohenChat(project: string, name: string): void {
  const workspace = readMohenWorkspace(project);
  const id = newId();
  workspace.chats.push({ id, name: name.trim() || "新对话", pending: [], messages: [] });
  workspace.active = id;
  writeMohenWorkspace(project, workspace);
}

export function captureMohenPosition(
  selection: DomEditSelection,
  seconds: number,
  dimensions: CompositionDimensions | null,
  role: MohenAnchorRole,
): MohenAnchor {
  // Native selection measurements already live in the composition's coordinate space.
  const bounds = selection.boundingBox;
  const x = round(bounds.x),
    y = round(bounds.y),
    width = round(bounds.width),
    height = round(bounds.height);
  return {
    id: newId(),
    role,
    tagName: selection.tagName,
    objectKey: [
      selection.sourceFile,
      selection.hfId ?? selection.id ?? selection.selector ?? "",
      selection.selectorIndex ?? 0,
    ].join("|"),
    label: selection.label,
    sourceFile: selection.sourceFile,
    compositionPath: selection.compositionPath,
    domId: selection.id ?? null,
    hfId: selection.hfId ?? null,
    selector: selection.selector ?? null,
    selectorIndex: selection.selectorIndex ?? null,
    seconds: round(seconds),
    coordinateSpace: dimensions
      ? { ...dimensions, origin: "composition-top-left", unit: "px" }
      : null,
    bounds: { x, y, width, height },
    center: { x: round(x + width / 2), y: round(y + height / 2) },
    nativeLayout: selection.layout,
    styles: Object.fromEntries(
      ["left", "top", "width", "height", "opacity", "transform"].map((key) => [
        key,
        selection.computedStyles[key] ?? "",
      ]),
    ),
  };
}

export function addMohenReference(
  project: string,
  anchor: MohenAnchor,
): { ok: boolean; message: string } {
  const workspace = readMohenWorkspace(project),
    chat = activeMohenChat(workspace);
  const aIndex = chat.pending.findLastIndex(
    (ref) =>
      ref.kind === "position" &&
      ref.anchors[0]?.role === "A" &&
      ref.anchors[0]?.objectKey === anchor.objectKey,
  );
  if (anchor.role === "B") {
    const a = aIndex >= 0 ? chat.pending[aIndex]?.anchors[0] : null;
    if (!a) return { ok: false, message: "先引用同一元素的起点 A。" };
    if (anchor.seconds <= a.seconds) return { ok: false, message: "终点 B 必须晚于起点 A。" };
    chat.pending.splice(aIndex, 1, {
      id: newId(),
      kind: "motion",
      anchors: [a, anchor],
      duration: round(anchor.seconds - a.seconds),
      delta: { x: round(anchor.center.x - a.center.x), y: round(anchor.center.y - a.center.y) },
    });
  } else {
    const ref: MohenReference = { id: newId(), kind: "position", anchors: [anchor] };
    if (anchor.role === "A" && aIndex >= 0) chat.pending.splice(aIndex, 1, ref);
    else chat.pending.push(ref);
  }
  return writeMohenWorkspace(project, workspace)
    ? { ok: true, message: anchor.role === "B" ? "已生成 A → B 运动引用" : "已引用当前时间与位置" }
    : { ok: false, message: "浏览器本地存储不可用，未能保存引用。" };
}

export function recordMohenMessage(
  project: string,
  text: string,
  scope?: MohenMessage["scope"],
): boolean {
  const workspace = readMohenWorkspace(project),
    chat = activeMohenChat(workspace);
  if (!text.trim() && !chat.pending.length && !chat.pendingAssets?.length) return false;
  chat.messages.push({
    id: newId(),
    text: text.trim() || "请参考位置引用。",
    references: chat.pending.slice(),
    assets: chat.pendingAssets?.slice(),
    scope,
    createdAt: new Date().toISOString(),
  });
  chat.draft = "";
  chat.pending = [];
  chat.pendingAssets = [];
  return writeMohenWorkspace(project, workspace);
}

// Studio's element-edit prompt has single-target guardrails. Never apply those
// to A/B pairs, multi-target messages or an implicit selection at send time.
function nativeElementRequest(references: MohenReference[], instruction: string) {
  const ref = references[0];
  if (references.length !== 1 || ref?.kind !== "position" || ref.anchors.length !== 1) return;
  const point = ref.anchors[0];
  if (
    !point ||
    point.role !== "point" ||
    typeof point.tagName !== "string" ||
    !point.tagName ||
    typeof point.compositionPath !== "string" ||
    ![point.bounds?.x, point.bounds?.y, point.bounds?.width, point.bounds?.height].every(
      Number.isFinite,
    ) ||
    !(
      (typeof point.domId === "string" && point.domId) ||
      (typeof point.selector === "string" && point.selector)
    )
  )
    return;
  const styles: Record<string, string> = {};
  for (const key of ["left", "top", "width", "height", "opacity", "transform"]) {
    const value = point.styles?.[key];
    if (typeof value === "string") styles[key] = value;
  }
  return buildElementAgentPrompt({
    currentTime: point.seconds,
    userInstruction: instruction,
    selection: {
      id: typeof point.domId === "string" ? point.domId : null,
      tagName: point.tagName,
      selector: typeof point.selector === "string" ? point.selector : undefined,
      selectorIndex:
        typeof point.selectorIndex === "number" && Number.isSafeInteger(point.selectorIndex)
          ? point.selectorIndex
          : undefined,
      sourceFile: point.sourceFile,
      compositionPath: point.compositionPath,
      boundingBox: point.bounds,
      computedStyles: styles,
      textContent: null,
      textFields: [],
      inlineStyles: {},
    },
  });
}

/** The current conversation only. Prefer unsent content; otherwise reuse the last
 * recorded request instead of exporting an empty instruction. Bound older history. */
export function buildMohenRequest(
  project: string,
  composition: string,
  time: number,
  chat: MohenChat,
  historyLimit = 5,
) {
  const hasDraft = Boolean(chat.draft?.trim() || chat.pending.length || chat.pendingAssets?.length);
  const latest = hasDraft
    ? undefined
    : chat.messages
        .slice()
        .reverse()
        .find((message) => message.role !== "assistant");
  if (!hasDraft && !latest) return null;
  const history = latest ? chat.messages.slice(0, chat.messages.indexOf(latest)) : chat.messages;
  const instruction = latest?.text ?? (chat.draft?.trim() || "请参考位置引用。");
  const references = latest?.references ?? chat.pending;
  const payload = {
    schema: "mohen.native.ai-context.v2",
    project,
    conversation: { id: chat.id, name: chat.name },
    composition: latest?.scope?.composition ?? composition,
    time: latest?.scope?.time ?? time,
    instruction,
    references,
    assets: latest?.assets ?? chat.pendingAssets ?? [],
    messages: historyLimit > 0 ? history.slice(-historyLimit) : [],
    omittedMessages: Math.max(0, history.length - historyLimit),
  };
  const elementRequest = nativeElementRequest(references, instruction);
  if (elementRequest) {
    const enriched = { ...payload, elementRequest };
    // Keep existing large conversations within the server's context budget.
    if (JSON.stringify(enriched).length <= 120_000) return enriched;
  }
  return payload;
}

/** Link the accepted run to the precise conversation; do not clear newer drafts. */
export function recordMohenAgentRequest(
  project: string,
  chatId: string,
  runId: string,
  payload: NonNullable<ReturnType<typeof buildMohenRequest>>,
  provider?: "codex" | "sensenova" | "workbuddy",
) {
  const workspace = readMohenWorkspace(project);
  const chat = workspace.chats.find((c) => c.id === chatId);
  if (!chat || chat.messages.some((m) => m.agentRunId === runId)) return;
  chat.messages.push({
    id: runId,
    agentRunId: runId,
    ...(provider ? { provider } : {}),
    text: payload.instruction,
    references: payload.references,
    assets: payload.assets,
    scope: { composition: payload.composition, time: payload.time },
    createdAt: new Date().toISOString(),
  });
  const same =
    (chat.draft?.trim() || "请参考位置引用。") === payload.instruction &&
    JSON.stringify(chat.pending) === JSON.stringify(payload.references) &&
    JSON.stringify(chat.pendingAssets ?? []) === JSON.stringify(payload.assets);
  if (same) {
    chat.draft = "";
    chat.pending = [];
    chat.pendingAssets = [];
  }
  writeMohenWorkspace(project, workspace);
}

/** Durable project transcript for completed runs; active progress lives in the server ledger. */
export function recordMohenAgentReplies(
  project: string,
  chatId: string,
  runs: Array<{
    id: string;
    provider?: "codex" | "sensenova" | "workbuddy";
    instruction: string;
    state: string;
    output: string;
    error?: string;
    createdAt: string;
    finishedAt?: string;
  }>,
) {
  const workspace = readMohenWorkspace(project),
    chat = workspace.chats.find((c) => c.id === chatId);
  if (!chat) return;
  let changed = false;
  for (const run of runs) {
    if (run.state === "running" || run.state === "stopping") continue;
    if (!chat.messages.some((m) => m.agentRunId === run.id && m.role !== "assistant")) {
      chat.messages.push({
        id: run.id,
        agentRunId: run.id,
        ...(run.provider ? { provider: run.provider } : {}),
        text: run.instruction,
        references: [],
        createdAt: run.createdAt,
      });
      changed = true;
    }
    if (!chat.messages.some((m) => m.agentRunId === run.id && m.role === "assistant")) {
      const text = [
        run.output,
        run.error,
        run.state === "completed"
          ? ""
          : run.state === "cancelled"
            ? "已停止执行。"
            : "执行未成功完成。",
      ]
        .filter(Boolean)
        .join("\n\n");
      chat.messages.push({
        id: run.id + "-reply",
        agentRunId: run.id,
        role: "assistant",
        ...(run.provider ? { provider: run.provider } : {}),
        text:
          text ||
          (run.provider === "sensenova"
            ? "SenseNova 已完成执行，无文字回复。"
            : run.provider === "workbuddy"
              ? "WorkBuddy 已完成执行，无文字回复。"
              : "Codex 已完成执行，无文字回复。"),
        references: [],
        createdAt: run.finishedAt ?? run.createdAt,
      });
      changed = true;
    }
  }
  if (changed) writeMohenWorkspace(project, workspace);
}

import { useEffect, useRef, useState } from "react";
import { useStudioShellContext } from "../contexts/StudioContext";
import { useDomEditSelectionContext } from "../contexts/DomEditContext";
import { useDockLayoutStore } from "../components/dock/dockLayoutStore";
import { useFileManagerContext } from "../contexts/FileManagerContext";
import { usePlayerStore } from "../player";
import {
  editCueText,
  mergeCue,
  splitCue,
  parseMohenCaptions,
  readCaptionRegion,
  writeCaptionRegion,
  importSrt,
  newCue,
  normalizeStyle,
  MOHEN_FONTS,
  type MohenCue,
  type MohenTextStyle,
} from "./mohenCaptions";
import "./mohen.css";

type Props = {
  reloadPreview: () => void;
  forceReloadSdkSession?: () => void;
  recordEdit: (entry: {
    label: string;
    files: Record<string, { before: string; after: string }>;
  }) => Promise<void>;
};
type Preset = { name: string; style: MohenTextStyle };
const PRESET_KEY = "mohen.text.presets.v1";
function loadPresets(): Preset[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PRESET_KEY) ?? "[]");
    return Array.isArray(raw)
      ? raw
          .filter((x) => x && typeof x.name === "string" && x.style)
          .map((x) => ({ name: x.name, style: normalizeStyle(x.style) }))
      : [];
  } catch {
    return [];
  }
}
function seek(c: MohenCue) {
  usePlayerStore.getState().requestSeek(c.start + Math.min(0.03, (c.end - c.start) / 2));
}
export function MohenCaptionPanel(props: Props) {
  const { projectId, activeCompPath } = useStudioShellContext();
  return (
    <CaptionEditor
      key={projectId + "/" + (activeCompPath ?? "index.html")}
      path={activeCompPath ?? "index.html"}
      {...props}
    />
  );
}
function CaptionEditor({
  path,
  reloadPreview,
  forceReloadSdkSession,
  recordEdit,
}: Props & { path: string }) {
  const { projectId, showToast, waitForPendingDomEditSaves } = useStudioShellContext();
  const {
    readProjectFile,
    writeProjectFile,
    projectIdRef,
    editingPathRef,
    updateEditingFileContent,
  } = useFileManagerContext();
  const time = usePlayerStore((s) => s.currentTime);
  const selectedDomId = useDomEditSelectionContext().domEditSelection?.id;
  const [cues, setCues] = useState<MohenCue[] | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null),
    [search, setSearch] = useState(""),
    [mode, setMode] = useState<"text" | "highlight" | "bilingual" | "style">("text");
  const [dirty, setDirty] = useState(false),
    [saving, setSaving] = useState(false),
    [presets, setPresets] = useState(loadPresets),
    [presetName, setPresetName] = useState("");
  const [applyAll, setApplyAll] = useState(false);
  const baseline = useRef(""),
    current = useRef<MohenCue[] | null>(null),
    revision = useRef(0),
    savingRef = useRef(false),
    alive = useRef(true);
  const focusAt = useRef<{ id: string; caret: number } | null>(null);
  const inputs = useRef(new Map<string, HTMLTextAreaElement>());
  const fileInput = useRef<HTMLInputElement>(null);
  const draftKey = "mohen.caption-draft.v1." + encodeURIComponent(projectId + "/" + path);
  function persistDraft(next: MohenCue[]) {
    try {
      localStorage.setItem(draftKey, JSON.stringify({ base: baseline.current, cues: next }));
    } catch {
      /* Browser storage may be unavailable. */
    }
  }
  function adopt(next: MohenCue[]) {
    current.current = next;
    setCues(next);
    revision.current++;
    setDirty(true);
    persistDraft(next);
    setError("");
  }
  function change(id: string, updater: (cue: MohenCue) => MohenCue) {
    if (current.current) adopt(current.current.map((c) => (c.id === id ? updater(c) : c)));
  }
  async function load(discard = false) {
    setLoading(true);
    setError("");
    try {
      const source = await readProjectFile(path);
      const region = readCaptionRegion(source),
        next = parseMohenCaptions(source);
      if (!alive.current) return;
      baseline.current = region?.html ?? "";
      let resolved = next,
        restored = false;
      try {
        if (discard) localStorage.removeItem(draftKey);
        else {
          const draft = JSON.parse(localStorage.getItem(draftKey) ?? "null");
          if (next && draft?.base === baseline.current && Array.isArray(draft.cues)) {
            resolved = draft.cues;
            restored = true;
          }
        }
      } catch {
        /* malformed local draft ignored */
      }
      current.current = resolved;
      setCues(resolved);
      setDirty(restored);
      const t = usePlayerStore.getState().currentTime;
      setSelected(
        resolved?.find((c) => t >= c.start && t < c.end)?.id ?? resolved?.[0]?.id ?? null,
      );
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : "读取字幕失败");
    } finally {
      if (alive.current) setLoading(false);
    }
  }
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    alive.current = true;
    void loadRef.current();
    return () => {
      alive.current = false;
    };
  }, []); // project/path identity is the component key
  useEffect(() => {
    const f = focusAt.current;
    if (!f) return;
    const input = inputs.current.get(f.id);
    if (input) {
      focusAt.current = null;
      input.focus();
      input.setSelectionRange(f.caret, f.caret);
    }
  }, [cues]);
  async function save() {
    if (!current.current || savingRef.current || !dirty) return;
    const snapshot = current.current,
      seq = revision.current;
    savingRef.current = true;
    setSaving(true);
    try {
      await waitForPendingDomEditSaves();
      if (projectIdRef.current !== projectId) throw new Error("工程已切换，未保存字幕。");
      const before = await readProjectFile(path);
      if (readCaptionRegion(before)?.html !== baseline.current)
        throw new Error("字幕源文件已被其他操作修改，请重新读取后再编辑。");
      const after = writeCaptionRegion(before, snapshot);
      await writeProjectFile(path, after, before);
      const persisted = await readProjectFile(path);
      baseline.current = readCaptionRegion(persisted)?.html ?? "";
      if (editingPathRef.current === path) updateEditingFileContent(path, persisted);
      await recordEdit({
        label: "编辑 MoHen 字幕",
        files: { [path]: { before, after: persisted } },
      });
      forceReloadSdkSession?.();
      reloadPreview();
      if (revision.current === seq) {
        try {
          localStorage.removeItem(draftKey);
        } catch {
          /* unavailable */
        }
      } else if (current.current) persistDraft(current.current);
      if (alive.current) {
        if (revision.current === seq) setDirty(false);
        showToast("字幕已写入真实工程", "info");
      }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : "保存失败，字幕草稿仍在。");
    } finally {
      savingRef.current = false;
      if (alive.current) setSaving(false);
    }
  }
  const saveRef = useRef(save);
  saveRef.current = save;
  // Keep drafts while the user types, update native preview after a settled edit.
  useEffect(() => {
    if (!dirty || saving || error) return;
    const timer = window.setTimeout(() => void saveRef.current(), 1000);
    return () => window.clearTimeout(timer);
  }, [cues, dirty, saving, error]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty || saving) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, saving]);
  const active = cues?.find((c) => time >= c.start && time < c.end),
    chosen = cues?.find((c) => c.id === selected) ?? active ?? cues?.[0];
  const style = chosen?.style;
  useEffect(() => {
    if (
      selectedDomId?.startsWith("mohen-sub-") &&
      current.current?.some((c) => c.id === selectedDomId)
    ) {
      setSelected(selectedDomId);
      useDockLayoutStore.getState().activatePanel("mohenCaptions");
    }
  }, [selectedDomId]);
  function addCue() {
    if (!current.current) return;
    const rows = current.current,
      duration = usePlayerStore.getState().duration;
    let start = usePlayerStore.getState().currentTime;
    const at = rows.find((c) => start >= c.start && start < c.end);
    if (at) start = at.end;
    const next = rows.find((c) => c.start >= start);
    const end = Math.min(duration || 12, start + 2.4, next?.start ?? Infinity);
    if (end - start < 0.1) {
      showToast("当前位置没有可用的字幕时间，请移动播放头。", "info");
      return;
    }
    const cue = newCue("输入字幕", start, end, chosen?.style ?? {});
    setMode("text");
    setSearch("");
    setSelected(cue.id);
    focusAt.current = { id: cue.id, caret: 0 };
    adopt([...rows, cue].sort((a, b) => a.start - b.start));
  }
  function updateStyle(patch: Partial<MohenTextStyle>) {
    if (!current.current || !chosen) return;
    adopt(
      current.current.map((c) =>
        applyAll || c.id === chosen.id
          ? { ...c, style: normalizeStyle({ ...c.style, ...patch }) }
          : c,
      ),
    );
  }
  function savePreset() {
    if (!style || !presetName.trim()) return;
    const next = [
      ...presets.filter((p) => p.name !== presetName.trim()),
      { name: presetName.trim(), style: { ...style } },
    ];
    try {
      localStorage.setItem(PRESET_KEY, JSON.stringify(next));
      setPresets(next);
      setPresetName("");
    } catch {
      showToast("预设保存失败", "error");
    }
  }
  function deletePreset(name: string) {
    const next = presets.filter((p) => p.name !== name);
    try {
      localStorage.setItem(PRESET_KEY, JSON.stringify(next));
      setPresets(next);
    } catch {
      showToast("预设删除失败", "error");
    }
  }
  function select(cue: MohenCue) {
    setSelected(cue.id);
    seek(cue);
  }
  return (
    <div className="mohen-caption-panel">
      <header className="mohen-caption-header">
        <div>
          <b>字幕精修</b>
          <small>真实时间线字幕 · {path}</small>
        </div>
        <button onClick={() => void save()} disabled={!dirty || saving}>
          {saving ? "保存中…" : dirty ? "保存" : "已同步"}
        </button>
      </header>
      <div className="mohen-caption-tools">
        <input
          aria-label="搜索字幕"
          placeholder="搜索字幕…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button
          title="划重点"
          aria-pressed={mode === "highlight"}
          onClick={() => setMode(mode === "highlight" ? "text" : "highlight")}
        >
          重点
        </button>
        <button
          title="双语字幕"
          aria-pressed={mode === "bilingual"}
          onClick={() => setMode(mode === "bilingual" ? "text" : "bilingual")}
        >
          双语
        </button>
        <button
          title="文本样式"
          aria-pressed={mode === "style"}
          onClick={() => setMode(mode === "style" ? "text" : "style")}
        >
          文本
        </button>
      </div>
      {error && (
        <div className="mohen-caption-alert">
          {error}
          <button
            disabled={saving}
            onClick={() => {
              if (!dirty || window.confirm("放弃未保存的字幕改动并重新读取？")) void load(true);
            }}
          >
            重新读取
          </button>
        </div>
      )}
      {loading ? (
        <p className="mohen-caption-empty">读取字幕轨…</p>
      ) : cues === null ? (
        <div className="mohen-caption-empty">
          <b>当前工程没有 MoHen 管理字幕轨</b>
          <p>
            为保护已有的 HyperFrames 字幕代码，这里不自动覆盖其他模板。新建 MoHen
            工程或使用上一期的字幕轨。
          </p>
          <button onClick={() => void load()}>刷新</button>
        </div>
      ) : (
        <>
          <div className="mohen-caption-meta">
            <span>{cues.length} 条字幕</span>
            <span>
              {dirty
                ? "未同步"
                : active
                  ? "正在播放第 " + (cues.indexOf(active) + 1) + " 条"
                  : "就绪"}
            </span>
          </div>
          {mode === "highlight" && (
            <div className="mohen-caption-notice">
              <button
                onClick={() => {
                  if (current.current) {
                    if (!current.current.some((c) => c.suggested.length))
                      return showToast("尚无 AI 重点建议，请手动点击文字标记。", "info");
                    adopt(current.current.map((c) => ({ ...c, highlights: [...c.suggested] })));
                  }
                }}
              >
                自动划重点
              </button>
              <small>采用工程已有的 AI 重点；单击文字可切换。</small>
            </div>
          )}
          {mode === "bilingual" && (
            <div className="mohen-caption-notice">
              <small>手动填写译文后实时保存；翻译工具尚未连接。</small>
            </div>
          )}
          {mode === "style" && style && (
            <section className="mohen-caption-style">
              <label className="mohen-switch">
                <input
                  type="checkbox"
                  checked={applyAll}
                  onChange={(e) => setApplyAll(e.target.checked)}
                />{" "}
                应用于全部字幕
              </label>
              <label>
                字体
                <select
                  aria-label="字幕字体"
                  value={style.font}
                  onChange={(e) => updateStyle({ font: e.target.value })}
                >
                  {MOHEN_FONTS.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </label>
              <div className="mohen-style-grid">
                <label>
                  字号
                  <input
                    aria-label="字幕字号"
                    type="number"
                    min="12"
                    max="240"
                    value={style.size}
                    onChange={(e) => updateStyle({ size: Number(e.target.value) })}
                  />
                </label>
                <label>
                  字距
                  <input
                    aria-label="字幕字距"
                    type="number"
                    min="-10"
                    max="40"
                    value={style.letter}
                    onChange={(e) => updateStyle({ letter: Number(e.target.value) })}
                  />
                </label>
                <label>
                  行距
                  <input
                    aria-label="字幕行距"
                    type="number"
                    min=".7"
                    max="3"
                    step=".05"
                    value={style.line}
                    onChange={(e) => updateStyle({ line: Number(e.target.value) })}
                  />
                </label>
              </div>
              <div className="mohen-styles-actions">
                {(
                  [
                    ["bold", "B"],
                    ["italic", "I"],
                    ["underline", "U"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    aria-label={k === "bold" ? "加粗" : k === "italic" ? "斜体" : "下划线"}
                    aria-pressed={style[k]}
                    onClick={() => updateStyle({ [k]: !style[k] })}
                  >
                    {label}
                  </button>
                ))}
                {(["left", "center", "right"] as const).map((align, i) => (
                  <button
                    key={align}
                    aria-pressed={style.align === align}
                    onClick={() => updateStyle({ align })}
                  >
                    {["左", "中", "右"][i]}
                  </button>
                ))}
              </div>
              <div className="mohen-style-grid">
                <label>
                  文字
                  <input
                    aria-label="字幕颜色"
                    type="color"
                    value={style.color}
                    onChange={(e) => updateStyle({ color: e.target.value })}
                  />
                </label>
                <label>
                  重点
                  <input
                    aria-label="重点颜色"
                    type="color"
                    value={style.emphasis}
                    onChange={(e) => updateStyle({ emphasis: e.target.value })}
                  />
                </label>
                <label>
                  描边
                  <input
                    aria-label="描边颜色"
                    type="color"
                    value={style.strokeColor}
                    onChange={(e) => updateStyle({ strokeColor: e.target.value })}
                  />
                </label>
              </div>
              <div className="mohen-style-grid">
                <label>
                  描边
                  <input
                    type="number"
                    min="0"
                    max="12"
                    value={style.stroke}
                    onChange={(e) => updateStyle({ stroke: Number(e.target.value) })}
                  />
                </label>
                <label className="mohen-switch">
                  <input
                    type="checkbox"
                    checked={style.shadow}
                    onChange={(e) => updateStyle({ shadow: e.target.checked })}
                  />{" "}
                  阴影
                </label>
                <label className="mohen-switch">
                  <input
                    type="checkbox"
                    checked={style.background}
                    onChange={(e) => updateStyle({ background: e.target.checked })}
                  />{" "}
                  背景
                </label>
              </div>
              <div className="mohen-caption-presets">
                <b>我的文字预设</b>
                <div className="mohen-caption-tools">
                  <input
                    aria-label="预设名称"
                    placeholder="命名当前样式"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                  />
                  <button disabled={!presetName.trim()} onClick={savePreset}>
                    保存预设
                  </button>
                </div>
                {!presets.length ? (
                  <small>调整满意后保存自己的样式。</small>
                ) : (
                  presets.map((p) => (
                    <div className="mohen-preset-row" key={p.name}>
                      <button onClick={() => updateStyle(p.style)}>
                        <span
                          style={{
                            fontFamily: p.style.font,
                            color: p.style.color,
                            background: "#3a3d41",
                            fontWeight: p.style.bold ? 700 : 400,
                          }}
                        >
                          Aa
                        </span>{" "}
                        {p.name}
                      </button>
                      <button
                        aria-label={"删除预设 " + p.name}
                        onClick={() => deletePreset(p.name)}
                      >
                        ×
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>
          )}
          <div className="mohen-caption-list">
            {cues.map((cue, index) => {
              if (
                search &&
                !(cue.text + " " + cue.translation).toLowerCase().includes(search.toLowerCase())
              )
                return null;
              return (
                <article
                  className={
                    "mohen-cue" +
                    (active?.id === cue.id ? " playing" : "") +
                    (chosen?.id === cue.id ? " selected" : "")
                  }
                  key={cue.id}
                >
                  <button
                    className="mohen-cue-number"
                    title="跳转到此条字幕"
                    onClick={() => select(cue)}
                  >
                    {String(index + 1).padStart(2, "0")}
                  </button>
                  <div className="mohen-cue-body">
                    {mode === "highlight" ? (
                      <div className="mohen-cue-chars">
                        {Array.from(cue.text).map((ch, i) => (
                          <button
                            key={i}
                            aria-label={
                              ch + " " + (cue.highlights.includes(i) ? "取消重点" : "标记重点")
                            }
                            aria-pressed={cue.highlights.includes(i)}
                            onClick={() =>
                              change(cue.id, (c) => ({
                                ...c,
                                highlights: c.highlights.includes(i)
                                  ? c.highlights.filter((x) => x !== i)
                                  : [...c.highlights, i],
                              }))
                            }
                          >
                            {ch === " " ? " " : ch}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <textarea
                        aria-label={"字幕 " + (index + 1)}
                        rows={1}
                        ref={(el) => {
                          if (el) inputs.current.set(cue.id, el);
                          else inputs.current.delete(cue.id);
                        }}
                        value={cue.text}
                        onFocus={() => select(cue)}
                        onChange={(e) => change(cue.id, (c) => editCueText(c, e.target.value))}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || !current.current) return;
                          const el = e.currentTarget;
                          if (
                            e.key === "Enter" &&
                            !e.shiftKey &&
                            el.selectionStart === el.selectionEnd
                          ) {
                            e.preventDefault();
                            const split = splitCue(current.current, cue.id, el.selectionStart);
                            if (split) {
                              focusAt.current = { id: split.nextId, caret: 0 };
                              setSelected(split.nextId);
                              adopt(split.cues);
                            }
                          }
                          if (
                            e.key === "Backspace" &&
                            el.selectionStart === 0 &&
                            el.selectionEnd === 0
                          ) {
                            const merge = mergeCue(current.current, cue.id);
                            if (merge) {
                              e.preventDefault();
                              focusAt.current = { id: merge.nextId, caret: merge.caret };
                              setSelected(merge.nextId);
                              adopt(merge.cues);
                            }
                          }
                        }}
                      />
                    )}
                    {mode === "bilingual" && (
                      <textarea
                        aria-label={"译文 " + (index + 1)}
                        placeholder="输入译文…"
                        rows={1}
                        value={cue.translation}
                        onChange={(e) =>
                          change(cue.id, (c) => ({ ...c, translation: e.target.value }))
                        }
                      />
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          <footer className="mohen-caption-footer">
            <small>Enter 断句 · 行首 Backspace 合并</small>
            <button onClick={addCue}>＋ 字幕</button>
            <button onClick={() => fileInput.current?.click()}>导入 SRT</button>
            <input
              type="file"
              ref={fileInput}
              hidden
              accept=".srt"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                if (cues.length && !window.confirm("用此 SRT 替换当前字幕轨？")) return;
                try {
                  const rows = importSrt(await file.text());
                  const duration = usePlayerStore.getState().duration;
                  if (duration > 0 && rows.at(-1)!.end > duration + 0.01)
                    throw new Error("字幕超出工程时长");
                  adopt(rows);
                  setSelected(rows[0]?.id ?? null);
                } catch (err) {
                  setError(err instanceof Error ? err.message : "导入失败");
                }
              }}
            />
          </footer>
        </>
      )}
    </div>
  );
}

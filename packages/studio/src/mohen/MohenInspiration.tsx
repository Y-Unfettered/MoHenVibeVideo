import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChatCircleDots,
  File,
  FilmSlate,
  Image,
  MagnifyingGlass,
  MusicNote,
  Plus,
  Star,
  X,
} from "@phosphor-icons/react";
import {
  adoptGlobalAsset,
  filterGlobalAssets,
  GLOBAL_ASSET_ACCEPT,
  globalAssetTags,
  parseTagsInput,
  type GlobalAsset,
} from "../components/sidebar/globalAssets";
import { useGlobalAssets } from "../components/sidebar/useGlobalAssets";
import { formatDuration } from "../components/sidebar/assetHelpers";
import { studioApiFetch } from "../utils/studioApiFetch";
import {
  projectDisplayName,
  type HomeChatIntent,
  type MohenProject,
} from "./mohenHomeChatNavigation";
import "./mohen-inspiration.css";

type Card =
  | { kind: "project"; key: string; project: MohenProject; label: string; favorite: true }
  | { kind: "asset"; key: string; asset: GlobalAsset; label: string; favorite: boolean };
type Category = "all" | "favorite" | "project" | "image" | "video" | "audio" | `tag:${string}`;
const categories: { id: Category; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "favorite", label: "我的收藏" },
  { id: "project", label: "我的作品" },
  { id: "image", label: "图片" },
  { id: "video", label: "视频与动画" },
  { id: "audio", label: "音频" },
];
const mediaName = { image: "图片", video: "视频", audio: "音频", other: "素材" };
const projectLabel = (p: MohenProject) => projectDisplayName(p.id, p.title);

interface Props {
  projects: MohenProject[];
  projectFavorites: string[];
  onFavoriteProject: (id: string) => void;
  query: string;
  onQueryChange: (value: string) => void;
  onOpenProject: (project: MohenProject, intent?: HomeChatIntent) => boolean;
  projectError: string;
  projectsLoading: boolean;
  onRefreshProjects: () => void;
}

function AssetCover({ asset, full = false }: { asset: GlobalAsset; full?: boolean }) {
  if (asset.available && !asset.verificationPending && asset.previewUrl) {
    if (asset.kind === "image") {
      return <img src={asset.previewUrl} alt={asset.label} loading={full ? "eager" : "lazy"} />;
    }
    if (asset.kind === "video") {
      return (
        <video
          src={asset.previewUrl}
          muted={!full}
          controls={full}
          playsInline
          preload="metadata"
          aria-label={asset.label}
          onLoadedMetadata={(e) => {
            if (!full && Number.isFinite(e.currentTarget.duration))
              e.currentTarget.currentTime = Math.min(0.1, e.currentTarget.duration / 2);
          }}
        />
      );
    }
    if (full && asset.kind === "audio") {
      return <audio src={asset.previewUrl} controls preload="metadata" aria-label={asset.label} />;
    }
  }
  const Icon = asset.kind === "audio" ? MusicNote : asset.kind === "video" ? FilmSlate : File;
  return <Icon size={42} aria-hidden="true" />;
}

export function MohenInspiration(props: Props) {
  const { projects, projectFavorites, query, onQueryChange, onOpenProject } = props;
  // The gallery uses the same authoritative list, metadata mutations and
  // broadcasts as the editor. There is no separate mock inspiration database.
  const global = useGlobalAssets("", true, "inspiration");
  const [category, setCategory] = useState<Category>("all");
  const [references, setReferences] = useState<Card[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [idea, setIdea] = useState("");
  const [target, setTarget] = useState("");
  const [name, setName] = useState("");
  const [format, setFormat] = useState<"portrait" | "landscape">("portrait");
  const [createdProject, setCreatedProject] = useState<MohenProject | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<GlobalAsset | null>(null);
  const [previewTags, setPreviewTags] = useState("");
  const [previewError, setPreviewError] = useState("");
  const uploadRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const live = useRef(false);
  const sendLock = useRef(false);
  const previewGeneration = useRef(0);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (expanded) inputRef.current?.focus();
  }, [expanded]);
  useEffect(() => {
    if (!preview) return;
    const handle = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        ++previewGeneration.current;
        setPreview(null);
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [preview]);
  const tags = globalAssetTags(global.assets);
  const activeCategory =
    category.startsWith("tag:") && !tags.includes(category.slice(4)) ? "all" : category;
  const q = query.trim().toLowerCase();
  const matchingProjects: Card[] = projects
    .filter(
      (p) =>
        projectFavorites.includes(p.id) &&
        [projectLabel(p), p.id].some((s) => s.toLowerCase().includes(q)),
    )
    .map((project) => ({
      kind: "project",
      key: "project:" + project.id,
      project,
      label: projectLabel(project),
      favorite: true,
    }));
  const matchingAssets: Card[] = filterGlobalAssets(global.assets, query).map((asset) => ({
    kind: "asset",
    key: "asset:" + asset.id,
    asset,
    label: asset.label,
    favorite: asset.favorite,
  }));
  const cards = [...matchingProjects, ...matchingAssets].filter((card) => {
    if (activeCategory === "all") return true;
    if (activeCategory === "favorite") return card.favorite;
    if (activeCategory === "project") return card.kind === "project";
    if (card.kind === "project") return false;
    if (activeCategory.startsWith("tag:")) return card.asset.tags.includes(activeCategory.slice(4));
    return card.asset.kind === activeCategory;
  });
  const availableProjects =
    createdProject && !projects.some((p) => p.id === createdProject.id)
      ? [...projects, createdProject]
      : projects;
  const selected = (card: Card) => references.some((ref) => ref.key === card.key);
  function reference(card: Card) {
    if (sending) return;
    setReferences((previous) =>
      previous.some((ref) => ref.key === card.key)
        ? previous.filter((ref) => ref.key !== card.key)
        : [...previous, card],
    );
    setExpanded(true);
    closePreview();
  }
  async function star(card: Card) {
    if (card.kind === "project") {
      props.onFavoriteProject(card.project.id);
      return;
    }
    try {
      await global.updateMetadata(card.asset.id, { favorite: !card.favorite });
    } catch (e) {
      setError(e instanceof Error ? e.message : "更新收藏失败，请重试。");
    }
  }
  function closePreview() {
    ++previewGeneration.current;
    setPreview(null);
  }
  function openPreview(asset: GlobalAsset) {
    ++previewGeneration.current;
    setPreview(asset);
    setPreviewTags(asset.tags.join("，"));
    setPreviewError("");
  }
  async function saveTags() {
    if (!preview) return;
    const id = preview.id;
    const generation = previewGeneration.current;
    try {
      const updated = await global.updateMetadata(id, { tags: parseTagsInput(previewTags) });
      if (updated && live.current && generation === previewGeneration.current) {
        setPreview((current) => (current?.id === id ? updated : current));
        setPreviewError("");
      }
    } catch (e) {
      if (live.current && generation === previewGeneration.current)
        setPreviewError(e instanceof Error ? e.message : "保存分类失败，请重试。");
    }
  }
  async function importFiles(files: File[]) {
    try {
      await global.upload(files);
    } catch (e) {
      setError(e instanceof Error ? e.message : "导入灵感失败，请重试。");
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sendLock.current || (!idea.trim() && !references.length)) return;
    if (!target && !name.trim()) {
      setError("请填写新项目名称，或选择已有项目。");
      return;
    }
    sendLock.current = true;
    setSending(true);
    setError("");
    try {
      let destination = availableProjects.find((p) => p.id === target);
      if (target && !destination) throw new Error("目标项目不存在，请重新选择。");
      if (!destination) {
        const r = await studioApiFetch("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: name.trim(), format }),
        });
        const data = await r.json();
        if (!r.ok || typeof data.id !== "string") throw new Error(data.error ?? "新建项目失败");
        destination = { id: data.id, title: data.title ?? name.trim() };
        if (!live.current) return;
        setCreatedProject(destination);
        setTarget(destination.id);
      }
      const paths: string[] = [];
      const labels: string[] = [];
      for (const ref of references) {
        if (!live.current) return;
        if (ref.kind === "project") {
          labels.push(`- 作品：${ref.label}（项目 ID：${ref.project.id}）`);
        } else {
          if (!ref.asset.available || ref.asset.verificationPending || !ref.asset.insertable)
            throw new Error(`灵感素材「${ref.label}」暂不可引用，请移除或重新导入。`);
          const adopted = await adoptGlobalAsset(destination.id, ref.asset.id);
          paths.push(adopted.path);
          labels.push(`- 素材：${ref.label}（本期文件：${adopted.path}）`);
        }
      }
      const draft =
        (idea.trim() || "请参考所选灵感，帮我梳理创作方向。") +
        (labels.length ? "\n\n灵感引用：\n" + labels.join("\n") : "");
      if (!live.current) return;
      if (
        !onOpenProject(destination, {
          kind: "create",
          name: "灵感与创作",
          draft,
          pendingAssets: paths,
        })
      ) {
        throw new Error("无法传递对话，请检查浏览器会话存储后重试。您的想法仍保留在这里。");
      }
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : "无法打开项目对话，请重试。");
    } finally {
      sendLock.current = false;
      if (live.current) setSending(false);
    }
  }
  const loading = global.status === "loading" || global.status === "idle" || props.projectsLoading;
  return (
    <section className="mh-inspiration-page" aria-label="找灵感">
      <header className="mh-inspiration-heading">
        <h1>找灵感</h1>
        <button
          className="mh-inspiration-import"
          onClick={() => uploadRef.current?.click()}
          disabled={global.pending.has("upload")}
        >
          <Plus size={17} /> 导入灵感
        </button>
        <input
          ref={uploadRef}
          type="file"
          accept={GLOBAL_ASSET_ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = "";
            if (files.length) void importFiles(files);
          }}
        />
      </header>
      <div className="mh-inspiration-filters">
        <div className="mh-inspiration-categories" role="group" aria-label="灵感分类">
          {[
            ...categories,
            ...tags.map((tag) => ({ id: `tag:${tag}` as Category, label: tag })),
          ].map((item) => (
            <button
              key={item.id}
              className={activeCategory === item.id ? "is-active" : ""}
              aria-pressed={activeCategory === item.id}
              onClick={() => setCategory(item.id)}
            >
              {item.id === "favorite" && <Star size={14} />} {item.label}
            </button>
          ))}
        </div>
        <label className="mh-inspiration-search">
          <MagnifyingGlass size={16} />
          <input
            aria-label="搜索灵感"
            placeholder="搜索灵感"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
          />
        </label>
      </div>
      <div className="mh-inspiration-content">
        {global.error && (
          <div className="mh-inspiration-message" role="alert">
            {global.error} <button onClick={global.reload}>重试</button>
          </div>
        )}
        {props.projectError && (
          <div className="mh-inspiration-message" role="alert">
            {props.projectError} <button onClick={props.onRefreshProjects}>重试</button>
          </div>
        )}
        {error && !expanded && (
          <div className="mh-inspiration-message" role="alert">
            {error} <button onClick={() => setError("")}>关闭</button>
          </div>
        )}
        <div className="mh-inspiration-grid">
          {cards.map((card) => (
            <article
              className="mh-inspiration-card"
              key={card.key}
              data-kind={card.kind === "asset" ? card.asset.kind : "project"}
            >
              <div className="mh-inspiration-cover">
                <button
                  className="mh-inspiration-preview"
                  disabled={sending}
                  aria-label={`预览 ${card.label}`}
                  onClick={() =>
                    card.kind === "project" ? onOpenProject(card.project) : openPreview(card.asset)
                  }
                >
                  {card.kind === "project" ? (
                    <>
                      <FilmSlate size={42} aria-hidden="true" />
                      <img
                        alt=""
                        loading="lazy"
                        src={`/api/projects/${encodeURIComponent(card.project.id)}/thumbnail/index.html?t=0&format=png`}
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                    </>
                  ) : (
                    <AssetCover asset={card.asset} />
                  )}
                </button>
                {card.kind === "asset" && card.asset.durationSeconds != null && (
                  <span className="mh-inspiration-duration">
                    {formatDuration(card.asset.durationSeconds)}
                  </span>
                )}
                {card.kind === "asset" &&
                  (!card.asset.available || card.asset.verificationPending) && (
                    <span className="mh-inspiration-state">
                      {card.asset.verificationPending ? "等待验证" : "文件丢失"}
                    </span>
                  )}
                <button
                  className="mh-inspiration-star"
                  aria-pressed={card.favorite}
                  aria-label={`${card.favorite ? "取消收藏" : "收藏"} ${card.label}`}
                  disabled={card.kind === "asset" && global.pending.has("meta:" + card.asset.id)}
                  onClick={() => void star(card)}
                >
                  <Star size={18} weight={card.favorite ? "fill" : "regular"} />
                </button>
              </div>
              <div className="mh-inspiration-card-caption">
                <div>
                  <b title={card.label}>{card.label}</b>
                  <small>
                    {card.kind === "project"
                      ? "我的作品"
                      : [mediaName[card.asset.kind], ...card.asset.tags].join(" · ")}
                  </small>
                </div>
                <button
                  className={selected(card) ? "mh-inspiration-ref selected" : "mh-inspiration-ref"}
                  disabled={
                    sending ||
                    (card.kind === "asset" &&
                      (!card.asset.available ||
                        card.asset.verificationPending ||
                        !card.asset.insertable))
                  }
                  onClick={() => reference(card)}
                  aria-pressed={selected(card)}
                  aria-label={`${selected(card) ? "移除引用" : "引用"} ${card.label}`}
                >
                  {selected(card) ? (
                    "已引用"
                  ) : (
                    <>
                      <Plus size={14} /> 引用
                    </>
                  )}
                </button>
              </div>
            </article>
          ))}
        </div>
        {loading && !cards.length ? (
          <p className="mh-inspiration-message">载入真实灵感…</p>
        ) : (
          !cards.length &&
          !global.error &&
          !props.projectError && (
            <div className="mh-inspiration-empty">
              <Image size={35} weight="light" />
              <b>{query || activeCategory !== "all" ? "没有匹配的灵感" : "收藏你的第一个灵感"}</b>
              <p>
                {query || activeCategory !== "all"
                  ? "换个搜索词或分类试试。"
                  : "导入图片、视频和音频，也可以在首页收藏自己的项目。"}
              </p>
              {!query && activeCategory === "all" && (
                <button onClick={() => uploadRef.current?.click()}>
                  <Plus size={15} /> 导入灵感
                </button>
              )}
            </div>
          )
        )}
      </div>
      <div className="mh-inspiration-float">
        {expanded ? (
          <form className="mh-inspiration-composer" onSubmit={(e) => void submit(e)}>
            <div className="mh-inspiration-compose-top">
              <label>
                放到
                <select
                  aria-label="目标项目"
                  value={target}
                  disabled={sending}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  <option value="">新项目</option>
                  {availableProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {projectLabel(p)}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                aria-label="收起灵感对话"
                disabled={sending}
                onClick={() => setExpanded(false)}
              >
                <X size={17} />
              </button>
            </div>
            {!target && (
              <div className="mh-inspiration-new-project">
                <input
                  aria-label="新项目名称"
                  placeholder="新项目名称"
                  value={name}
                  disabled={sending}
                  onChange={(e) => setName(e.target.value)}
                />
                <select
                  aria-label="视频比例"
                  value={format}
                  disabled={sending}
                  onChange={(e) => setFormat(e.target.value as typeof format)}
                >
                  <option value="portrait">竖屏 9:16</option>
                  <option value="landscape">横屏 16:9</option>
                </select>
              </div>
            )}
            {references.length > 0 && (
              <div className="mh-inspiration-chips" aria-label="已引用灵感">
                {references.map((ref) => (
                  <button
                    type="button"
                    key={ref.key}
                    title={ref.label}
                    disabled={sending}
                    onClick={() => reference(ref)}
                    aria-label={`移除灵感引用 ${ref.label}`}
                  >
                    {ref.label}
                    <X size={13} />
                  </button>
                ))}
              </div>
            )}
            <textarea
              ref={inputRef}
              aria-label="输入创作想法"
              placeholder="想做什么视频？说说看，或引用上面的灵感。"
              value={idea}
              disabled={sending}
              onChange={(e) => setIdea(e.target.value)}
            />
            {error && (
              <div role="alert" className="mh-inspiration-compose-error">
                {error}
              </div>
            )}
            <div className="mh-inspiration-compose-bottom">
              <span>AI 尚未连接，想法和引用将保存到项目对话草稿。</span>
              <button type="submit" disabled={sending || (!idea.trim() && !references.length)}>
                {sending ? "正在准备…" : "进入项目对话"} <ArrowUpRight size={16} />
              </button>
            </div>
          </form>
        ) : (
          <button className="mh-inspiration-launch" onClick={() => setExpanded(true)}>
            <ChatCircleDots size={21} weight="duotone" /> 输入想法，或引用灵感
            {references.length > 0 && <span>{references.length}</span>}
          </button>
        )}
      </div>
      {preview && (
        <div className="mh-inspiration-preview-backdrop" onClick={closePreview}>
          <div
            className="mh-inspiration-preview-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={preview.label}
            onClick={(e) => e.stopPropagation()}
          >
            <header>
              <b>{preview.label}</b>
              <button aria-label="关闭预览" onClick={closePreview}>
                <X size={20} />
              </button>
            </header>
            <div className="mh-inspiration-preview-media">
              <AssetCover asset={preview} full />
            </div>
            <div className="mh-inspiration-tag-editor">
              <label>
                分类标签
                <input
                  aria-label="灵感分类标签"
                  placeholder="例如：标题与文字，口播包装"
                  value={previewTags}
                  onChange={(e) => setPreviewTags(e.target.value)}
                />
              </label>
              <button
                disabled={global.pending.has("meta:" + preview.id)}
                onClick={() => void saveTags()}
              >
                保存分类
              </button>
            </div>
            {previewError && (
              <div role="alert" className="mh-inspiration-compose-error">
                {previewError}
              </div>
            )}
            <footer>
              <small>{[mediaName[preview.kind], ...preview.tags].join(" · ")}</small>
              <button
                disabled={
                  !preview.available ||
                  preview.verificationPending ||
                  !preview.insertable ||
                  sending
                }
                onClick={() =>
                  reference({
                    kind: "asset",
                    key: "asset:" + preview.id,
                    label: preview.label,
                    asset: preview,
                    favorite: preview.favorite,
                  })
                }
              >
                <Plus size={15} /> 引用灵感
              </button>
            </footer>
          </div>
        </div>
      )}
    </section>
  );
}

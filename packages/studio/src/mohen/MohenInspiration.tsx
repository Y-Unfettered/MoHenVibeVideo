import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChatCircleDots,
  ChatCircle,
  CaretDown,
  Check,
  FolderSimple,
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
import {
  projectDisplayName,
  type HomeChatIntent,
  type MohenProject,
} from "./mohenHomeChatNavigation";
import { useChatSendKeys } from "./MohenChatInteraction";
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
type InspirationRef = { kind: "project" | "asset"; key: string; id: string; label: string };
const LOCAL_IDEA_KEY = "mohen.inspiration.idea.v1";
function readLocalIdea(): { idea: string; references: InspirationRef[] } {
  try {
    const value = JSON.parse(localStorage.getItem(LOCAL_IDEA_KEY) ?? "null");
    if (value && typeof value.idea === "string" && Array.isArray(value.references)) {
      return {
        idea: value.idea,
        references: value.references.filter(
          (ref: InspirationRef) =>
            ref &&
            (ref.kind === "asset" || ref.kind === "project") &&
            typeof ref.id === "string" &&
            typeof ref.label === "string" &&
            ref.key === ref.kind + ":" + ref.id,
        ),
      };
    }
  } catch {
    // A missing browser store must not block gallery browsing.
  }
  return { idea: "", references: [] };
}

interface Props {
  mode?: "chat" | "inspiration";
  initialProjectId?: string;
  onBrowseInspiration?: () => void;
  projects: MohenProject[];
  projectFavorites: string[];
  onFavoriteProject: (id: string) => void;
  query: string;
  onQueryChange: (value: string) => void;
  onOpenProject: (project: MohenProject, intent?: HomeChatIntent) => boolean;
  onCreateProject: (recipient: (project: MohenProject) => void) => void;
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
  const chatPage = props.mode === "chat";
  // The gallery uses the same authoritative list, metadata mutations and
  // broadcasts as the editor. There is no separate mock inspiration database.
  const global = useGlobalAssets("", true, "inspiration");
  const [category, setCategory] = useState<Category>("all");
  const [savedDraft] = useState(readLocalIdea);
  const [references, setReferences] = useState<InspirationRef[]>(savedDraft.references);
  const [expanded, setExpanded] = useState(chatPage);
  const [idea, setIdea] = useState(savedDraft.idea);
  const [target, setTarget] = useState(chatPage ? (props.initialProjectId ?? "") : "");
  const [projectMenu, setProjectMenu] = useState(false);
  const [projectSearch, setProjectSearch] = useState("");
  const [saved, setSaved] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuSearchRef = useRef<HTMLInputElement>(null);
  const menuToggleRef = useRef<HTMLButtonElement>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<GlobalAsset | null>(null);
  const [previewTags, setPreviewTags] = useState("");
  const [previewError, setPreviewError] = useState("");
  const uploadRef = useRef<HTMLInputElement>(null);
  const uploadPurpose = useRef<"gallery" | "composer">("gallery");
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
    if (chatPage) {
      setExpanded(true);
      setTarget(props.initialProjectId ?? "");
    }
  }, [chatPage, props.initialProjectId]);
  useEffect(() => {
    if (expanded) inputRef.current?.focus();
  }, [expanded]);
  useEffect(() => {
    if (!projectMenu) return;
    menuSearchRef.current?.focus();
    const outside = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setProjectMenu(false);
    };
    const keyboard = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setProjectMenu(false);
        menuToggleRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", keyboard);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", keyboard);
    };
  }, [projectMenu]);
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
  const activeProject = projects.find((p) => p.id === target);
  const matchingTargets = projects.filter((p) =>
    (projectLabel(p) + " " + p.id).toLowerCase().includes(projectSearch.trim().toLowerCase()),
  );
  const selected = (card: Card) => references.some((ref) => ref.key === card.key);
  function pickProject(id: string) {
    setTarget(id);
    setProjectMenu(false);
    setSaved(false);
    setError("");
  }
  function reference(card: Card) {
    if (sending) return;
    const ref: InspirationRef = {
      kind: card.kind,
      key: card.key,
      label: card.label,
      id: card.kind === "project" ? card.project.id : card.asset.id,
    };
    setReferences((previous) =>
      previous.some((item) => item.key === ref.key)
        ? previous.filter((item) => item.key !== ref.key)
        : [...previous, ref],
    );
    setSaved(false);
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
  function chooseFiles(purpose: "gallery" | "composer") {
    uploadPurpose.current = purpose;
    uploadRef.current?.click();
  }
  async function importFiles(files: File[], purpose: "gallery" | "composer") {
    try {
      const assets = await global.upload(files);
      if (assets?.length && live.current && purpose === "composer") {
        setReferences((previous) => {
          const byKey = new Map(previous.map((ref) => [ref.key, ref]));
          for (const asset of assets) {
            const key = "asset:" + asset.id;
            byKey.set(key, { kind: "asset", key, id: asset.id, label: asset.label });
          }
          return [...byKey.values()];
        });
        setExpanded(true);
        setSaved(false);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "导入灵感失败，请重试。");
    }
  }
  const sendKeys = useChatSendKeys(() => inputRef.current?.form?.requestSubmit());
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sendLock.current || (!idea.trim() && !references.length)) return;
    if (!target) {
      try {
        localStorage.setItem(LOCAL_IDEA_KEY, JSON.stringify({ idea, references }));
        setSaved(true);
        setError("");
      } catch {
        setError("无法保存本地想法，请检查浏览器存储。输入内容仍保留。");
      }
      return;
    }
    sendLock.current = true;
    setSending(true);
    setError("");
    try {
      const destination = projects.find((p) => p.id === target);
      if (!destination) throw new Error("目标项目不存在，请重新选择。");
      const paths: string[] = [];
      const labels: string[] = [];
      for (const ref of references) {
        if (!live.current) return;
        if (ref.kind === "project") {
          if (!projects.some((p) => p.id === ref.id))
            throw new Error(`灵感作品「${ref.label}」已不存在，请移除引用。`);
          labels.push(`- 作品：${ref.label}（项目 ID：${ref.id}）`);
        } else {
          const asset = global.assets.find((a) => a.id === ref.id);
          if (!asset?.available || asset.verificationPending || !asset.insertable)
            throw new Error(`灵感素材「${ref.label}」暂不可引用，请移除或重新导入。`);
          const adopted = await adoptGlobalAsset(destination.id, ref.id);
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
          name: chatPage ? idea.trim().replace(/\s+/g, " ").slice(0, 26) || "新对话" : "灵感与创作",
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
    <section
      className={"mh-inspiration-page" + (chatPage ? " mh-new-chat-page" : "")}
      aria-label={chatPage ? "新建对话" : "找灵感"}
    >
      <input
        ref={uploadRef}
        type="file"
        accept={GLOBAL_ASSET_ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (files.length) void importFiles(files, uploadPurpose.current);
        }}
      />
      {chatPage ? (
        <div className="mh-new-chat-welcome">
          <h1>这期要做什么？</h1>
          <p>导入素材，或者直接说说你的创作想法。</p>
          <button
            type="button"
            className="mh-new-chat-action"
            disabled={global.pending.has("upload")}
            onClick={() => chooseFiles("composer")}
          >
            <FolderSimple size={22} />
            <div>
              <b>先导入素材</b>
              <small>选择图片、视频、音频，直接添加到本次想法</small>
            </div>
          </button>
          <button type="button" className="mh-new-chat-action" onClick={props.onBrowseInspiration}>
            <Image size={22} />
            <div>
              <b>从灵感中引用</b>
              <small>浏览自己的作品和全局创作资产</small>
            </div>
          </button>
          {global.error && (
            <p role="alert">
              {global.error} <button onClick={global.reload}>重试</button>
            </p>
          )}
          <small>也可以直接输入，选择放到哪个项目，或暂时不在项目中工作。</small>
        </div>
      ) : (
        <>
          <header className="mh-inspiration-heading">
            <h1>找灵感</h1>
            <button
              className="mh-inspiration-import"
              onClick={() => chooseFiles("gallery")}
              disabled={global.pending.has("upload")}
            >
              <Plus size={17} /> 导入灵感
            </button>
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
                        card.kind === "project"
                          ? onOpenProject(card.project)
                          : openPreview(card.asset)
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
                      disabled={
                        card.kind === "asset" && global.pending.has("meta:" + card.asset.id)
                      }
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
                      className={
                        selected(card) ? "mh-inspiration-ref selected" : "mh-inspiration-ref"
                      }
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
                  <b>
                    {query || activeCategory !== "all" ? "没有匹配的灵感" : "收藏你的第一个灵感"}
                  </b>
                  <p>
                    {query || activeCategory !== "all"
                      ? "换个搜索词或分类试试。"
                      : "导入图片、视频和音频，也可以在首页收藏自己的项目。"}
                  </p>
                  {!query && activeCategory === "all" && (
                    <button onClick={() => chooseFiles("gallery")}>
                      <Plus size={15} /> 导入灵感
                    </button>
                  )}
                </div>
              )
            )}
          </div>
        </>
      )}
      <div className="mh-inspiration-float">
        {expanded ? (
          <form className="mh-inspiration-composer" onSubmit={(e) => void submit(e)}>
            <div className="mh-inspiration-compose-top">
              <div className="mh-inspiration-project-picker" ref={menuRef}>
                <span className="mh-inspiration-destination-label">放到</span>
                <div
                  className={"mh-inspiration-project-chip" + (activeProject ? " has-project" : "")}
                >
                  {activeProject && (
                    <button
                      type="button"
                      className="mh-inspiration-project-clear"
                      aria-label="不在项目中工作"
                      title="不在项目中工作"
                      disabled={sending}
                      onClick={() => pickProject("")}
                    >
                      <FolderSimple size={15} className="mh-inspiration-folder-icon" />
                      <X size={15} className="mh-inspiration-clear-icon" />
                    </button>
                  )}
                  <button
                    type="button"
                    ref={menuToggleRef}
                    className="mh-inspiration-project-toggle"
                    aria-label="选择项目"
                    aria-expanded={projectMenu}
                    aria-controls="mh-inspiration-project-menu"
                    disabled={sending}
                    onClick={() => {
                      setProjectSearch("");
                      setProjectMenu((open) => !open);
                    }}
                  >
                    {!activeProject && <ChatCircle size={15} />}
                    <span>{activeProject ? projectLabel(activeProject) : "选择项目"}</span>
                    <CaretDown size={12} />
                  </button>
                </div>
                {projectMenu && (
                  <div
                    id="mh-inspiration-project-menu"
                    className="mh-inspiration-project-menu"
                    aria-label="项目选择菜单"
                  >
                    <label className="mh-inspiration-project-search">
                      <MagnifyingGlass size={15} />
                      <input
                        ref={menuSearchRef}
                        placeholder="搜项目"
                        aria-label="搜项目"
                        value={projectSearch}
                        onChange={(e) => setProjectSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            if (matchingTargets.length === 1) pickProject(matchingTargets[0]!.id);
                          }
                        }}
                      />
                    </label>
                    <div className="mh-inspiration-project-options">
                      {matchingTargets.map((project) => (
                        <button
                          type="button"
                          key={project.id}
                          aria-label={`选择项目 ${projectLabel(project)}`}
                          onClick={() => pickProject(project.id)}
                        >
                          <FolderSimple size={16} />
                          <span>{projectLabel(project)}</span>
                          {target === project.id && <Check size={15} />}
                        </button>
                      ))}
                      {!matchingTargets.length && (
                        <small>{projectSearch ? "没有匹配的项目" : "暂无项目"}</small>
                      )}
                    </div>
                    <div className="mh-inspiration-project-actions">
                      <button
                        type="button"
                        onClick={() => {
                          setProjectMenu(false);
                          props.onCreateProject((project) => {
                            if (live.current) pickProject(project.id);
                          });
                        }}
                      >
                        <Plus size={16} />
                        <span>新建项目</span>
                      </button>
                      <button type="button" onClick={() => pickProject("")}>
                        <ChatCircle size={16} />
                        <span>不在项目中工作</span>
                        {!target && <Check size={15} />}
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {!chatPage && (
                <button
                  type="button"
                  className="mh-inspiration-fold"
                  aria-label="收起灵感对话"
                  disabled={sending}
                  onClick={() => {
                    setProjectMenu(false);
                    setExpanded(false);
                  }}
                >
                  <X size={15} />
                </button>
              )}
            </div>
            <div className="mh-inspiration-compose-body">
              {references.length > 0 && (
                <div className="mh-inspiration-chips" aria-label="已引用灵感">
                  {references.map((ref) => (
                    <button
                      type="button"
                      key={ref.key}
                      title={ref.label}
                      disabled={sending}
                      onClick={() => {
                        setReferences((previous) =>
                          previous.filter((item) => item.key !== ref.key),
                        );
                        setSaved(false);
                      }}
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
                {...sendKeys}
                title="Enter 提交 · Shift + Enter 换行"
                aria-label="输入创作想法"
                placeholder={
                  chatPage
                    ? "想做什么视频？说说看，或添加素材、引用灵感。"
                    : "想做什么视频？说说看，或引用上面的灵感。"
                }
                value={idea}
                disabled={sending}
                onChange={(e) => {
                  setIdea(e.target.value);
                  setSaved(false);
                }}
              />
              {error && (
                <div role="alert" className="mh-inspiration-compose-error">
                  {error}
                </div>
              )}
              <div className="mh-inspiration-compose-bottom">
                <div className="mh-inspiration-compose-tools">
                  <button
                    type="button"
                    aria-label="上传素材"
                    title="上传素材"
                    className="mh-inspiration-attach"
                    disabled={sending || global.pending.has("upload")}
                    onClick={() => chooseFiles("composer")}
                  >
                    <Plus size={19} />
                  </button>
                  <span role="status">
                    {saved
                      ? "想法与引用已保存到本机浏览器。"
                      : target
                        ? "AI 尚未连接 · 保存到项目对话草稿"
                        : "AI 尚未连接 · 不在项目中工作，可先保存想法"}
                  </span>
                </div>
                <button type="submit" disabled={sending || (!idea.trim() && !references.length)}>
                  {sending ? "正在准备…" : target ? "进入项目对话" : "保存想法"}{" "}
                  <ArrowUpRight size={16} />
                </button>
              </div>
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

import { useEffect, useRef, useState } from "react";
import { CheckSquare, X } from "@phosphor-icons/react";
import { useMohenMetadataFileWriter } from "../hooks/useProjectFileWriter";
import { MOHEN_PRODUCTION_FILE } from "./mohenWorkspaceFile";
import {
  emptyProductionChecklist,
  parseProductionChecklist,
  productionStages,
  serializeProductionChecklist,
  type ProductionChecklist,
} from "./mohenProductionChecklistModel";
import "./mohen-production-checklist.css";

export function MohenProductionChecklist({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="mh-production-trigger"
        type="button"
        title="制作流程清单"
        aria-label="制作流程清单"
        onClick={() => setOpen(true)}
      >
        <CheckSquare size={15} />
        <span className="mh-stage-label">制作流程</span>
      </button>
      {open && (
        <ProductionDialog key={projectId} projectId={projectId} close={() => setOpen(false)} />
      )}
    </>
  );
}

function ProductionDialog({ projectId, close }: { projectId: string; close: () => void }) {
  const { readOptionalProjectFile, writeProjectFile, fileVersions } = useMohenMetadataFileWriter({
    projectId,
  });
  const [draft, setDraft] = useState<ProductionChecklist>(emptyProductionChecklist);
  const [baseline, setBaseline] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const mounted = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const dirty =
    baseline !== null &&
    serializeProductionChecklist(draft) !==
      (baseline
        ? serializeProductionChecklist(
            parseProductionChecklist(baseline) ?? emptyProductionChecklist(),
          )
        : serializeProductionChecklist(emptyProductionChecklist()));
  const canClose = !dirty && (!busy || baseline === null);
  const closeIfClean = () => {
    if (canClose) close();
  };
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    let live = true;
    mounted.current = true;
    void readOptionalProjectFile(MOHEN_PRODUCTION_FILE)
      .then((raw) => {
        if (!live) return;
        const next = raw
          ? parseProductionChecklist(raw)
          : fileVersions.get(MOHEN_PRODUCTION_FILE) === null
            ? emptyProductionChecklist()
            : null;
        if (!next) {
          setError("已有清单格式无效，未覆盖原文件。");
          return;
        }
        setDraft(next);
        setBaseline(raw);
      })
      .catch(() => {
        if (live) setError("读取清单失败，请关闭后重试。");
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
      mounted.current = false;
    };
  }, [fileVersions, readOptionalProjectFile]);
  async function save() {
    if (busy || baseline === null) return;
    setBusy(true);
    setError("");
    try {
      const next = serializeProductionChecklist(draft);
      await writeProjectFile(MOHEN_PRODUCTION_FILE, next, baseline || undefined);
      if (mounted.current) {
        setBaseline(next);
        setSaved(true);
      }
    } catch {
      if (mounted.current)
        setError("保存未成功：请检查网络或其他窗口是否修改了清单。草稿仍保留，未覆盖原文件。");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="mh-production-dialog"
      aria-label="制作流程清单"
      onCancel={(event) => {
        event.preventDefault();
        closeIfClean();
      }}
    >
      <header>
        <h2>制作流程清单</h2>
        <button type="button" aria-label="关闭清单" disabled={!canClose} onClick={closeIfClean}>
          <X size={17} />
        </button>
      </header>
      <p>人工验收记录。勾选不代表软件自动检测通过，不会限制编辑、渲染或对话。</p>
      <div className="mh-production-body" aria-busy={busy}>
        {productionStages.map((stage, i) => (
          <fieldset key={stage.title} disabled={busy || baseline === null}>
            <legend>
              {i + 1}. {stage.title} ·{" "}
              {stage.items.filter(([id]) => draft.checked.includes(id)).length}/{stage.items.length}
            </legend>
            {stage.items.map(([id, label]) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={draft.checked.includes(id)}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setSaved(false);
                    setDraft((prev) => ({
                      ...prev,
                      checked: checked
                        ? [...prev.checked, id]
                        : prev.checked.filter((current) => current !== id),
                    }));
                  }}
                />
                {label}
              </label>
            ))}
          </fieldset>
        ))}
        <label className="mh-production-notes">
          验收依据与待修问题（手填）
          <textarea
            value={draft.notes}
            maxLength={4000}
            disabled={busy || baseline === null}
            placeholder="时间码、项目内文件、实测结果、尚未通过的问题…"
            onChange={(event) => {
              const notes = event.currentTarget.value;
              setSaved(false);
              setDraft((prev) => ({ ...prev, notes }));
            }}
          />
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      {saved && !dirty && <p role="status">已保存到当前工程。</p>}
      <footer>
        {dirty && (
          <button type="button" disabled={busy} onClick={close}>
            放弃本次修改
          </button>
        )}
        <button type="button" disabled={busy || !dirty} onClick={() => void save()}>
          {busy ? "处理中…" : "保存清单"}
        </button>
        <button type="button" disabled={!canClose} onClick={closeIfClean}>
          关闭
        </button>
      </footer>
    </dialog>
  );
}

import { createElement, useEffect, useSyncExternalStore } from "react";
import { useFileManagerContextOptional } from "../contexts/FileManagerContext";
import { useProjectFileWriter } from "../hooks/useProjectFileWriter";
import { StudioFileConflictError } from "../utils/studioSaveDiagnostics";
import {
  MOHEN_EVENT,
  markMohenWorkspaceSynced,
  parseMohenWorkspace,
  readMohenWorkspace,
  readMohenWorkspaceMeta,
  readStoredMohenWorkspace,
  serializeMohenWorkspace,
  writeMohenWorkspace,
  type MohenWorkspace,
  type MohenWorkspaceMeta,
} from "./mohenReferences";

export const MOHEN_WORKSPACE_FILE = "mohen-workspace.json";
type SyncStatus = "loading" | "saving" | "saved" | "local" | "conflict";
const statuses = new Map<string, SyncStatus>();
const listeners = new Set<() => void>();
function setStatus(project: string, status: SyncStatus) {
  if (statuses.get(project) === status) return;
  statuses.set(project, status);
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function useMohenWorkspaceStatus(project: string): SyncStatus {
  return useSyncExternalStore(
    subscribe,
    () => statuses.get(project) ?? "loading",
    () => "loading",
  );
}

// Refuse ambiguous changes. The browser cache is retained, and the file writer's
// conditional ETag prevents a second tab overwriting a newer project on disk.
export function chooseMohenWorkspace(
  local: MohenWorkspace | null,
  meta: MohenWorkspaceMeta,
  raw: string,
  version: string | null,
): "load" | "save" | "conflict" {
  if (!raw) {
    if (version !== null) return "conflict"; // An existing but empty file is not valid JSON.
    if (meta.baseVersion) return "conflict"; // Existing project sidecar was externally removed.
    return "save";
  }
  const disk = parseMohenWorkspace(raw);
  if (!disk) return "conflict";
  if (!local || serializeMohenWorkspace(local) === serializeMohenWorkspace(disk)) return "load";
  if (meta.dirty) return meta.baseVersion === version ? "save" : "conflict";
  // A legacy local-only conversation may contain unsent work; don't silently replace it.
  if (meta.baseVersion === undefined) return "conflict";
  return "load";
}

const activeWrites = new Map<string, Promise<void>>();
export function MohenWorkspacePersistence({ projectId }: { projectId: string }) {
  // The native EditorShell can be embedded without a project file manager.
  // In that host, the MoHen chat is unavailable and must not start file I/O.
  const fileManager = useFileManagerContextOptional();
  return fileManager ? createElement(MohenWorkspacePersistenceActive, { projectId }) : null;
}

function MohenWorkspacePersistenceActive({ projectId }: { projectId: string }) {
  const { readOptionalProjectFile, writeProjectFile, fileVersions } = useProjectFileWriter({
    projectId,
  });
  useEffect(() => {
    let disposed = false;
    let initialized = false;
    let blocked = false;
    let previous = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    function publish(status: SyncStatus) {
      if (!disposed) setStatus(projectId, status);
    }
    function flush() {
      if (!initialized || blocked) return;
      if (activeWrites.has(projectId)) {
        // The in-flight save will drain the latest local snapshot on completion.
        return;
      }
      const run = async () => {
        while (!blocked) {
          const snapshot = serializeMohenWorkspace(readMohenWorkspace(projectId));
          if (previous === snapshot) {
            markMohenWorkspaceSynced(
              projectId,
              snapshot,
              fileVersions.get(MOHEN_WORKSPACE_FILE) ?? null,
            );
            publish("saved");
            return;
          }
          publish("saving");
          try {
            await writeProjectFile(
              MOHEN_WORKSPACE_FILE,
              snapshot,
              fileVersions.get(MOHEN_WORKSPACE_FILE) === null ? undefined : previous,
            );
            previous = snapshot;
            markMohenWorkspaceSynced(
              projectId,
              snapshot,
              fileVersions.get(MOHEN_WORKSPACE_FILE) ?? null,
            );
          } catch (error) {
            blocked = error instanceof StudioFileConflictError;
            publish(blocked ? "conflict" : "local");
            return;
          }
        }
      };
      const job = run().finally(() => {
        if (activeWrites.get(projectId) === job) activeWrites.delete(projectId);
      });
      activeWrites.set(projectId, job);
    }
    function changed(event: Event) {
      const detail = (event as CustomEvent<{ project?: string; origin?: string }>).detail;
      if (detail?.project !== projectId || detail.origin === "disk" || blocked) return;
      publish("saving");
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, 350);
    }
    window.addEventListener(MOHEN_EVENT, changed);
    publish("loading");
    void (async () => {
      try {
        await activeWrites.get(projectId);
        if (disposed) return;
        previous = await readOptionalProjectFile(MOHEN_WORKSPACE_FILE);
        if (disposed) return;
        const version = fileVersions.get(MOHEN_WORKSPACE_FILE) ?? null;
        const action = chooseMohenWorkspace(
          readStoredMohenWorkspace(projectId),
          readMohenWorkspaceMeta(projectId),
          previous,
          version,
        );
        if (action === "conflict") {
          blocked = true;
          publish("conflict");
          return;
        }
        initialized = true;
        if (action === "load") {
          const disk = parseMohenWorkspace(previous)!;
          if (!writeMohenWorkspace(projectId, disk, "disk")) {
            publish("local");
            return;
          }
          markMohenWorkspaceSynced(projectId, serializeMohenWorkspace(disk), version);
          publish("saved");
        } else if (readStoredMohenWorkspace(projectId)) {
          flush();
        } else {
          publish("saved");
        }
      } catch {
        publish("local");
      }
    })();
    return () => {
      disposed = true;
      window.removeEventListener(MOHEN_EVENT, changed);
      if (timer) clearTimeout(timer);
      flush();
    };
  }, [projectId, fileVersions, readOptionalProjectFile, writeProjectFile]);
  return null;
}

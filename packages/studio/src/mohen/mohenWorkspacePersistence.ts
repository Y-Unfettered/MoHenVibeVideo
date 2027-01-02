import { createElement, useEffect, useSyncExternalStore } from "react";
import { useFileManagerContextOptional } from "../contexts/FileManagerContext";
import { useMohenWorkspaceFileWriter } from "../hooks/useProjectFileWriter";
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

import { MOHEN_WORKSPACE_FILE } from "./mohenWorkspaceFile";
export { MOHEN_WORKSPACE_FILE } from "./mohenWorkspaceFile";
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

// A stale viewer may have recorded the same durable Agent reply using a
// smaller event payload. Adopt remote only when all local data is represented.
function contained(local: unknown, remote: unknown): boolean {
  if (Object.is(local, remote)) return true;
  if (Array.isArray(local))
    return (
      Array.isArray(remote) &&
      local.length === remote.length &&
      local.every((value, index) => contained(value, remote[index]))
    );
  if (local && remote && typeof local === "object" && typeof remote === "object") {
    return Object.entries(local).every(([key, value]) =>
      contained(value, (remote as Record<string, unknown>)[key]),
    );
  }
  return false;
}
export function isStaleWorkspaceView(local: MohenWorkspace, remote: MohenWorkspace): boolean {
  return local.chats.every((chat) => {
    const disk = remote.chats.find((item) => item.id === chat.id);
    if (
      !disk ||
      chat.name !== disk.name ||
      (chat.draft ?? "") !== (disk.draft ?? "") ||
      !contained(chat.pending, disk.pending) ||
      !contained(chat.pendingAssets ?? [], disk.pendingAssets ?? [])
    )
      return false;
    let last = -1;
    return chat.messages.every((message) => {
      const index = disk.messages.findIndex(
        (item, i) => i > last && item.id === message.id && contained(message, item),
      );
      if (index < 0) return false;
      last = index;
      return true;
    });
  });
}
const RECOVER_WORKSPACE_EVENT = "mohen:recover-workspace";
const backupPointer = (project: string) =>
  "mohen.workspace.recovery.latest." + encodeURIComponent(project);
export function requestMohenWorkspaceRecovery(project: string) {
  window.dispatchEvent(new CustomEvent(RECOVER_WORKSPACE_EVENT, { detail: { project } }));
}
export function readMohenWorkspaceRecoveryBackup(project: string): string | null {
  try {
    const key = localStorage.getItem(backupPointer(project));
    return key ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}
function preserveRecoveryBackup(project: string, workspace: MohenWorkspace): boolean {
  try {
    const raw = serializeMohenWorkspace(workspace);
    const key = backupPointer(project) + "." + Date.now() + "." + Math.random();
    localStorage.setItem(key, raw);
    if (localStorage.getItem(key) !== raw) return false;
    localStorage.setItem(backupPointer(project), key);
    return readMohenWorkspaceRecoveryBackup(project) === raw;
  } catch {
    return false;
  }
}
const activeWrites = new Map<string, Promise<void>>();
export function MohenWorkspacePersistence({ projectId }: { projectId: string }) {
  // The native EditorShell can be embedded without a project file manager.
  // In that host, the MoHen chat is unavailable and must not start file I/O.
  const fileManager = useFileManagerContextOptional();
  return fileManager ? createElement(MohenWorkspacePersistenceActive, { projectId }) : null;
}

function MohenWorkspacePersistenceActive({ projectId }: { projectId: string }) {
  const { readWorkspace, writeWorkspace, fileVersions } = useMohenWorkspaceFileWriter({
    projectId,
  });
  useEffect(() => {
    let disposed = false;
    let initialized = false;
    let blocked = false;
    let previous = "";
    let refreshing = false;
    let refreshTimer: ReturnType<typeof setInterval> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function publish(status: SyncStatus) {
      if (!disposed) setStatus(projectId, status);
    }
    function flush() {
      if (!initialized || blocked || refreshing) return;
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
            await writeWorkspace(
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
    // Poll the sidecar, not the composition. Browser and desktop use
    // distinct localStorage origins and cannot rely on local events.
    async function refreshRemote(recover = false) {
      if (disposed || !initialized || activeWrites.has(projectId)) return;
      if (refreshing) {
        if (recover)
          window.setTimeout(() => {
            if (!disposed) void refreshRemote(true);
          }, 250);
        return;
      }
      refreshing = true;
      try {
        const raw = await readWorkspace();
        if (disposed) return;
        const version = fileVersions.get(MOHEN_WORKSPACE_FILE) ?? null;
        const disk = parseMohenWorkspace(raw);
        if (!disk) {
          if (raw || version !== null || previous) {
            blocked = true;
            publish("conflict");
          }
          return;
        }
        const local = readStoredMohenWorkspace(projectId);
        const meta = readMohenWorkspaceMeta(projectId);
        if (raw === previous && !blocked && !recover) return;
        if (recover) {
          // Explicit recovery is read-only for the project. Verify the local
          // backup before replacing the viewer, and keep it exportable.
          if (!blocked || !local || !preserveRecoveryBackup(projectId, local)) {
            publish("conflict");
            return;
          }
        }
        // Preserve genuine unsent or incompatible changes, with ETags.
        if (
          !recover &&
          local &&
          (meta.dirty || meta.baseVersion === undefined) &&
          !isStaleWorkspaceView(local, disk)
        ) {
          blocked = true;
          publish("conflict");
          return;
        }
        if (!writeMohenWorkspace(projectId, disk, "disk")) {
          publish("local");
          return;
        }
        previous = raw;
        blocked = false;
        markMohenWorkspaceSynced(projectId, serializeMohenWorkspace(disk), version);
        publish("saved");
      } catch {
        // A missed refresh must not destroy a valid local copy.
      } finally {
        refreshing = false;
        if (!disposed && !blocked && readMohenWorkspaceMeta(projectId).dirty) flush();
      }
    }
    function changed(event: Event) {
      const detail = (event as CustomEvent<{ project?: string; origin?: string }>).detail;
      if (detail?.project !== projectId || detail.origin === "disk" || blocked) return;
      publish("saving");
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, 350);
    }
    function recoverWorkspace(event: Event) {
      const detail = (event as CustomEvent<{ project?: string }>).detail;
      if (detail?.project === projectId && blocked) void refreshRemote(true);
    }
    window.addEventListener(RECOVER_WORKSPACE_EVENT, recoverWorkspace);
    window.addEventListener(MOHEN_EVENT, changed);
    publish("loading");
    void (async () => {
      try {
        await activeWrites.get(projectId);
        if (disposed) return;
        previous = await readWorkspace();
        if (disposed) return;
        const version = fileVersions.get(MOHEN_WORKSPACE_FILE) ?? null;
        const action = chooseMohenWorkspace(
          readStoredMohenWorkspace(projectId),
          readMohenWorkspaceMeta(projectId),
          previous,
          version,
        );
        initialized = true;
        refreshTimer = setInterval(() => void refreshRemote(), 2000);
        if (action === "conflict") {
          const disk = parseMohenWorkspace(previous);
          const local = readStoredMohenWorkspace(projectId);
          if (!disk || !local || !isStaleWorkspaceView(local, disk)) {
            blocked = true;
            publish("conflict");
            return;
          }
          if (!writeMohenWorkspace(projectId, disk, "disk")) {
            publish("local");
            return;
          }
          markMohenWorkspaceSynced(projectId, serializeMohenWorkspace(disk), version);
          publish("saved");
          return;
        }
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
      window.removeEventListener(RECOVER_WORKSPACE_EVENT, recoverWorkspace);
      if (timer) clearTimeout(timer);
      if (refreshTimer) clearInterval(refreshTimer);
      flush();
    };
  }, [projectId, fileVersions, readWorkspace, writeWorkspace]);
  return null;
}

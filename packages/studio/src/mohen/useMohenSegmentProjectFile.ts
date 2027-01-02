import { useMemo } from "react";
import { useMohenMetadataFileWriter } from "../hooks/useProjectFileWriter";
import { MOHEN_SEGMENTS_FILE } from "./mohenWorkspaceFile";
import {
  parseSegmentProjectMetadata,
  serializeSegmentProjectMetadata,
  type SegmentDefinition,
  type SegmentProjectMetadata,
} from "./mohenSegmentProjectMetadata";

/** Same native ETag writer as chat/checklist, scoped to one project. Serializes
 * concurrent writes and stops after a failed/conflicting save, so the caller can
 * retain its draft and explicitly reload instead of overwriting another window. */
export function useMohenSegmentProjectFile(projectId: string) {
  const { readOptionalProjectFile, writeProjectFile, fileVersions } = useMohenMetadataFileWriter({
    projectId,
  });
  return useMemo(() => {
    let pending: Promise<unknown> = Promise.resolve();
    let baseline: string | undefined;
    let ready = false;
    function queue<T>(task: () => Promise<T>): Promise<T> {
      const next = pending.catch(() => undefined).then(task);
      pending = next;
      return next;
    }
    return {
      /** null means the sidecar does not exist. Empty/corrupt existing file throws. */
      read: () =>
        queue(async (): Promise<SegmentProjectMetadata | null> => {
          ready = false;
          const raw = await readOptionalProjectFile(MOHEN_SEGMENTS_FILE);
          if (!raw && fileVersions.get(MOHEN_SEGMENTS_FILE) === null) {
            baseline = undefined;
            ready = true;
            return null;
          }
          const value = parseSegmentProjectMetadata(raw);
          if (!value) throw new Error("分段工程记录格式无效，未覆盖原文件。");
          baseline = raw;
          ready = true;
          return value;
        }),
      write: (input: {
        segments: readonly SegmentDefinition[];
        activeSegmentId: string | null;
      }) => {
        // Freeze the intent at call time: mutable caller arrays cannot change an enqueued save.
        const raw = serializeSegmentProjectMetadata(input);
        return queue(async () => {
          if (!ready) throw new Error("分段记录未读取或发生保存冲突，请重新读取后再保存。");
          if (raw === baseline) return;
          try {
            await writeProjectFile(MOHEN_SEGMENTS_FILE, raw, baseline);
            baseline = raw;
          } catch (error) {
            ready = false;
            throw error;
          }
        });
      },
    };
  }, [readOptionalProjectFile, writeProjectFile, fileVersions]);
}

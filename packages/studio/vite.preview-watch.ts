import { relative, sep } from "node:path";
import { MOHEN_WORKSPACE_FILE } from "./src/mohen/mohenWorkspaceFile";

/** The watched project that owns `filePath`, nearest root first when projects nest. */
export function previewChangeOwner(
  watchedProjects: ReadonlyMap<string, string>,
  filePath: string,
): { projectDir: string; projectId: string } | null {
  const owner = [...watchedProjects]
    .sort(([left], [right]) => right.length - left.length)
    .find(([dir]) => filePath.startsWith(dir + sep));
  return owner ? { projectDir: owner[0], projectId: owner[1] } : null;
}

/** Only the exact project-root metadata path needs a relative watcher
 * identity when no write receipt is available. Keep ordinary notification
 * paths unchanged, including a same-named nested JSON asset.
 */
export function previewChangePath(
  projectDir: string,
  filePath: string,
  relativePath = relative,
): string {
  return relativePath(projectDir, filePath) === MOHEN_WORKSPACE_FILE
    ? MOHEN_WORKSPACE_FILE
    : filePath;
}

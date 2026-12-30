import { studioFileRevision, studioWriteHeaders } from "../utils/studioFileVersion";
import { studioApiFetch } from "../utils/studioApiFetch";
import { heldFileWordsOf, withStatus } from "../utils/studioSaveDiagnostics";

export class GsapPreviewConvergenceError extends Error {}
export class GsapOwnershipProtocolError extends GsapPreviewConvergenceError {}

/** Verify rollback ownership support before any GSAP mutation can land. */
export async function requireGsapOwnershipProtocol(projectId: string): Promise<void> {
  const response = await studioApiFetch(
    `/api/projects/${encodeURIComponent(projectId)}/gsap-mutation-capabilities`,
  );
  if (!response.ok) {
    throw new GsapOwnershipProtocolError("服务器不支持带所有权校验的 GSAP 变更");
  }
  const body = await response.json().catch(() => null);
  if (!isRecord(body) || body.atomicOwnershipPairs !== true) {
    throw new GsapOwnershipProtocolError("GSAP 变更能力响应无效");
  }
}

/** Atomically restore one GSAP mutation only while its exact output still owns
 * the file. The server performs compare + write synchronously, eliminating the
 * client GET→PUT window that could overwrite a successor edit. */
export async function rollbackOwnedMutation(
  projectId: string,
  targetPath: string,
  expected: string,
  restore: string,
): Promise<"restored" | "conflict"> {
  if (targetPath.includes("\0") || targetPath.includes("..")) {
    throw new Error(`路径不安全：${targetPath}`);
  }
  const response = await studioApiFetch(
    `/api/projects/${encodeURIComponent(projectId)}/gsap-mutation-rollback/${encodeURIComponent(targetPath)}`,
    {
      method: "POST",
      // Deliberately unclaimed: a rollback runs because a mutation did not
      // converge, so let the restored file reload the preview.
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expected, restore }),
    },
  );
  if (!response.ok) {
    throw new Error(
      (await heldFileWordsOf(response, targetPath)) ??
        withStatus(`恢复 ${targetPath} 失败`, response),
    );
  }
  const result = (await response.json()) as { restored?: unknown; conflict?: unknown };
  if (result.restored === true && result.conflict === false) return "restored";
  if (result.restored === false && result.conflict === true) return "conflict";
  throw new Error(`${targetPath} 的恢复响应无效`);
}

/** The server's GSAP-mutation response. `scriptText` is the rewritten root script for a soft
 * reload, null when none came back: the caller then full-reloads when `mutated`, or rebinds
 * the runtime timing in place when nothing was rewritten (see syncTimingEditPreview). */
export type GsapMutationStatus = {
  mutated: boolean;
  scriptText: string | null;
  /** Atomic whole-file ownership pair returned by the mutation endpoint. */
  before?: string;
  after?: string;
  revision?: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readMutationStatus(value: unknown): GsapMutationStatus {
  if (
    !isRecord(value) ||
    typeof value.mutated !== "boolean" ||
    typeof value.before !== "string" ||
    typeof value.after !== "string" ||
    value.mutated !== (value.before !== value.after) ||
    ("changed" in value && value.changed !== value.mutated)
  ) {
    throw new GsapOwnershipProtocolError("带所有权校验的 GSAP 变更响应无效");
  }
  return {
    mutated: value.mutated,
    scriptText: typeof value.scriptText === "string" ? value.scriptText : null,
    before: value.before,
    after: value.after,
  };
}

function readMutationError(value: unknown, fallback: string): string {
  if (isRecord(value) && typeof value.error === "string") return value.error;
  return fallback;
}

type GsapMutationRoute = "gsap-mutations" | "gsap-mutations-batch";

export function requestGsapMutation(
  projectId: string,
  route: GsapMutationRoute,
  filePath: string,
  body: unknown,
): Promise<Response> {
  return studioApiFetch(
    `/api/projects/${encodeURIComponent(projectId)}/${route}/${encodeURIComponent(filePath)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...studioWriteHeaders() },
      body: JSON.stringify(body),
    },
  );
}

async function postOwnedGsapMutation(
  route: GsapMutationRoute,
  projectId: string,
  filePath: string,
  body: Record<string, unknown>,
  fallback: string,
): Promise<GsapMutationStatus> {
  let response: Response;
  let revision: number;
  try {
    const pending = requestGsapMutation(projectId, route, filePath, body);
    revision = studioFileRevision();
    response = await pending;
  } catch (error) {
    throw new GsapPreviewConvergenceError(`${fallback}：变更结果未知`, {
      cause: error,
    });
  }
  const held = response.ok ? null : await heldFileWordsOf(response, filePath);
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new GsapPreviewConvergenceError(
      held ?? withStatus(readMutationError(payload, fallback), response),
    );
  }
  return { ...readMutationStatus(payload), revision };
}

export function postGsapMutation(
  projectId: string,
  filePath: string,
  mutation: Record<string, unknown>,
  fallback: string,
): Promise<GsapMutationStatus> {
  return postOwnedGsapMutation("gsap-mutations", projectId, filePath, mutation, fallback);
}

/** Every mutation in one request: the file is parsed and written once, with one ownership pair. */
export function postGsapMutations(
  projectId: string,
  filePath: string,
  mutations: readonly Record<string, unknown>[],
  fallback: string,
): Promise<GsapMutationStatus> {
  return postOwnedGsapMutation(
    "gsap-mutations-batch",
    projectId,
    filePath,
    { mutations },
    fallback,
  );
}

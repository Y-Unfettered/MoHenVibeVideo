import { studioApiFetch } from "../utils/studioApiFetch";

const headers = { "x-mohen-project-transfer": "1" };
async function check(response: Response) {
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(typeof result?.error === "string" ? result.error : "工程迁移失败。");
  }
  return response;
}
export async function downloadProjectPackage(id: string) {
  const response = await check(
    await studioApiFetch(`/api/mohen/project-transfer/${encodeURIComponent(id)}/export`, {
      method: "POST",
      headers,
    }),
  );
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = id.replace(/[<>:"/\\|?*]/g, "_") + ".mohen-project";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  const header = response.headers.get("x-mohen-project-excluded-count");
  const count = header === null ? null : Number(header);
  const historyHeader = response.headers.get("x-mohen-project-history-count");
  const historyCount = historyHeader === null ? null : Number(historyHeader);
  return {
    excludedCount: count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null,
    historyCount:
      historyCount !== null && Number.isSafeInteger(historyCount) && historyCount >= 0
        ? historyCount
        : undefined,
  };
}
export async function importProjectPackage(
  file: File,
): Promise<{ id: string; fileCount: number; historyCount?: number }> {
  if (file.size > 128 * 1024 * 1024) throw new Error("工程包超过 128 MiB。");
  const response = await check(
    await studioApiFetch("/api/mohen/project-transfer/import", {
      method: "POST",
      headers: { ...headers, "content-type": "application/octet-stream" },
      body: file,
    }),
  );
  const result = await response.json();
  if (!result || typeof result.id !== "string" || !Number.isSafeInteger(result.fileCount))
    throw new Error("工程导入响应异常，请刷新项目列表。");
  return result;
}

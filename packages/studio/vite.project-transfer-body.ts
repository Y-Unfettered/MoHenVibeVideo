import type { IncomingMessage } from "node:http";
import { PROJECT_PACKAGE_LIMIT } from "../studio-server/src/helpers/mohenProjectTransfer";

export class ProjectTransferTooLarge extends Error {}

export function isProjectTransferPath(path: string): boolean {
  try {
    return decodeURIComponent(path).startsWith("/mohen/project-transfer/");
  } catch {
    return false;
  }
}

/** Vite normally buffers before handing the request to Hono. Bound this
 * particular binary upload at ingress as well, including chunked requests.
 * Drain the remaining socket bytes without retaining them on rejection. */
export function readProjectTransferBody(
  req: IncomingMessage,
  limit = PROJECT_PACKAGE_LIMIT,
): Promise<Buffer<ArrayBuffer>> {
  const length = req.headers["content-length"];
  if (length && (!/^\d+$/.test(length) || Number(length) > limit)) {
    req.once("error", () => {});
    req.resume();
    return Promise.reject(new ProjectTransferTooLarge());
  }
  return new Promise((complete, reject) => {
    const parts: Uint8Array[] = [];
    let size = 0;
    function detach() {
      req.off("data", data);
      req.off("end", end);
      req.off("error", error);
      req.off("aborted", aborted);
    }
    function error(reason: unknown) {
      detach();
      reject(reason);
    }
    function aborted() {
      error(new Error("Upload aborted"));
    }
    function end() {
      detach();
      complete(Buffer.concat(parts, size));
    }
    function data(chunk: Buffer | string) {
      const count = typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.byteLength;
      if (size + count > limit || parts.length >= 65536) {
        detach();
        parts.length = 0;
        req.once("error", () => {});
        req.resume();
        reject(new ProjectTransferTooLarge());
        return;
      }
      size += count;
      parts.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    }
    req.on("data", data);
    req.once("end", end);
    req.once("error", error);
    req.once("aborted", aborted);
  });
}

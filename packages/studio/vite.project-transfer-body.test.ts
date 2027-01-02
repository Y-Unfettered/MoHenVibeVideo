// @vitest-environment node
import { Readable } from "node:stream";
import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import {
  isProjectTransferPath,
  ProjectTransferTooLarge,
  readProjectTransferBody,
} from "./vite.project-transfer-body";
function request(chunks: Buffer[], headers: Record<string, string> = {}) {
  return Object.assign(Readable.from(chunks), { headers }) as unknown as IncomingMessage;
}
describe("project package Vite ingress", () => {
  it("recognizes encoded transfer paths while leaving unrelated malformed paths alone", () => {
    expect(isProjectTransferPath("/%6dohen/project-transfer/%69mport")).toBe(true);
    expect(isProjectTransferPath("/projects/demo/preview/index.html")).toBe(false);
    expect(isProjectTransferPath("/%ZZ")).toBe(false);
  });
  it("preserves binary bytes at the exact limit", async () => {
    const bytes = Buffer.from([0, 255, 21, 255]);
    expect(
      await readProjectTransferBody(
        request([bytes.subarray(0, 2), bytes.subarray(2)], { "content-length": "4" }),
        4,
      ),
    ).toEqual(bytes);
  });
  it("rejects oversized declared length before buffering", async () => {
    await expect(
      readProjectTransferBody(request([], { "content-length": "5" }), 4),
    ).rejects.toBeInstanceOf(ProjectTransferTooLarge);
  });
  it("rejects oversized chunked bodies as soon as limit is exceeded", async () => {
    await expect(
      readProjectTransferBody(request([Buffer.alloc(3), Buffer.alloc(3)]), 4),
    ).rejects.toBeInstanceOf(ProjectTransferTooLarge);
  });
});

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import type { AgentModelCatalog } from "./mohenCodexModels.js";

export const SENSENOVA_MODEL = "sensenova-6.8-flash-lite";
const ORIGIN = "https://token.sensenova.cn/v1";
export const SENSENOVA_PROXY_TOKEN = "MOHEN_SENSENOVA_PROXY_TOKEN";
const maxBody = 2_000_000;
const maxCalls = 12;
const validKey = (value: unknown): value is string =>
  typeof value === "string" && /^sk-[A-Za-z0-9_-]{8,512}$/.test(value);
const validObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export type SenseNovaConnection = {
  state: "signed-out" | "ready" | "unavailable";
  message: string;
};
const absent: SenseNovaConnection = {
  state: "signed-out",
  message: "请添加商汤 API Key；密钥只保存在本次本机工作台进程内。",
};
const unavailable = (message: string): SenseNovaConnection => ({ state: "unavailable", message });

/** Only the official origin is contacted. No credentials in returned metadata or project files. */
export function createSenseNovaProvider(fetcher: typeof fetch = fetch) {
  let key: string | undefined;
  let generation = 0;
  let connection: SenseNovaConnection = absent;
  async function connect(value: unknown) {
    const attempt = ++generation;
    key = undefined;
    if (!validKey(value)) {
      connection = unavailable("API Key 格式无效。");
      return connection;
    }
    connection = unavailable("正在验证商汤模型目录…");
    try {
      const response = await fetcher(ORIGIN + "/models", {
        headers: { Authorization: "Bearer " + value },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (generation !== attempt) return connection;
      if (!response.ok) {
        connection = unavailable(
          response.status === 401 || response.status === 403
            ? "商汤 API Key 无效或账户无权限。"
            : response.status === 429
              ? "商汤目录查询限流，请稍后重试。"
              : "商汤模型目录暂不可用。",
        );
        return connection;
      }
      const result: unknown = await response.json();
      if (generation !== attempt) return connection;
      if (
        !validObject(result) ||
        !Array.isArray(result.data) ||
        !result.data.some(
          (m) =>
            validObject(m) &&
            m.id === SENSENOVA_MODEL &&
            (m.businesses === undefined ||
              (Array.isArray(m.businesses) && m.businesses.includes("tokenplan"))),
        )
      ) {
        connection = unavailable("当前账户目录未返回 SenseNova 6.8 Flash Lite，未启用发送。");
        return connection;
      }
      key = value;
      connection = {
        state: "ready",
        message: "商汤模型目录已验证；将经本机 Codex 使用 6.8 Flash Lite，实际额度以账户为准。",
      };
      return connection;
    } catch {
      if (generation === attempt) connection = unavailable("商汤连接失败；请检查网络及密钥。");
      return connection;
    }
  }
  return {
    connect,
    disconnect() {
      generation++;
      key = undefined;
      connection = absent;
      return connection;
    },
    status: () => connection,
    catalog(): AgentModelCatalog {
      return key && connection.state === "ready"
        ? {
            source: "sensenova",
            models: [
              {
                id: SENSENOVA_MODEL,
                label: "SenseNova 6.8 Flash Lite",
                isDefault: true,
                reasoningEfforts: [],
              },
            ],
            message: "来自商汤已验证目录；仅启用官方免费档候选模型，账户额度未知。",
          }
        : { source: "unavailable", models: [], message: connection.message };
    },
    /** One ephemeral, loopback-only relay; the real cloud API key never enters Codex. */
    async relay() {
      if (!key || connection.state !== "ready") throw Error("商汤未连接。");
      const cloudKey = key;
      const token = randomBytes(32).toString("hex");
      const controller = new AbortController();
      let calls = 0;
      let closed = false;
      const server = createServer(async (req, res) => {
        const send = (status: number, message: string) => {
          if (!res.headersSent) {
            res.writeHead(status, {
              "content-type": "application/json",
              "cache-control": "no-store",
            });
            res.end(JSON.stringify({ error: { message } }));
          } else res.destroy();
        };
        if (
          closed ||
          req.method !== "POST" ||
          req.url !== "/v1/responses" ||
          req.headers.authorization !== "Bearer " + token ||
          req.headers.origin !== undefined ||
          !req.headers["content-type"]?.startsWith("application/json")
        ) {
          send(403, "该接口仅供当前 Agent 使用。");
          return;
        }
        if (++calls > maxCalls) {
          send(429, "本轮达到商汤请求次数上限。");
          return;
        }
        let size = 0;
        const parts: Buffer[] = [];
        try {
          for await (const chunk of req) {
            const part = Buffer.from(chunk);
            if ((size += part.length) > maxBody) {
              send(413, "请求过长。");
              return;
            }
            parts.push(part);
          }
          const body: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
          if (
            !validObject(body) ||
            body.model !== SENSENOVA_MODEL ||
            body.previous_response_id ||
            body.background === true ||
            (body.tools !== undefined &&
              (!Array.isArray(body.tools) ||
                body.tools.some((tool) => !validObject(tool) || tool.type !== "function")))
          ) {
            send(400, "商汤仅支持已验证模型、无状态 Responses 和本机 function 工具。");
            return;
          }
          const upstream = await fetcher(ORIGIN + "/responses", {
            method: "POST",
            redirect: "error",
            headers: { Authorization: "Bearer " + cloudKey, "content-type": "application/json" },
            body: JSON.stringify({ ...body, store: false }),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]),
          });
          if (!upstream.ok || !upstream.body) {
            send(upstream.status || 503, "商汤请求未成功，请检查账户权限、免费额度或频率。");
            return;
          }
          res.writeHead(upstream.status, {
            "content-type": upstream.headers.get("content-type") || "application/json",
            "cache-control": "no-store",
          });
          await pipeline(Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>), res);
        } catch {
          send(503, "商汤请求中断或超时。");
        }
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.off("error", reject);
          resolve();
        });
      });
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        throw Error("商汤本机代理无法启动。");
      }
      return {
        token,
        baseUrl: "http://127.0.0.1:" + address.port + "/v1",
        close() {
          if (closed) return;
          closed = true;
          controller.abort();
          server.close();
          server.closeAllConnections();
        },
      };
    },
  };
}

/** Fixed settings. No user-chosen URL or credentials on the command line. */
export function senseNovaCodexConfig(baseUrl: string): string[] {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(baseUrl)) throw Error("Invalid local relay.");
  const prefix = "model_providers.mohen_sensenova.";
  return [
    "-c",
    'model_provider="mohen_sensenova"',
    "-c",
    prefix + 'name="SenseNova"',
    "-c",
    prefix + "base_url=" + JSON.stringify(baseUrl),
    "-c",
    prefix + 'wire_api="responses"',
    "-c",
    prefix + 'env_key="' + SENSENOVA_PROXY_TOKEN + '"',
    "-c",
    prefix + "requires_openai_auth=false",
    "-c",
    prefix + "disable_response_storage=true",
    "-c",
    "shell_environment_policy.inherit=none",
    "-c",
    'shell_environment_policy.exclude=["MOHEN_SENSENOVA_PROXY_TOKEN","SENSENOVA_API_KEY","OPENAI_API_KEY","*TOKEN*","*KEY*","*PASSWORD*"]',
    "-c",
    "mcp_servers={}",
    "-c",
    'web_search="disabled"',
  ];
}

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { validModelId, type AgentModel, type AgentModelCatalog } from "./mohenCodexModels.js";

export const SENSENOVA_MODEL = "sensenova-6.8-flash-lite";
const documentedResponses: Record<string, string> = {
  "sensenova-6.8-flash-lite": "SenseNova 6.8 Flash Lite",
  "sensenova-6.9-flash": "SenseNova 6.9 Flash",
  "deepseek-flash": "DeepSeek V4.1 Flash",
};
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
  let discovered: AgentModel[] = [];
  async function connect(value: unknown) {
    const attempt = ++generation;
    key = undefined;
    discovered = [];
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
      if (!validObject(result) || !Array.isArray(result.data)) {
        connection = unavailable("商汤模型目录返回格式异常。");
        return connection;
      }
      const unique = new Map<string, AgentModel>();
      for (const raw of result.data) {
        if (!validObject(raw) || !validModelId(raw.id) || unique.has(raw.id)) continue;
        const id = raw.id;
        const businesses = Array.isArray(raw.businesses)
          ? raw.businesses.filter((v): v is string => typeof v === "string")
          : [];
        const tokenPlan = businesses.length === 0 || businesses.includes("tokenplan");
        const supported = Object.hasOwn(documentedResponses, id);
        const selectable = supported && tokenPlan;
        unique.set(id, {
          id,
          label: documentedResponses[id] ?? id,
          isDefault: selectable && id === SENSENOVA_MODEL,
          reasoningEfforts: [],
          selectable,
          note: !supported
            ? "真实目录 · 尚未验证 Responses Agent 兼容"
            : !tokenPlan
              ? "仅按量计费 · 不启用"
              : id === SENSENOVA_MODEL
                ? "免费档候选 · 以账户为准"
                : "支持 Responses · 请核对套餐是否包含",
        });
      }
      discovered = [...unique.values()];
      key = value;
      connection = discovered.some((m) => m.selectable)
        ? {
            state: "ready",
            message: `商汤真实目录已验证：${discovered.length} 个模型，${discovered.filter((m) => m.selectable).length} 个支持 Responses 且可选。实际套餐额度以账户为准。`,
          }
        : unavailable("已读取商汤目录，但没有兼容 Responses 的订阅模型。");
      return connection;
    } catch {
      if (generation === attempt) connection = unavailable("商汤连接失败；请检查网络及密钥。");
      return connection;
    }
  }
  return {
    connect,
    refresh() {
      return key ? connect(key) : Promise.resolve(connection);
    },
    disconnect() {
      generation++;
      key = undefined;
      discovered = [];
      connection = absent;
      return connection;
    },
    status: () => connection,
    catalog(): AgentModelCatalog {
      return key
        ? {
            source: "sensenova",
            models: discovered.map((m) => ({ ...m, reasoningEfforts: [] })),
            message:
              "来自商汤实际模型目录，兼容 Responses 的订阅型号可选；目录不等于账户免费额度。",
          }
        : { source: "unavailable", models: [], message: connection.message };
    },
    resolveModel(requested?: string): string | undefined {
      const selected = requested || discovered.find((m) => m.isDefault)?.id;
      return selected && discovered.some((m) => m.id === selected && m.selectable)
        ? selected
        : undefined;
    },
    /** One ephemeral, loopback-only relay; the real cloud API key never enters Codex. */
    async relay(model = SENSENOVA_MODEL) {
      if (
        !key ||
        connection.state !== "ready" ||
        !discovered.some((m) => m.id === model && m.selectable)
      )
        throw Error("商汤模型未验证。");
      const cloudKey = key;
      const token = randomBytes(32).toString("hex");
      const controller = new AbortController();
      let calls = 0;
      let closed = false;
      let accepted = 0;
      let issue: string | undefined;
      const server = createServer(async (req, res) => {
        const send = (status: number, message: string) => {
          issue = message;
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
          if (!validObject(body)) {
            send(400, "商汤请求格式错误。");
            return;
          }
          if (body.model !== model) {
            send(400, "商汤请求模型与本轮已选模型不一致。");
            return;
          }
          if (body.previous_response_id || body.background === true) {
            send(400, "商汤 Responses 不支持服务端历史续写或后台任务；请新建一轮。");
            return;
          }
          // SenseNova supports only function tools. Codex may advertise additional
          // built-in/custom tools that cannot be called by this provider. Remove
          // only their declarations, never execute or translate their arguments.
          let tools: Record<string, unknown>[] | undefined;
          if (body.tools !== undefined) {
            if (!Array.isArray(body.tools)) {
              send(400, "商汤工具声明格式错误。");
              return;
            }
            tools = body.tools.filter(
              (tool): tool is Record<string, unknown> =>
                validObject(tool) && tool.type === "function",
            );
            const choice = body.tool_choice;
            if (
              validObject(choice) &&
              (choice.type !== "function" || !tools.some((t) => t.name === choice.name))
            ) {
              send(400, "当前任务强制选择了商汤不支持的工具。");
              return;
            }
            if (choice === "required" && tools.length === 0) {
              send(400, "当前任务没有商汤可调用的 function 工具。");
              return;
            }
          }
          const forwarded: Record<string, unknown> = {
            ...body,
            store: false,
            ...(tools ? { tools } : {}),
          };
          // The service does not support encrypted reasoning-state storage;
          // strip this request-only include field, never expose reasoning text.
          delete forwarded.previous_response_id;
          delete forwarded.background;
          if (Array.isArray(forwarded.include)) {
            const include = forwarded.include.filter((v) => v !== "reasoning.encrypted_content");
            if (include.length) forwarded.include = include;
            else delete forwarded.include;
          }
          const upstream = await fetcher(ORIGIN + "/responses", {
            method: "POST",
            redirect: "error",
            headers: { Authorization: "Bearer " + cloudKey, "content-type": "application/json" },
            body: JSON.stringify(forwarded),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]),
          });
          if (!upstream.ok || !upstream.body) {
            const status = upstream.status || 503;
            const explanation =
              status === 401 || status === 403
                ? "密钥/模型权限被拒绝"
                : status === 429
                  ? "额度或请求频率受限"
                  : status === 400
                    ? "模型或 Responses 参数不兼容"
                    : status === 404
                      ? "模型或接口不存在"
                      : "服务暂不可用";
            send(status, `商汤 HTTP ${status}：${explanation}。`);
            return;
          }
          accepted++;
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
        diagnostic: () =>
          issue ??
          (accepted
            ? "商汤已返回响应，但本机 Codex 未正常完成协议处理。"
            : calls
              ? "商汤请求未完成，请检查网络。"
              : "本机 Codex 尚未向商汤代理发起请求，请检查 CLI 启动/沙盒配置。"),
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

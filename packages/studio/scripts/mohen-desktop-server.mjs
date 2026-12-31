// Invoked only as the Electron-owned Bun child. The same Vite config and
// adapters as browser Studio, with a strict, stable loopback desktop port.
import { createServer } from "vite";
import { STUDIO_HOST, STUDIO_ORIGIN, STUDIO_PORT } from "../../../tools/mohen-desktop/policy.mjs";
import { fileURLToPath } from "node:url";

if (!process.connected || !process.send) {
  console.error("请从 bun run studio:desktop 启动桌面工作台。");
  process.exit(1);
}

let server;
let stopping = false;
let startupFinished = false;
let closeStarted = false;
async function closeServer() {
  if (!startupFinished || closeStarted) return;
  closeStarted = true;
  try {
    await server?.close();
  } catch (error) {
    console.error("[MoHen Desktop] 工作台关闭失败：", error);
    process.exitCode = 1;
  } finally {
    if (process.connected) process.disconnect();
  }
}
function requestStop() {
  stopping = true;
  void closeServer();
}
process.once("disconnect", requestStop);
process.once("SIGINT", requestStop);
process.once("SIGTERM", requestStop);
try {
  server = await createServer({
    configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
    root: fileURLToPath(new URL("../", import.meta.url)),
    server: {
      host: STUDIO_HOST,
      port: STUDIO_PORT,
      strictPort: true,
      open: false,
    },
  });
  if (!stopping) await server.listen();
  const address = server.httpServer?.address();
  if (
    !stopping &&
    (!address ||
      typeof address === "string" ||
      address.address !== STUDIO_HOST ||
      address.port !== STUDIO_PORT)
  ) {
    throw new Error("桌面工作台未监听预期的本机端口。");
  }
  startupFinished = true;
  if (stopping) await closeServer();
  else {
    process.send({ type: "ready", origin: STUDIO_ORIGIN });
    console.log(`[MoHen Desktop] ${STUDIO_ORIGIN}`);
  }
} catch (error) {
  startupFinished = true;
  process.exitCode = 1;
  console.error("[MoHen Desktop] 启动失败：", error);
  if (process.connected) {
    const occupied =
      error?.code === "EADDRINUSE" || /port 5191 is already in use/i.test(String(error));
    await new Promise((resolve) =>
      process.send(
        { type: "startup-error", message: occupied ? "port-in-use" : "startup-failed" },
        resolve,
      ),
    );
  }
  await closeServer();
}

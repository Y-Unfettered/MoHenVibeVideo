const { contextBridge, ipcRenderer } = require("electron");

// No generic invoke, arbitrary destinations, file paths, sources, or Node API.
contextBridge.exposeInMainWorld(
  "mohenWorkbenchRecording",
  Object.freeze({
    start: () => ipcRenderer.invoke("mohen:recording:start"),
    nextFrame: (token) =>
      typeof token === "string" && token.length === 36
        ? ipcRenderer.invoke("mohen:recording:next-frame", token)
        : Promise.resolve({ status: "denied" }),
    stop: (token) =>
      typeof token === "string" && token.length === 36
        ? ipcRenderer.invoke("mohen:recording:stop", token)
        : Promise.resolve({ status: "denied" }),
  }),
);

// Fixed desktop permission bridge; never expose a generic IPC or shell API.
contextBridge.exposeInMainWorld(
  "mohenDesktopAgentAccess",
  Object.freeze({
    authorizeFull: (projectId, chatId) =>
      ipcRenderer.invoke("mohen:agent:authorize-full", projectId, chatId),
    revokeFull: () => ipcRenderer.invoke("mohen:agent:revoke-full"),
  }),
);

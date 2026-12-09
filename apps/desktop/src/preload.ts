import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { Desktop } from "../../../packages/wire/src/index.ts";

// Type only: the preload stays a tiny file, and the compiler checks it against the contract.
const desktop: Desktop = {
  pickFolder: () => ipcRenderer.invoke("pickFolder"),
  pickFiles: () => ipcRenderer.invoke("pickFiles"),
  pathOf: (file) => webUtils.getPathForFile(file) || undefined,
  showInFolder: (dir) => ipcRenderer.invoke("showInFolder", dir),
};

contextBridge.exposeInMainWorld("mockingbirdDesktop", desktop);

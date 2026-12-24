// Preload tối thiểu: chỉ expose startDrag cho kéo file Hộp thư ra app Windows khác.
// Không expose Node/IPC tổng quát; main process validate đường dẫn trước khi kéo.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("airbridgeDesktop", {
  startDrag: (filePath: string): void => {
    if (typeof filePath === "string" && filePath.length > 0 && filePath.length < 4096) {
      ipcRenderer.send("airbridge:start-drag", filePath);
    }
  },
});

// AirBridge Desktop — Electron System Tray cho Windows.
// Khởi động server AirBridge (cổng 8765) như tiến trình con, Tray để mở UI desktop,
// mở thư mục nhận, xem trạng thái và thoát. Không crash khi headless/CI:
// chỉ typecheck/build trên Linux, không chạy GUI trong CI.
import { app, dialog, Menu, nativeImage, shell, Tray } from "electron";
import { fork, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const parsedPort = Number(process.env.AIRBRIDGE_PORT ?? 8765);
const PORT =
  Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 8765;
const DESKTOP_URL = `http://localhost:${PORT}/desktop`;

let tray: Tray | null = null;
let serverProc: ChildProcess | null = null;
let statusLabel = "Trạng thái: đang khởi động…";

interface RuntimePaths {
  serverEntry: string;
  webDist: string;
  dataDir: string;
  downloadDir: string;
  iconPath: string;
}

function resolvePaths(): RuntimePaths {
  const packaged = app.isPackaged;
  // Đóng gói: extraResources/airbridge/{server,web}. Dev: đường dẫn trong monorepo.
  const base = packaged
    ? path.join(process.resourcesPath, "airbridge")
    : path.resolve(__dirname, "..", "..");
  return {
    serverEntry: packaged
      ? path.join(base, "server", "dist", "index.js")
      : path.join(base, "server", "dist", "index.js"),
    webDist: path.join(base, "web", "dist"),
    dataDir: process.env.AIRBRIDGE_DATA_DIR ?? path.join(app.getPath("userData"), "data"),
    downloadDir:
      process.env.AIRBRIDGE_DOWNLOAD_DIR ?? path.join(os.homedir(), "Downloads", "AirBridge"),
    iconPath: packaged
      ? path.join(process.resourcesPath, "assets", "icon.png")
      : path.resolve(__dirname, "..", "assets", "icon.png"),
  };
}

function startServer(paths: RuntimePaths): void {
  if (!fs.existsSync(paths.serverEntry)) {
    statusLabel = "Trạng thái: chưa build server (chạy pnpm build)";
    return;
  }
  fs.mkdirSync(paths.dataDir, { recursive: true });
  fs.mkdirSync(paths.downloadDir, { recursive: true });
  serverProc = fork(paths.serverEntry, [], {
    // Dùng chính Electron làm Node runtime cho server.
    execPath: process.execPath,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      AIRBRIDGE_PORT: String(PORT),
      AIRBRIDGE_DATA_DIR: paths.dataDir,
      AIRBRIDGE_DOWNLOAD_DIR: paths.downloadDir,
      AIRBRIDGE_WEB_DIST: paths.webDist,
    },
    stdio: "inherit",
  });
  serverProc.on("exit", (code) => {
    statusLabel = `Trạng thái: server đã dừng (mã ${code ?? "?"})`;
    refreshMenu(paths);
  });
}

async function fetchStatus(paths: RuntimePaths, attempt = 0): Promise<void> {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/settings`);
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as {
      data?: { version?: string; devices?: number; effectiveDownloadDir?: string };
    };
    const data = body.data ?? {};
    statusLabel = `Trạng thái: đang chạy v${data.version ?? "?"} · ${data.devices ?? 0} thiết bị · cổng ${PORT}`;
    if (data.effectiveDownloadDir) paths.downloadDir = data.effectiveDownloadDir;
  } catch {
    statusLabel = "Trạng thái: server chưa phản hồi";
    // Server vừa khởi động có thể chưa kịp nghe cổng: thử lại với backoff tăng dần.
    if (attempt < 5) {
      const delayMs = Math.min(8000, 1000 * 2 ** attempt);
      setTimeout(() => void fetchStatus(paths, attempt + 1), delayMs);
    }
  }
  refreshMenu(paths);
}

function refreshMenu(paths: RuntimePaths): void {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "AirBridge", enabled: false },
      { label: statusLabel, enabled: false },
      { type: "separator" },
      {
        label: "Mở giao diện máy tính (QR/PIN, Cài đặt)",
        click: () => void shell.openExternal(DESKTOP_URL),
      },
      {
        label: "Mở thư mục nhận file",
        click: () => void shell.openPath(paths.downloadDir),
      },
      {
        label: "Kiểm tra trạng thái",
        click: () => void fetchStatus(paths),
      },
      { type: "separator" },
      {
        label: "Thoát AirBridge",
        click: () => app.quit(),
      },
    ]),
  );
}

function createTray(paths: RuntimePaths): void {
  const icon = nativeImage.createFromPath(paths.iconPath);
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: 16, height: 16 }));
  tray.setToolTip("AirBridge — iPhone ↔ Windows qua LAN");
  tray.on("double-click", () => void shell.openExternal(DESKTOP_URL));
  refreshMenu(paths);
}

const headless =
  process.env.AIRBRIDGE_DESKTOP_HEADLESS === "1" ||
  (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    void shell.openExternal(DESKTOP_URL);
  });
  app.whenReady().then(
    () => {
      const paths = resolvePaths();
      startServer(paths);
      if (headless) {
        // CI/headless: không tạo Tray/GUI, chỉ ghi log rồi thoát sạch.
        console.log("AirBridge Desktop: chế độ headless, bỏ qua Tray.");
        setTimeout(() => app.quit(), 500);
        return;
      }
      try {
        createTray(paths);
      } catch (err) {
        void dialog.showErrorBox(
          "AirBridge",
          `Không tạo được biểu tượng khay hệ thống: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      void fetchStatus(paths);
      // Cập nhật trạng thái/thư mục nhận định kỳ (vd đổi trong Cài đặt).
      setInterval(() => void fetchStatus(paths, 99), 15_000);
    },
    (err: unknown) => {
      console.error("AirBridge Desktop không khởi động được:", err);
      app.quit();
    },
  );

  app.on("window-all-closed", () => {
    // App Tray: không có cửa sổ vẫn chạy nền.
  });

  app.on("before-quit", () => {
    serverProc?.kill();
    serverProc = null;
    tray?.destroy();
    tray = null;
  });
}

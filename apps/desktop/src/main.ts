// AirBridge Desktop — Electron System Tray cho Windows.
// Khởi động server AirBridge (cổng 8765) như tiến trình con, Tray để mở UI desktop,
// cửa sổ kéo-thả gửi file sang iPhone (phím tắt toàn cục Ctrl+Alt+A, tắt được),
// thông báo desktop khi nhận file xong qua WebSocket localhost (tắt được),
// tích hợp chuột phải Explorer (HKCU, guard win32), mở thư mục nhận, xem trạng thái và thoát.
// Không crash khi headless/CI: chỉ typecheck/build trên Linux, không chạy GUI trong CI.
// LƯU Ý: Hành vi Tray/BrowserWindow/Explorer trên Windows thật chưa được kiểm chứng thực tế.
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, shell, Tray } from "electron";
import { fork, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  isExplorerContextMenuRegistered,
  parseSendFileArgs,
  registerExplorerContextMenu,
  streamLocalFileToAirBridge,
  unregisterExplorerContextMenu,
} from "./windows-integration";
import {
  buildDropErrorDataUrl,
  buildDropLoadingDataUrl,
  DROP_WINDOW_BG_COLOR,
  formatServerExitStatus,
  GLOBAL_SHORTCUT_ACCELERATOR,
  GLOBAL_SHORTCUT_LABEL,
  parseReceiveEvent,
  ReceiveNotificationCoalescer,
  shortcutSyncAction,
} from "./desktop-events";

const parsedPort = Number(process.env.AIRBRIDGE_PORT ?? 8765);
const PORT =
  Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 8765;
const DESKTOP_URL = `http://localhost:${PORT}/desktop`;
const DROP_WINDOW_URL = `http://localhost:${PORT}/desktop?mode=drop`;

let tray: Tray | null = null;
let dropWindow: BrowserWindow | null = null;
let serverProc: ChildProcess | null = null;
let serverLogStream: fs.WriteStream | null = null;
let serverReady = false;
let serverExited = false;
let lastServerExitCode: number | null = null;
let lastServerSignal: NodeJS.Signals | null = null;
let lastServerError: string | null = null;
let statusLabel = "Trạng thái: đang khởi động…";
let contextMenuEnabled = false;
// Đồng bộ từ /api/settings (mặc định BẬT cả hai, khớp DEFAULT_SETTINGS phía server).
let notificationsEnabled = true;
let shortcutEnabled = true;
// Tự khởi động cùng Windows: mặc định TẮT, chỉ bật khi chủ máy bật trong Cài đặt/Tray.
let autostartEnabled = false;
let shortcutRegistered = false;
let shortcutFailedThisSession = false;
let desktopWs: WebSocket | null = null;
let desktopWsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let desktopWsBackoffMs = 1000;
let quitting = false;
const receiveCoalescer = new ReceiveNotificationCoalescer();
let receiveFlushTimer: ReturnType<typeof setTimeout> | null = null;

interface RuntimePaths {
  serverEntry: string;
  webDist: string;
  dataDir: string;
  downloadDir: string;
  iconPath: string;
  serverLogPath: string;
}

interface PairedDeviceSummary {
  id: string;
  name: string;
  online?: boolean;
}

function resolvePaths(): RuntimePaths {
  const packaged = app.isPackaged;
  // Đóng gói: extraResources/airbridge/{server,web}. Dev: đường dẫn trong monorepo.
  const base = packaged
    ? path.join(process.resourcesPath, "airbridge")
    : path.resolve(__dirname, "..", "..");
  return {
    serverEntry: path.join(base, "server", "dist", "index.js"),
    webDist: path.join(base, "web", "dist"),
    dataDir: process.env.AIRBRIDGE_DATA_DIR ?? path.join(app.getPath("userData"), "data"),
    downloadDir:
      process.env.AIRBRIDGE_DOWNLOAD_DIR ?? path.join(os.homedir(), "Downloads", "AirBridge"),
    iconPath: packaged
      ? path.join(process.resourcesPath, "assets", "icon.png")
      : path.resolve(__dirname, "..", "assets", "icon.png"),
    serverLogPath: path.join(app.getPath("userData"), "logs", "server.log"),
  };
}

function appendServerLog(line: string): void {
  if (!serverLogStream || serverLogStream.destroyed) return;
  try {
    serverLogStream.write(`[${new Date().toISOString()}] ${line}\n`);
  } catch {
    /* không làm crash tiến trình chính nếu ghi log lỗi */
  }
}

function startServer(paths: RuntimePaths): void {
  serverReady = false;
  serverExited = false;
  lastServerExitCode = null;
  lastServerSignal = null;
  lastServerError = null;

  try {
    fs.mkdirSync(path.dirname(paths.serverLogPath), { recursive: true });
    serverLogStream?.end();
    serverLogStream = fs.createWriteStream(paths.serverLogPath, { flags: "a" });
    serverLogStream.on("error", (err) => {
      console.error("[AirBridge] Lỗi ghi tệp nhật ký server:", err);
    });
    appendServerLog(`Khởi động AirBridge server (cổng ${PORT}, entry=${paths.serverEntry})`);
  } catch (err) {
    console.error("[AirBridge] Không mở được tệp nhật ký server:", err);
    serverLogStream = null;
  }

  if (!fs.existsSync(paths.serverEntry)) {
    serverExited = true;
    lastServerError = "Không tìm thấy tệp khởi động máy chủ (server/dist/index.js).";
    appendServerLog(lastServerError);
    statusLabel = `Trạng thái: chưa build server (chạy pnpm build) · log: ${paths.serverLogPath}`;
    return;
  }
  fs.mkdirSync(paths.dataDir, { recursive: true });
  fs.mkdirSync(paths.downloadDir, { recursive: true });
  const child = fork(paths.serverEntry, [], {
    // Dùng chính Electron làm Node runtime cho server; ghi stdout/stderr vào server.log.
    execPath: process.execPath,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      AIRBRIDGE_PORT: String(PORT),
      AIRBRIDGE_DATA_DIR: paths.dataDir,
      AIRBRIDGE_DOWNLOAD_DIR: paths.downloadDir,
      AIRBRIDGE_WEB_DIST: paths.webDist,
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  serverProc = child;

  const logStream = serverLogStream;
  const pipeChunkToLog = (chunk: Buffer | string) => {
    if (logStream && !logStream.destroyed) {
      logStream.write(chunk);
    }
  };
  child.stdout?.on("data", pipeChunkToLog);
  child.stderr?.on("data", pipeChunkToLog);

  child.on("error", (err) => {
    lastServerError = err.message;
    appendServerLog(`Lỗi tiến trình server: ${err.message}`);
    if (!quitting) {
      statusLabel = `Trạng thái: lỗi khởi động server · log: ${paths.serverLogPath}`;
      refreshMenu(paths);
    }
  });

  child.on("exit", (code, signal) => {
    const exitedEarly = !serverReady;
    serverReady = false;
    serverExited = true;
    lastServerExitCode = code;
    lastServerSignal = signal;
    appendServerLog(
      `Tiến trình server đã thoát (mã=${code ?? "null"}, tín hiệu=${signal ?? "null"}, sớm=${exitedEarly})`,
    );
    if (!quitting) {
      statusLabel = formatServerExitStatus({
        code,
        signal,
        exitedEarly,
        logPath: paths.serverLogPath,
      });
      refreshMenu(paths);
    }
  });

  child.on("close", () => {
    if (logStream && !logStream.destroyed) {
      logStream.end();
    }
    if (serverLogStream === logStream) {
      serverLogStream = null;
    }
  });
}

async function waitForServerReady(maxWaitMs = 10_000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  let failedAfterExit = 0;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/health`);
      if (res.ok) {
        serverReady = true;
        return true;
      }
    } catch {
      /* server đang khởi động */
    }
    // Nếu tiến trình con đã thoát sớm và kiểm tra health vẫn lỗi thì dừng chờ sớm để báo lỗi rõ.
    if (serverExited) {
      failedAfterExit += 1;
      if (failedAfterExit >= 2) return false;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function fetchPairedDevices(): Promise<PairedDeviceSummary[]> {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/devices`);
    if (!res.ok) return [];
    const body = (await res.json()) as { ok?: boolean; data?: PairedDeviceSummary[] };
    return Array.isArray(body.data) ? body.data : [];
  } catch {
    return [];
  }
}

function notifyUser(title: string, body: string, onClick?: () => void): void {
  if (!notificationsEnabled) {
    console.log(`[AirBridge] (thông báo đang tắt) ${title}: ${body}`);
    return;
  }
  try {
    if (Notification.isSupported()) {
      const notification = new Notification({ title, body });
      if (onClick) notification.on("click", onClick);
      notification.show();
      return;
    }
  } catch {
    /* fallback */
  }
  console.log(`[AirBridge] ${title}: ${body}`);
}

// Kéo file Hộp thư ra app Windows khác (native drag). Chỉ file thật dưới thư mục tải xuống,
// chặn path traversal/symlink ra ngoài; icon app làm ảnh kéo.
let dragHandlerRegistered = false;
function registerDragHandler(paths: RuntimePaths): void {
  if (dragHandlerRegistered) return;
  dragHandlerRegistered = true;
  ipcMain.on("airbridge:start-drag", (event, filePath: unknown) => {
    try {
      if (typeof filePath !== "string" || !path.isAbsolute(filePath)) return;
      const root = fs.realpathSync(path.join(os.homedir(), "Downloads"));
      const real = fs.realpathSync(filePath);
      if (real !== root && !real.startsWith(root + path.sep)) return;
      if (!fs.statSync(real).isFile()) return;
      const icon = nativeImage.createFromPath(paths.iconPath);
      event.sender.startDrag({ file: real, icon: icon.isEmpty() ? nativeImage.createEmpty() : icon });
    } catch {
      /* file không còn tồn tại / ngoài phạm vi: bỏ qua, không crash */
    }
  });
}

function openDropWindow(paths: RuntimePaths): void {
  registerDragHandler(paths);
  if (dropWindow && !dropWindow.isDestroyed()) {
    dropWindow.show();
    dropWindow.focus();
    return;
  }
  const icon = nativeImage.createFromPath(paths.iconPath);
  const win = new BrowserWindow({
    width: 480,
    height: 540,
    minWidth: 380,
    minHeight: 420,
    title: "AirBridge — Kéo thả gửi sang iPhone",
    backgroundColor: DROP_WINDOW_BG_COLOR,
    autoHideMenuBar: true,
    ...(icon.isEmpty() ? {} : { icon }),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.js"),
    },
  });
  dropWindow = win;

  const isAlive = (): boolean => !quitting && dropWindow === win && !win.isDestroyed();
  let showingError = false;
  let initialLoadActive = true;

  const showErrorPage = (errorDetail?: string | null): void => {
    if (!isAlive() || showingError) return;
    showingError = true;
    const errorUrl = buildDropErrorDataUrl({
      logPath: paths.serverLogPath,
      exitCode: lastServerExitCode,
      signal: lastServerSignal,
      errorDetail: errorDetail ?? lastServerError,
    });
    void win.loadURL(errorUrl).catch(() => {
      /* cửa sổ có thể đã đóng giữa chừng */
    });
  };

  win.on("closed", () => {
    if (dropWindow === win) {
      dropWindow = null;
    }
  });

  win.webContents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      // Chỉ xử lý lỗi khung chính; bỏ qua ERR_ABORTED (-3) và các trang data: nội bộ.
      if (!isMainFrame || errorCode === -3 || validatedURL.startsWith("data:")) return;
      if (initialLoadActive) {
        // Vòng lặp tải ban đầu sẽ bắt lỗi từ loadURL và thử lại với backoff trước khi báo lỗi.
        return;
      }
      showErrorPage(`Không tải được giao diện (${errorDescription || `mã ${errorCode}`}).`);
    },
  );

  // Hiện trang chờ ngay lập tức để không bao giờ kẹt màn hình đen.
  void win.loadURL(buildDropLoadingDataUrl()).catch(() => {
    /* bỏ qua nếu bị hủy bởi lần tải thật ngay sau đó hoặc cửa sổ đóng */
  });

  void (async () => {
    try {
      const ready = await waitForServerReady(15_000);
      if (!isAlive()) return;
      if (!ready) {
        initialLoadActive = false;
        showErrorPage(
          lastServerError ??
            (serverExited
              ? "Tiến trình máy chủ đã dừng trước khi sẵn sàng."
              : "Quá thời gian chờ máy chủ AirBridge phản hồi (15 giây)."),
        );
        return;
      }

      const retryBackoffsMs = [500, 1000, 2000];
      let lastLoadErr: string | null = null;
      for (let attempt = 0; attempt <= retryBackoffsMs.length; attempt += 1) {
        if (!isAlive()) return;
        try {
          await win.loadURL(DROP_WINDOW_URL);
          initialLoadActive = false;
          return;
        } catch (err) {
          if (!isAlive()) return;
          const errNo = (err as { errno?: unknown } | null)?.errno;
          if (errNo === -3) {
            initialLoadActive = false;
            return;
          }
          lastLoadErr = err instanceof Error ? err.message : String(err);
          const backoffMs = retryBackoffsMs[attempt];
          if (backoffMs !== undefined) {
            await new Promise((r) => setTimeout(r, backoffMs));
          }
        }
      }
      initialLoadActive = false;
      showErrorPage(lastLoadErr ?? "Không thể tải giao diện kéo-thả sau nhiều lần thử.");
    } catch (err) {
      initialLoadActive = false;
      showErrorPage(err instanceof Error ? err.message : String(err));
    }
  })();
}

/** Phím tắt toàn cục: đang hiện và có tiêu điểm thì ẩn, còn lại mở/đưa lên trước. */
function toggleDropWindow(paths: RuntimePaths): void {
  if (dropWindow && !dropWindow.isDestroyed() && dropWindow.isVisible() && dropWindow.isFocused()) {
    dropWindow.hide();
    return;
  }
  openDropWindow(paths);
}

function syncGlobalShortcut(paths: RuntimePaths): void {
  const action = shortcutSyncAction({
    enabled: shortcutEnabled,
    registered: shortcutRegistered,
    failedThisSession: shortcutFailedThisSession,
  });
  if (action === "unregister") {
    globalShortcut.unregister(GLOBAL_SHORTCUT_ACCELERATOR);
    shortcutRegistered = false;
    shortcutFailedThisSession = false;
  } else if (action === "register") {
    try {
      shortcutRegistered = globalShortcut.register(GLOBAL_SHORTCUT_ACCELERATOR, () =>
        toggleDropWindow(paths),
      );
    } catch {
      shortcutRegistered = false;
    }
    if (!shortcutRegistered) {
      // Phím bị ứng dụng khác chiếm: ghi rõ ở menu Tray, không giành lại mỗi vòng poll.
      shortcutFailedThisSession = true;
      console.log(
        `[AirBridge] Không đăng ký được phím tắt ${GLOBAL_SHORTCUT_LABEL} (có thể bị ứng dụng khác chiếm).`,
      );
    }
  }
}

interface DesktopSettingsPatch {
  desktopNotifications?: boolean;
  globalShortcutEnabled?: boolean;
  desktopAutostart?: boolean;
}

/** Áp tự khởi động vào hệ điều hành (Windows/macOS); Linux là no-op trung thực. */
function applyAutostart(enabled: boolean): void {
  autostartEnabled = enabled;
  if (process.platform !== "win32" && process.platform !== "darwin") return;
  try {
    app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: true });
  } catch {
    // Không ghi được login item (quyền/policy): giữ cờ hiển thị, không sập app.
  }
}

/** Áp cài đặt desktop từ server/Tray: cập nhật cờ, đồng bộ phím tắt, vẽ lại menu. */
function applyDesktopSettings(patch: DesktopSettingsPatch, paths: RuntimePaths): void {
  if (typeof patch.desktopNotifications === "boolean") {
    notificationsEnabled = patch.desktopNotifications;
    if (!notificationsEnabled) {
      receiveCoalescer.clear();
      if (receiveFlushTimer) {
        clearTimeout(receiveFlushTimer);
        receiveFlushTimer = null;
      }
    }
  }
  if (typeof patch.globalShortcutEnabled === "boolean") {
    if (patch.globalShortcutEnabled && !shortcutEnabled) {
      shortcutFailedThisSession = false; // tắt rồi bật lại = thử đăng ký lại
    }
    shortcutEnabled = patch.globalShortcutEnabled;
  }
  if (typeof patch.desktopAutostart === "boolean") {
    applyAutostart(patch.desktopAutostart);
  }
  syncGlobalShortcut(paths);
  refreshMenu(paths);
}

async function toggleDesktopSetting(
  key: "desktopNotifications" | "globalShortcutEnabled" | "desktopAutostart",
  paths: RuntimePaths,
): Promise<void> {
  const next =
    key === "desktopNotifications"
      ? !notificationsEnabled
      : key === "desktopAutostart"
        ? !autostartEnabled
        : !shortcutEnabled;
  let ok = false;
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ [key]: next }),
    });
    ok = res.ok;
  } catch {
    ok = false;
  }
  if (!ok) {
    void dialog.showErrorBox(
      "AirBridge",
      "Máy chủ AirBridge chưa sẵn sàng nên chưa lưu được cài đặt. Hãy thử lại sau vài giây.",
    );
    refreshMenu(paths);
    return;
  }
  applyDesktopSettings({ [key]: next }, paths);
}

/**
 * Nghe WebSocket desktop trên localhost để báo ngay khi nhận file xong, kể cả
 * khi cửa sổ kéo-thả đang đóng và app chỉ chạy ở Tray. Tự nối lại với backoff
 * khi server khởi động lại; nhiều file dồn dập gom thành 1 thông báo.
 */
function connectDesktopWs(paths: RuntimePaths): void {
  if (quitting || desktopWs) return;
  let ws: WebSocket;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  } catch {
    scheduleDesktopWsReconnect(paths);
    return;
  }
  desktopWs = ws;
  ws.addEventListener("open", () => {
    desktopWsBackoffMs = 1000;
  });
  ws.addEventListener("message", (event: MessageEvent) => {
    if (!notificationsEnabled || typeof event.data !== "string") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(event.data);
    } catch {
      return;
    }
    const received = parseReceiveEvent(parsed);
    if (!received) return;
    receiveCoalescer.add(received);
    if (!receiveFlushTimer) {
      receiveFlushTimer = setTimeout(() => {
        receiveFlushTimer = null;
        const note = receiveCoalescer.flush();
        if (note) {
          notifyUser(note.title, note.body, () => void shell.openExternal(DESKTOP_URL));
        }
      }, receiveCoalescer.delayMs);
    }
  });
  const onDown = () => {
    if (desktopWs === ws) desktopWs = null;
    scheduleDesktopWsReconnect(paths);
  };
  ws.addEventListener("close", onDown);
  ws.addEventListener("error", () => {
    try {
      ws.close();
    } catch {
      /* close handler sẽ hẹn nối lại */
    }
  });
}

function scheduleDesktopWsReconnect(paths: RuntimePaths): void {
  if (quitting || desktopWsReconnectTimer) return;
  const delay = desktopWsBackoffMs;
  desktopWsBackoffMs = Math.min(15_000, desktopWsBackoffMs * 2);
  desktopWsReconnectTimer = setTimeout(() => {
    desktopWsReconnectTimer = null;
    connectDesktopWs(paths);
  }, delay);
}

/** Xử lý gửi 1 hoặc nhiều file từ chuột phải Explorer (--send-file) hoặc kéo thả vào Tray. */
async function handleSendLocalFiles(filePaths: string[], paths: RuntimePaths): Promise<void> {
  const validFiles = filePaths.filter((p) => {
    try {
      const st = fs.lstatSync(p);
      return !st.isSymbolicLink() && st.isFile();
    } catch {
      return false;
    }
  });
  if (validFiles.length === 0) return;

  const ready = await waitForServerReady();
  if (!ready) {
    void dialog.showErrorBox("AirBridge", "Máy chủ AirBridge chưa sẵn sàng. Hãy thử lại sau vài giây.");
    return;
  }

  const devices = await fetchPairedDevices();
  if (devices.length === 0) {
    const choice = await dialog.showMessageBox({
      type: "info",
      title: "AirBridge — Chưa có iPhone ghép đôi",
      message: "Chưa có iPhone nào được ghép đôi với máy tính này.",
      detail: "Hãy mở giao diện máy tính để tạo mã QR/PIN ghép đôi iPhone trước khi gửi file.",
      buttons: ["Mở trang ghép đôi", "Đóng"],
      defaultId: 0,
    });
    if (choice.response === 0) {
      void shell.openExternal(DESKTOP_URL);
    }
    return;
  }

  let targetDeviceId: string | undefined;
  if (devices.length === 1) {
    targetDeviceId = devices[0]!.id;
  } else {
    const labels = [
      ...devices.map((d) => `${d.name}${d.online ? " (Đang nối)" : " (Ngoại tuyến)"}`),
      `Tất cả thiết bị (${devices.length})`,
      "Hủy",
    ];
    const picked = await dialog.showMessageBox({
      type: "question",
      title: "AirBridge — Chọn iPhone nhận file",
      message:
        validFiles.length === 1
          ? `Chọn thiết bị nhận “${path.basename(validFiles[0]!)}”:`
          : `Chọn thiết bị nhận ${validFiles.length} file:`,
      buttons: labels,
      cancelId: labels.length - 1,
      defaultId: 0,
    });
    if (picked.response === labels.length - 1) return; // Hủy
    if (picked.response < devices.length) {
      targetDeviceId = devices[picked.response]!.id;
    }
  }

  let successCount = 0;
  let lastTarget = "";
  let lastError = "";
  for (const fp of validFiles) {
    const res = await streamLocalFileToAirBridge({
      port: PORT,
      filePath: fp,
      ...(targetDeviceId ? { targetDeviceId } : {}),
    });
    if (res.ok) {
      successCount += 1;
      lastTarget = res.targetDeviceName ?? "iPhone";
    } else {
      lastError = res.error ?? "Gửi file thất bại";
    }
  }

  if (successCount > 0) {
    notifyUser(
      "AirBridge — Đã gửi sang iPhone",
      successCount === 1
        ? `Đã gửi “${path.basename(validFiles[0]!)}” tới ${lastTarget}. Mở AirBridge trên iPhone để tải.`
        : `Đã gửi ${successCount}/${validFiles.length} file tới ${lastTarget}.`,
    );
  }
  if (lastError && successCount === 0) {
    void dialog.showErrorBox("AirBridge — Gửi file thất bại", lastError);
  }
  void fetchStatus(paths, 99);
}

async function fetchStatus(paths: RuntimePaths, attempt = 0): Promise<void> {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/settings`);
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as {
      data?: {
        version?: string;
        devices?: number;
        effectiveDownloadDir?: string;
        settings?: DesktopSettingsPatch;
      };
    };
    const data = body.data ?? {};
    serverReady = true;
    statusLabel = `Trạng thái: đang chạy v${data.version ?? "?"} · ${data.devices ?? 0} thiết bị · cổng ${PORT}`;
    if (data.effectiveDownloadDir) paths.downloadDir = data.effectiveDownloadDir;
    // Đồng bộ công tắc thông báo/phím tắt người dùng đổi trong trang Cài đặt.
    if (data.settings) applyDesktopSettings(data.settings, paths);
  } catch {
    // Nếu tiến trình con đã thoát, giữ nguyên statusLabel chứa mã thoát và đường dẫn server.log.
    if (!serverExited) {
      statusLabel = "Trạng thái: server chưa phản hồi";
      // Server vừa khởi động có thể chưa kịp nghe cổng: thử lại với backoff tăng dần.
      if (attempt < 5) {
        const delayMs = Math.min(8000, 1000 * 2 ** attempt);
        setTimeout(() => void fetchStatus(paths, attempt + 1), delayMs);
      }
    }
  }
  refreshMenu(paths);
}

async function toggleWindowsContextMenu(paths: RuntimePaths): Promise<void> {
  if (process.platform !== "win32") return;
  const res = contextMenuEnabled
    ? await unregisterExplorerContextMenu()
    : await registerExplorerContextMenu(process.execPath);
  if (res.ok) {
    contextMenuEnabled = !contextMenuEnabled;
    notifyUser("AirBridge — Menu chuột phải Explorer", res.note ?? "Đã cập nhật.");
  } else if (res.error) {
    void dialog.showErrorBox("AirBridge", res.error);
  }
  refreshMenu(paths);
}

const RELEASES_API_URL =
  "https://api.github.com/repos/trongnguyenn111/airbridge/releases/latest";
const RELEASES_PAGE_URL = "https://github.com/trongnguyenn111/airbridge/releases";

/** So phiên bản x.y.z; >0 khi a mới hơn b. */
function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(".").map((n) => Number(n) || 0);
  const pb = b.replace(/^v/, "").split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

/**
 * Kiểm tra bản mới khi người dùng bấm: gọi GitHub Releases API, chỉ thông báo
 * và mở trang release nếu họ đồng ý — không tự tải/cài đặt. Lỗi mạng nói thẳng.
 */
async function checkForUpdate(): Promise<void> {
  const current = app.getVersion();
  let latest = "";
  let releaseUrl = RELEASES_PAGE_URL;
  try {
    const res = await fetch(RELEASES_API_URL, {
      headers: { accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as { tag_name?: unknown; html_url?: unknown };
    if (typeof body.tag_name !== "string") throw new Error("bad payload");
    latest = body.tag_name.replace(/^v/, "");
    if (
      typeof body.html_url === "string" &&
      body.html_url.startsWith("https://github.com/trongnguyenn111/airbridge/releases")
    ) {
      releaseUrl = body.html_url;
    }
  } catch {
    void dialog.showMessageBox({
      type: "warning",
      title: "AirBridge — Kiểm tra bản mới",
      message: `Chưa kiểm tra được bản mới (mạng/GitHub không phản hồi). Bạn đang dùng v${current}.`,
      buttons: ["Đóng"],
    });
    return;
  }
  if (compareVersions(latest, current) > 0) {
    const choice = await dialog.showMessageBox({
      type: "info",
      title: "AirBridge — Có bản mới",
      message: `Đã có AirBridge v${latest} (bạn đang dùng v${current}). Mở trang tải về? AirBridge không tự cài đặt.`,
      buttons: ["Mở trang release", "Để sau"],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice.response === 0) void shell.openExternal(releaseUrl);
  } else {
    void dialog.showMessageBox({
      type: "info",
      title: "AirBridge — Kiểm tra bản mới",
      message: `Bạn đang dùng bản mới nhất (v${current}).`,
      buttons: ["Đóng"],
    });
  }
}

function refreshMenu(paths: RuntimePaths): void {
  if (!tray) return;
  const template: Electron.MenuItemConstructorOptions[] = [
    { label: "AirBridge", enabled: false },
    { label: statusLabel, enabled: false },
    { type: "separator" },
    {
      label: shortcutRegistered
        ? `📤 Gửi file sang iPhone (cửa sổ kéo-thả · ${GLOBAL_SHORTCUT_LABEL})`
        : "📤 Gửi file sang iPhone (cửa sổ kéo-thả)",
      click: () => openDropWindow(paths),
    },
    {
      label: "Mở giao diện máy tính (QR/PIN, Khách, Cài đặt)",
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
  ];

  template.push(
    { type: "separator" },
    {
      label: "🔔 Thông báo khi nhận file xong",
      type: "checkbox",
      checked: notificationsEnabled,
      click: () => void toggleDesktopSetting("desktopNotifications", paths),
    },
    {
      label: `⌨️ Phím tắt toàn cục ${GLOBAL_SHORTCUT_LABEL} mở cửa sổ kéo-thả`,
      type: "checkbox",
      checked: shortcutEnabled,
      click: () => void toggleDesktopSetting("globalShortcutEnabled", paths),
    },
    {
      label: "🚀 Tự khởi động cùng Windows",
      type: "checkbox",
      checked: autostartEnabled,
      enabled: process.platform === "win32" || process.platform === "darwin",
      click: () => void toggleDesktopSetting("desktopAutostart", paths),
    },
    {
      label: "🔄 Kiểm tra bản mới trên GitHub…",
      click: () => void checkForUpdate(),
    },
  );
  if (shortcutEnabled && shortcutFailedThisSession) {
    template.push({
      label: `⚠️ ${GLOBAL_SHORTCUT_LABEL} đang bị ứng dụng khác chiếm — tắt/bật lại để thử lại`,
      enabled: false,
    });
  }

  if (process.platform === "win32") {
    template.push(
      { type: "separator" },
      {
        label: "Chuột phải Explorer: “Gửi sang iPhone” (HKCU)",
        type: "checkbox",
        checked: contextMenuEnabled,
        click: () => void toggleWindowsContextMenu(paths),
      },
    );
  }

  template.push(
    { type: "separator" },
    {
      label: "Thoát AirBridge",
      click: () => app.quit(),
    },
  );

  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function createTray(paths: RuntimePaths): void {
  const icon = nativeImage.createFromPath(paths.iconPath);
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: 16, height: 16 }));
  tray.setToolTip("AirBridge — iPhone ↔ Windows qua LAN");
  tray.on("double-click", () => openDropWindow(paths));
  // Hỗ trợ kéo thả file trực tiếp lên biểu tượng khay trên nền tảng Electron hỗ trợ (Windows dùng cửa sổ kéo-thả + chuột phải Explorer).
  tray.on("drop-files", (_event, files) => {
    void handleSendLocalFiles(files, paths);
  });
  refreshMenu(paths);
}

const headless =
  process.env.AIRBRIDGE_DESKTOP_HEADLESS === "1" ||
  (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let activePaths: RuntimePaths | null = null;

  app.on("second-instance", (_event, argv) => {
    const filesToSend = parseSendFileArgs(argv);
    if (filesToSend.length > 0 && activePaths) {
      void handleSendLocalFiles(filesToSend, activePaths);
      return;
    }
    if (activePaths && !headless) {
      openDropWindow(activePaths);
    } else {
      void shell.openExternal(DESKTOP_URL);
    }
  });

  app.whenReady().then(
    async () => {
      const paths = resolvePaths();
      activePaths = paths;
      startServer(paths);
      if (headless) {
        // CI/headless: không tạo Tray/GUI, chỉ ghi log rồi thoát sạch.
        console.log("AirBridge Desktop: chế độ headless, bỏ qua Tray.");
        setTimeout(() => app.quit(), 500);
        return;
      }
      if (process.platform === "win32") {
        contextMenuEnabled = await isExplorerContextMenuRegistered();
      }
      try {
        createTray(paths);
      } catch (err) {
        void dialog.showErrorBox(
          "AirBridge",
          `Không tạo được biểu tượng khay hệ thống: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      syncGlobalShortcut(paths);
      connectDesktopWs(paths);
      void fetchStatus(paths);
      const initialSendFiles = parseSendFileArgs(process.argv);
      if (initialSendFiles.length > 0) {
        void handleSendLocalFiles(initialSendFiles, paths);
      }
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
    quitting = true;
    globalShortcut.unregisterAll();
    shortcutRegistered = false;
    if (desktopWsReconnectTimer) clearTimeout(desktopWsReconnectTimer);
    if (receiveFlushTimer) clearTimeout(receiveFlushTimer);
    receiveCoalescer.clear();
    try {
      desktopWs?.close();
    } catch {
      /* đang thoát */
    }
    desktopWs = null;
    if (dropWindow && !dropWindow.isDestroyed()) {
      dropWindow.destroy();
      dropWindow = null;
    }
    serverProc?.kill();
    serverProc = null;
    serverLogStream?.end();
    serverLogStream = null;
    tray?.destroy();
    tray = null;
  });
}

// Vòng 11 (Muse Spark viết): phím tắt desktop + kéo-thả toàn cửa sổ +
// thông báo khi nhận file xong. Rà soát trước: vùng kéo-thả, kéo lên Tray,
// thông báo gửi xong và phím tắt trong trang (/ , Ctrl+K, Esc) đã có; vòng
// này thêm phím tắt toàn cục Electron Ctrl+Alt+A, thả file bất kỳ đâu trong
// cửa sổ web/Electron, Ctrl+O chọn file, thông báo nhận xong (Electron nghe
// WS localhost kể cả khi chỉ chạy Tray; web báo khi tab ẩn + đã cấp quyền),
// 2 công tắc Cài đặt mặc định BẬT. Phím tắt/thông báo trên Dell thật chưa đo —
// test khóa logic thuần + settings + WS thật trên loopback.
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildDropErrorDataUrl,
  buildDropLoadingDataUrl,
  DROP_WINDOW_BG_COLOR,
  escapeHtml,
  formatServerExitStatus,
  GLOBAL_SHORTCUT_ACCELERATOR,
  GLOBAL_SHORTCUT_LABEL,
  parseReceiveEvent,
  ReceiveNotificationCoalescer,
  shortcutSyncAction,
} from "../../desktop/src/desktop-events.js";
import {
  buildReceiveNotification,
  hasDraggedFiles,
  shouldShowWebNotification,
  truncateForNotification,
} from "../../web/src/desktop-notify.js";
import { matchDesktopShortcut } from "../../web/src/shortcuts.js";
import {
  applySettingsPatch,
  buildSettingsExport,
  DEFAULT_SETTINGS,
  normalizeSettings,
  parseSettingsImport,
} from "../src/settings.js";
import { makeApp, makePairedApp } from "./helpers.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

describe("r11 phím tắt trong trang + nhận diện kéo file", () => {
  it("Ctrl/Cmd+O mở hộp chọn file gửi; Alt+O và modal đang mở thì không cướp phím", () => {
    expect(matchDesktopShortcut({ key: "o", ctrlKey: true }, { hasOpenModal: false })).toBe(
      "open-send-picker",
    );
    expect(matchDesktopShortcut({ key: "O", metaKey: true }, { hasOpenModal: false })).toBe(
      "open-send-picker",
    );
    expect(
      matchDesktopShortcut({ key: "o", ctrlKey: true, altKey: true }, { hasOpenModal: false }),
    ).toBeNull();
    expect(matchDesktopShortcut({ key: "o", ctrlKey: true }, { hasOpenModal: true })).toBeNull();
    expect(matchDesktopShortcut({ key: "o" }, { hasOpenModal: false })).toBeNull();
    // Phím tắt cũ giữ nguyên.
    expect(matchDesktopShortcut({ key: "k", ctrlKey: true }, { hasOpenModal: false })).toBe(
      "focus-clipboard-search",
    );
    expect(matchDesktopShortcut({ key: "Escape" }, { hasOpenModal: true })).toBe("close-modal");
  });

  it("chỉ kéo file thật mới bật lớp phủ thả file, kéo chữ/link giữ nguyên", () => {
    expect(hasDraggedFiles(["Files"])).toBe(true);
    expect(hasDraggedFiles(["text/plain", "Files"])).toBe(true);
    expect(hasDraggedFiles(["text/plain"])).toBe(false);
    expect(hasDraggedFiles(["text/uri-list"])).toBe(false);
    expect(hasDraggedFiles([])).toBe(false);
    expect(hasDraggedFiles(null)).toBe(false);
    expect(hasDraggedFiles(undefined)).toBe(false);
  });
});

describe("r11 thông báo web khi nhận file xong", () => {
  it("chỉ báo khi bật + đã cấp quyền + tab ẩn/mất tiêu điểm + không phải cửa sổ kéo-thả", () => {
    const base = {
      enabled: true,
      permission: "granted",
      documentHidden: true,
      documentHasFocus: false,
      isDropMode: false,
    };
    expect(shouldShowWebNotification(base)).toBe(true);
    expect(shouldShowWebNotification({ ...base, documentHidden: false })).toBe(true);
    expect(
      shouldShowWebNotification({ ...base, documentHidden: false, documentHasFocus: true }),
    ).toBe(false);
    expect(shouldShowWebNotification({ ...base, enabled: false })).toBe(false);
    expect(shouldShowWebNotification({ ...base, permission: "default" })).toBe(false);
    expect(shouldShowWebNotification({ ...base, permission: "denied" })).toBe(false);
    expect(shouldShowWebNotification({ ...base, permission: null })).toBe(false);
    expect(shouldShowWebNotification({ ...base, isDropMode: true })).toBe(false);
  });

  it("nội dung thông báo cắt tên dài giữ đuôi file, bỏ ký tự điều khiển, tag cố định chống xếp chồng", () => {
    const note = buildReceiveNotification({
      kind: "upload",
      fileName: `${"a".repeat(80)}.pdf`,
      from: "iPhone của Trọng",
    });
    expect(note.title).toContain("Đã nhận file");
    expect(note.body).toContain(".pdf");
    expect(note.body).toContain("iPhone của Trọng");
    expect(note.body.length).toBeLessThan(140);
    expect(note.tag).toBe("airbridge-receive");
    expect(buildReceiveNotification({ kind: "camera", fileName: "IMG_1.jpg" }).title).toContain(
      "Ảnh mới",
    );
    expect(truncateForNotification("x\u0007y.txt")).toBe("xy.txt");
    expect(truncateForNotification("   ")).toBe("file");
  });
});

describe("r11 Electron: sự kiện nhận file + gom thông báo + đồng bộ phím tắt", () => {
  it("chỉ upload/camera thành thông báo; inbox/send-to-device/settings/rác bị bỏ", () => {
    expect(
      parseReceiveEvent({ type: "upload", file: { name: "Ảnh đẹp.jpg" }, from: "iPhone" }),
    ).toEqual({ kind: "upload", fileName: "Ảnh đẹp.jpg", from: "iPhone" });
    expect(parseReceiveEvent({ type: "camera", file: { name: "IMG_2.jpg" }, from: "iPhone" })?.kind).toBe(
      "camera",
    );
    for (const raw of [
      { type: "inbox", item: { title: "x" } },
      { type: "send-to-device", file: { name: "pc-gui.pdf" } },
      { type: "settings", settings: {} },
      { type: "presence", deviceId: "d1", online: true },
      null,
      "upload",
      42,
    ]) {
      expect(parseReceiveEvent(raw)).toBeNull();
    }
    // Thiếu tên file/người gửi vẫn báo được với nhãn dự phòng, ký tự điều khiển bị bỏ.
    expect(parseReceiveEvent({ type: "upload" })).toEqual({
      kind: "upload",
      fileName: "file",
      from: "iPhone",
    });
    expect(
      parseReceiveEvent({ type: "upload", file: { name: "a\u0000b.txt" }, from: "x".repeat(50) }),
    ).toMatchObject({ fileName: "ab.txt" });
  });

  it("nhiều file dồn dập gom thành 1 thông báo; 1 file giữ tên; flush xong hàng chờ rỗng", () => {
    const coalescer = new ReceiveNotificationCoalescer();
    expect(coalescer.flush()).toBeNull();
    coalescer.add({ kind: "upload", fileName: "mot.pdf", from: "iPhone" });
    const single = coalescer.flush();
    expect(single).toMatchObject({ count: 1 });
    expect(single?.body).toContain("mot.pdf");
    expect(coalescer.pendingCount).toBe(0);

    coalescer.add({ kind: "upload", fileName: "a.jpg", from: "iPhone" });
    coalescer.add({ kind: "camera", fileName: "b.jpg", from: "iPhone" });
    coalescer.add({ kind: "upload", fileName: "c.jpg", from: "Android" });
    const many = coalescer.flush();
    expect(many).toMatchObject({ count: 3 });
    expect(many?.title).toContain("nhiều file");
    expect(many?.body).toContain("3 file");
    expect(many?.body).toContain("iPhone, Android");
    expect(coalescer.flush()).toBeNull();
  });

  it("đồng bộ phím tắt: bật thì đăng ký 1 lần, tắt thì hủy, bị chiếm không giành lại mỗi poll", () => {
    expect(GLOBAL_SHORTCUT_ACCELERATOR).toBe("CommandOrControl+Alt+A");
    expect(GLOBAL_SHORTCUT_LABEL).toBe("Ctrl+Alt+A");
    expect(
      shortcutSyncAction({ enabled: true, registered: false, failedThisSession: false }),
    ).toBe("register");
    expect(
      shortcutSyncAction({ enabled: true, registered: true, failedThisSession: false }),
    ).toBe("none");
    expect(
      shortcutSyncAction({ enabled: true, registered: false, failedThisSession: true }),
    ).toBe("none");
    expect(
      shortcutSyncAction({ enabled: false, registered: true, failedThisSession: false }),
    ).toBe("unregister");
    expect(
      shortcutSyncAction({ enabled: false, registered: false, failedThisSession: true }),
    ).toBe("none");
  });
});

describe("r11 cài đặt thông báo/phím tắt", () => {
  it("mặc định BẬT cả hai; patch sai kiểu bị từ chối; file cũ thiếu trường về mặc định", () => {
    expect(DEFAULT_SETTINGS.desktopNotifications).toBe(true);
    expect(DEFAULT_SETTINGS.globalShortcutEnabled).toBe(true);
    expect(normalizeSettings({}).desktopNotifications).toBe(true);
    expect(normalizeSettings({ desktopNotifications: false }).desktopNotifications).toBe(false);
    expect(normalizeSettings({ globalShortcutEnabled: "yes" }).globalShortcutEnabled).toBe(true);

    const off = applySettingsPatch(DEFAULT_SETTINGS, {
      desktopNotifications: false,
      globalShortcutEnabled: false,
    });
    expect(off.ok && off.settings.desktopNotifications).toBe(false);
    expect(off.ok && off.settings.globalShortcutEnabled).toBe(false);
    expect(applySettingsPatch(DEFAULT_SETTINGS, { desktopNotifications: "off" }).ok).toBe(false);
    expect(applySettingsPatch(DEFAULT_SETTINGS, { globalShortcutEnabled: 0 }).ok).toBe(false);
  });

  it("xuất/nhập sao lưu mang theo 2 công tắc, không bị ép tắt như công tắc nhạy cảm", () => {
    const exported = buildSettingsExport(
      { ...DEFAULT_SETTINGS, desktopNotifications: false, globalShortcutEnabled: false },
      "1.4.0",
    );
    expect(exported.settings.desktopNotifications).toBe(false);
    expect(exported.settings.globalShortcutEnabled).toBe(false);
    const imported = parseSettingsImport(JSON.parse(JSON.stringify(exported)));
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.settings.desktopNotifications).toBe(false);
      expect(imported.settings.globalShortcutEnabled).toBe(false);
      expect(imported.forcedOff).not.toContain("desktopNotifications");
      expect(imported.forcedOff).not.toContain("globalShortcutEnabled");
    }
  });

  it("integration: GET mặc định bật, PUT tắt/bật qua localhost, sai kiểu 400 giữ nguyên", async () => {
    const ctx = await makeApp();
    cleanups.push(ctx.cleanup);
    const before = await request(ctx.app.server).get("/api/settings").expect(200);
    expect(before.body.data.settings.desktopNotifications).toBe(true);
    expect(before.body.data.settings.globalShortcutEnabled).toBe(true);

    const off = await request(ctx.app.server)
      .put("/api/settings")
      .send({ desktopNotifications: false, globalShortcutEnabled: false })
      .expect(200);
    expect(off.body.data.settings.desktopNotifications).toBe(false);
    expect(off.body.data.settings.globalShortcutEnabled).toBe(false);

    await request(ctx.app.server)
      .put("/api/settings")
      .send({ desktopNotifications: "tat" })
      .expect(400);
    const after = await request(ctx.app.server).get("/api/settings").expect(200);
    expect(after.body.data.settings.desktopNotifications).toBe(false);
  });

  it("integration WS thật: desktop localhost nhận sự kiện upload parse được thành thông báo, không nhận send-to-device", async () => {
    const ctx = await makePairedApp();
    cleanups.push(ctx.cleanup);
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");

    const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    cleanups.push(async () => ws.close());
    const received: unknown[] = [];
    ws.addEventListener("message", (event) => {
      try {
        received.push(JSON.parse(String(event.data)));
      } catch {
        /* bỏ qua frame không phải JSON */
      }
    });
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new Error("ws error")), { once: true });
    });

    await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", Buffer.from("hello r11"), "bao-cao-r11.txt")
      .expect(200);

    const deadline = Date.now() + 5000;
    let note: ReturnType<typeof parseReceiveEvent> = null;
    while (Date.now() < deadline && !note) {
      note = received.map((m) => parseReceiveEvent(m)).find(Boolean) ?? null;
      if (!note) await new Promise((r) => setTimeout(r, 50));
    }
    expect(note).toMatchObject({ kind: "upload", fileName: "bao-cao-r11.txt" });
    // Sự kiện inbox đi kèm không tạo thông báo thứ hai.
    const notes = received.map((m) => parseReceiveEvent(m)).filter(Boolean);
    expect(notes).toHaveLength(1);
  });
});

describe("desktop: trang chờ/lỗi cửa sổ kéo-thả và trạng thái thoát server", () => {
  it("trang chờ data: URL tiếng Việt có nền tối và chữ Đang khởi động AirBridge…", () => {
    const url = buildDropLoadingDataUrl();
    expect(url.startsWith("data:text/html;charset=utf-8,")).toBe(true);
    const html = decodeURIComponent(url.slice("data:text/html;charset=utf-8,".length));
    expect(html).toContain("Đang khởi động AirBridge…");
    expect(html).toContain(DROP_WINDOW_BG_COLOR);
  });

  it("trang lỗi thoát HTML an toàn, hiện đường dẫn server.log, mã thoát và hướng dẫn thử lại", () => {
    expect(escapeHtml(`<a href="x">&'test'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&amp;&#39;test&#39;&lt;/a&gt;",
    );
    const url = buildDropErrorDataUrl({
      logPath: `C:\\Users\\A&B\\<AirBridge>\\logs\\server.log`,
      exitCode: 1,
      errorDetail: "ERR_MODULE_NOT_FOUND <fastify>",
    });
    expect(url.startsWith("data:text/html;charset=utf-8,")).toBe(true);
    const html = decodeURIComponent(url.slice("data:text/html;charset=utf-8,".length));
    expect(html).toContain("Không thể khởi động máy chủ AirBridge");
    expect(html).toContain("Mã thoát máy chủ: 1");
    expect(html).toContain("C:\\Users\\A&amp;B\\&lt;AirBridge&gt;\\logs\\server.log");
    expect(html).toContain("ERR_MODULE_NOT_FOUND &lt;fastify&gt;");
    expect(html).not.toContain("<AirBridge>");
    expect(html).toContain("Cách thử lại");
  });

  it("định dạng trạng thái Tray khi server dừng sớm/đã dừng kèm mã thoát và đường dẫn log", () => {
    expect(
      formatServerExitStatus({
        code: 1,
        signal: null,
        exitedEarly: true,
        logPath: "C:\\logs\\server.log",
      }),
    ).toBe("Trạng thái: server dừng sớm (mã 1) · log: C:\\logs\\server.log");
    expect(
      formatServerExitStatus({
        code: null,
        signal: "SIGTERM",
        exitedEarly: false,
        logPath: "/tmp/server.log",
      }),
    ).toBe("Trạng thái: server đã dừng (mã SIGTERM) · log: /tmp/server.log");
  });
});

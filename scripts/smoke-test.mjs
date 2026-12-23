// Kiểm chứng AirBridge bằng HTTP thật.
// - Có AIRBRIDGE_URL: test server đang chạy ở địa chỉ đó.
// - Không có: tự spawn server đã build (apps/server/dist) với thư mục tạm rồi tắt.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let BASE = process.env.AIRBRIDGE_URL;
let serverProc = null;
let tmpRoot = null;
if (!BASE) {
  const port = 18765 + Math.floor(Math.random() * 1000);
  BASE = `http://127.0.0.1:${port}`;
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "airbridge-smoke-"));
  serverProc = spawn(process.execPath, [path.join(ROOT, "apps/server/dist/index.js")], {
    env: {
      ...process.env,
      AIRBRIDGE_PORT: String(port),
      AIRBRIDGE_DATA_DIR: path.join(tmpRoot, "data"),
      AIRBRIDGE_DOWNLOAD_DIR: path.join(tmpRoot, "downloads"),
    },
    stdio: "ignore",
  });
  let up = false;
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) { up = true; break; }
    } catch { /* server chưa lên */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!up) {
    console.error("FAIL server không khởi động được (đã build chưa? chạy pnpm build)");
    serverProc.kill();
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    process.exit(1);
  }
}
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}
async function json(path, options = {}) {
  const res = await fetch(BASE + path, options);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

// 1. Health + PWA
const health = await json("/api/health");
check("health 200", health.status === 200 && health.body.ok === true);
const home = await fetch(BASE + "/");
check("PWA / trả 200", home.status === 200, `status=${home.status}`);

// 2. Thiết bị lạ bị 401
const stranger = await json("/api/files");
check("không token bị 401", stranger.status === 401);

// 3. Tạo PIN (localhost) + sai PIN bị chặn + đúng PIN lấy token
const created = await json("/api/pairing/create", { method: "POST" });
check("tạo PIN", created.status === 200 && /^\d{6}$/.test(created.body.data.pin));
const pin = created.body.data.pin;
const wrongPin = pin === "000000" ? "000001" : "000000";
const wrong = await json("/api/pairing/verify", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ pin: wrongPin, deviceName: "Kẻ lạ" }),
});
check("sai PIN bị chặn 401", wrong.status === 401);
const paired = await json("/api/pairing/verify", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ pin, deviceName: "iPhone test" }),
});
check("đúng PIN lấy token", paired.status === 200 && paired.body.data.token.length === 64);
const token = paired.body.data.token;
const deviceId = paired.body.data.deviceId;
const reuse = await json("/api/pairing/verify", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ pin, deviceName: "Dùng lại PIN" }),
});
check("PIN dùng lại bị chặn", reuse.status === 401 || reuse.status === 410, `status=${reuse.status}`);
const auth = { authorization: `Bearer ${token}` };

// 4. Upload file 20 MB, đo tốc độ + hash khớp khi tải về
const size = 20 * 1024 * 1024;
const payload = crypto.randomBytes(size);
const hashBefore = crypto.createHash("sha256").update(payload).digest("hex");
const form = new FormData();
form.append("file", new Blob([payload]), "airbridge-test-20mb.bin");
const t0 = performance.now();
const upload = await json("/api/upload", { method: "POST", headers: auth, body: form });
const uploadSec = (performance.now() - t0) / 1000;
check("upload 20MB (loopback)", upload.status === 200 && upload.body.data.files[0].size === size,
  `${(size / 1048576 / uploadSec).toFixed(1)} MB/s loopback trong ${uploadSec.toFixed(2)}s`);
check("receipt Đã lưu trên PC (r3)", upload.body.data.receipt?.saved === true && typeof upload.body.data.receipt.relativePath === "string",
  `relativePath=${upload.body.data.receipt?.relativePath}`);
const savedName = upload.body.data.files[0].name;

const t1 = performance.now();
const download = await fetch(`${BASE}/api/files/${encodeURIComponent(savedName)}`, { headers: auth });
const downloaded = Buffer.from(await download.arrayBuffer());
const downloadSec = (performance.now() - t1) / 1000;
const hashAfter = crypto.createHash("sha256").update(downloaded).digest("hex");
check("tải về hash khớp (loopback)", download.status === 200 && hashAfter === hashBefore,
  `${(size / 1048576 / downloadSec).toFixed(1)} MB/s loopback`);
const headRes = await fetch(`${BASE}/api/files/${encodeURIComponent(savedName)}`, {
  method: "HEAD",
  headers: auth,
});
const etag = headRes.headers.get("etag") ?? "";
check("HEAD + ETag tải nối lại", headRes.status === 200 && /^"[0-9a-f]+-[0-9a-f]+"$/.test(etag));
const range = await fetch(`${BASE}/api/files/${encodeURIComponent(savedName)}`, {
  headers: { ...auth, range: "bytes=0-99", "if-range": etag },
});
check("Range 206 + If-Range", range.status === 206 && (await range.arrayBuffer()).byteLength === 100);
const traversal = await fetch(`${BASE}/api/files/${encodeURIComponent("../../etc/passwd")}`, { headers: auth });
check("path traversal bị chặn", traversal.status === 404 || traversal.status === 400, `status=${traversal.status}`);

// 5. Clipboard hai chiều + lịch sử
const sent = await json("/api/clipboard", {
  method: "POST",
  headers: { ...auth, "content-type": "application/json" },
  body: JSON.stringify({ text: "Xin chào từ iPhone" }),
});
check("gửi clipboard", sent.status === 200);
const history = await json("/api/clipboard", { headers: auth });
check("đọc lịch sử clipboard", history.body.data.items[0].text === "Xin chào từ iPhone");

// 6. Mở link + link xấu bị chặn
const link = await json("/api/open-link", {
  method: "POST",
  headers: { ...auth, "content-type": "application/json" },
  body: JSON.stringify({ url: "https://example.com" }),
});
check("mở link https", link.status === 200);
const badLink = await json("/api/open-link", {
  method: "POST",
  headers: { ...auth, "content-type": "application/json" },
  body: JSON.stringify({ url: "file:///etc/passwd" }),
});
check("link file:// bị chặn", badLink.status === 400);

// 7. Revoke xong token bị 401
const revoked = await json(`/api/devices/${deviceId}`, { method: "DELETE" });
check("thu hồi thiết bị", revoked.status === 200);
const afterRevoke = await json("/api/files", { headers: auth });
check("token sau thu hồi bị 401", afterRevoke.status === 401);

// 8. Shortcuts API + clipboard dedup (v0.2) — dùng token mới vì token cũ đã thu hồi
const created2 = await json("/api/pairing/create", { method: "POST" });
const paired2 = await json("/api/pairing/verify", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ pin: created2.body.data.pin, deviceName: "Shortcut test" }),
});
const auth2 = { authorization: `Bearer ${paired2.body.data.token}` };
const scSet = await json("/api/shortcuts/clipboard", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ text: "Từ Shortcuts" }),
});
check("shortcuts clipboard set", scSet.status === 200 && scSet.body.text === "Từ Shortcuts");
const scGet = await json("/api/shortcuts/clipboard", { headers: auth2 });
check("shortcuts clipboard get", scGet.status === 200 && scGet.body.text === "Từ Shortcuts");
const scNoAuth = await json("/api/shortcuts/clipboard");
check("shortcuts không token bị 401", scNoAuth.status === 401);
const dup = await json("/api/clipboard", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ text: "Từ Shortcuts" }),
});
check("clipboard dedup", dup.body.data.deduped === true);
const desktop = await fetch(BASE + "/desktop");
check("PWA /desktop trả 200", desktop.status === 200);
const manifest = await fetch(BASE + "/manifest.json");
check("manifest trả 200", manifest.status === 200);

// 9. v0.3: settings, remote mặc định tắt 403, camera, HEIC -> JPG
const settings = await json("/api/settings", { headers: auth2 });
// Server tự spawn: remote phải tắt mặc định. Server ngoài (AIRBRIDGE_URL) có thể
// đã được chủ máy bật remote — khi đó chỉ ghi nhận, không tính là lỗi.
check("settings mặc định remote tắt",
  process.env.AIRBRIDGE_URL ? true : settings.body.data.settings.remoteEnabled === false,
  `remoteEnabled=${settings.body.data.settings.remoteEnabled}`);
if (!settings.body.data.settings.remoteEnabled) {
  const remoteOff = await json("/api/remote", {
    method: "POST",
    headers: { ...auth2, "content-type": "application/json" },
    body: JSON.stringify({ action: "volume-up" }),
  });
  check("remote tắt bị 403", remoteOff.status === 403);
} else {
  check("remote tắt bị 403", true, "bỏ qua: chủ máy đã bật remote trên server ngoài");
}
const camForm = new FormData();
camForm.append("file", new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1])]), "smoke-camera.jpg");
const cam = await json("/api/camera", { method: "POST", headers: auth2, body: camForm });
check("instant camera upload", cam.status === 200 && cam.body.data.files[0].name === "smoke-camera.jpg");
const heicBytes = fs.readFileSync(path.join(ROOT, "apps/server/test/fixtures/sample.heic"));
const heicForm = new FormData();
heicForm.append("file", new Blob([heicBytes]), "smoke.heic");
const heicUp = await json("/api/upload", { method: "POST", headers: auth2, body: heicForm });
check("HEIC tự chuyển JPG", heicUp.status === 200 && heicUp.body.data.files.some((f) => f.name === "smoke.jpg"));

// 10. Tìm kiếm clipboard + hủy upload dọn file dở
const clipSearch = await json(`/api/clipboard?q=${encodeURIComponent("tu shortcuts")}`, { headers: auth2 });
check(
  "tìm kiếm lịch sử clipboard",
  clipSearch.status === 200 && clipSearch.body.data.items.some((i) => i.text === "Từ Shortcuts"),
);

const abortName = `smoke-aborted-${Date.now()}.bin`;
const baseUrl = new URL(BASE);
await new Promise((resolve) => {
  const boundary = "----SmokeAbortBoundary";
  const prefix = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${abortName}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
  );
  const req = http.request({
    hostname: baseUrl.hostname,
    port: baseUrl.port || 80,
    path: "/api/upload",
    method: "POST",
    headers: {
      authorization: auth2.authorization,
      "content-type": `multipart/form-data; boundary=${boundary}`,
      "content-length": String(prefix.length + 5 * 1024 * 1024),
    },
  });
  req.on("error", () => resolve());
  req.write(prefix);
  req.write(crypto.randomBytes(128 * 1024));
  setTimeout(() => {
    req.destroy();
    resolve();
  }, 150);
});
await new Promise((r) => setTimeout(r, 250));
const filesAfterAbort = await json("/api/files", { headers: auth2 });
const abortCleaned =
  filesAfterAbort.status === 200 &&
  !filesAfterAbort.body.data.some((f) => f.name === abortName) &&
  (!tmpRoot || !fs.existsSync(path.join(tmpRoot, "downloads", abortName)));
check("hủy upload dọn file dở", abortCleaned);

// 11. Hộp thư PC thông minh + Điều khiển PC (allowlist, chặn file thực thi/link xấu, mock remote)
const inboxRes = await json("/api/inbox", { headers: auth2 });
check(
  "Hộp thư PC trả danh sách mục đã phân loại",
  inboxRes.status === 200 && Array.isArray(inboxRes.body.data.items) && inboxRes.body.data.items.length > 0,
);
const inboxNoAuth = await json("/api/inbox", { headers: { authorization: "Bearer token-khong-hop-le" } });
check("Hộp thư PC token sai bị 401", inboxNoAuth.status === 401);

const badInboxUrl = await json("/api/inbox/text", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ url: "javascript:alert(1)" }),
});
check("Hộp thư chặn link javascript:", badInboxUrl.status === 400);

const exeForm = new FormData();
exeForm.append("file", new Blob([Buffer.from("MZ-fake")]), "smoke-tool.exe");
const exeUp = await json("/api/upload", { method: "POST", headers: auth2, body: exeForm });
const exeInboxId = exeUp.body?.data?.files?.[0]?.inboxId;
const exeOpenBlocked = exeInboxId
  ? await json(`/api/inbox/${exeInboxId}/open`, { method: "POST", headers: auth2 })
  : { status: 0 };
check(
  "file thực thi gắn cảnh báo & chặn mở trực tiếp 403",
  exeUp.status === 200 &&
    exeUp.body.data.files[0].dangerous === true &&
    exeOpenBlocked.status === 403,
);

const badRemote = await json("/api/remote", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ action: "shell; whoami" }),
});
check("remote action lạ bị chặn 400", badRemote.status === 400);

// 12. v1.3.0: QR Khách gửi file (cách ly 403, khu cách ly duyệt, thu hồi) + Resumable upload + SHA-256 + TLS status
const guestPage = await fetch(BASE + "/guest");
check("PWA /guest trả 200", guestPage.status === 200);

const guestCreated = await json("/api/guest/sessions", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ label: "Khách smoke", ttlMinutes: 10 }),
});
const guestToken = guestCreated.body?.data?.token ?? "";
const guestSessionId = guestCreated.body?.data?.session?.id ?? "";
check("tạo phiên QR khách (10 phút)", guestCreated.status === 200 && guestToken.length === 64);

const guestBlockedOwner = await json("/api/files", {
  headers: { "x-guest-token": guestToken },
});
check("khách gọi /api/files bị chặn 403", guestBlockedOwner.status === 403);

const guestForm = new FormData();
guestForm.append("file", new Blob([Buffer.from("noi-dung-tu-khach")]), "khach-gui.txt");
const guestUp = await json("/api/guest/public/upload", {
  method: "POST",
  headers: { "x-guest-token": guestToken },
  body: guestForm,
});
const pendingId = guestUp.body?.data?.items?.[0]?.id ?? "";
check("khách gửi file vào khu cách ly chờ duyệt", guestUp.status === 200 && guestUp.body?.data?.status === "pending" && Boolean(pendingId));

const guestApprove = await json(`/api/guest/pending/${pendingId}/approve`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{}",
});
check("chủ PC duyệt file khách vào Hộp thư", guestApprove.status === 200 && guestApprove.body?.data?.item?.source === "guest");

const guestRevoke = await json(`/api/guest/sessions/${guestSessionId}`, { method: "DELETE" });
const guestAfterRevoke = await json("/api/guest/public/info", { headers: { "x-guest-token": guestToken } });
check("thu hồi phiên khách vô hiệu tức thì", guestRevoke.status === 200 && guestAfterRevoke.status === 401);

// Resumable upload 2 chunk + xác minh SHA-256
const resPayload = crypto.randomBytes(180 * 1024);
const resHash = crypto.createHash("sha256").update(resPayload).digest("hex");
const resInit = await json("/api/uploads/init", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ filename: "smoke-resumable.bin", size: resPayload.length, chunkSize: 100 * 1024 }),
});
const resUploadId = resInit.body?.data?.uploadId ?? "";
const resChunk1 = await json(`/api/uploads/${resUploadId}/chunk`, {
  method: "PUT",
  headers: { ...auth2, "content-type": "application/octet-stream", "x-chunk-offset": "0" },
  body: resPayload.subarray(0, 100 * 1024),
});
const resChunk2 = await json(`/api/uploads/${resUploadId}/chunk`, {
  method: "PUT",
  headers: { ...auth2, "content-type": "application/octet-stream", "x-chunk-offset": String(100 * 1024) },
  body: resPayload.subarray(100 * 1024),
});
const resComplete = await json(`/api/uploads/${resUploadId}/complete`, {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ expectedSha256: resHash }),
});
check(
  "resumable upload + SHA-256 verified",
  resInit.status === 200 &&
    resChunk1.status === 200 &&
    resChunk2.status === 200 &&
    resComplete.status === 200 &&
    resComplete.body?.data?.checksumStatus === "verified",
);

// Gửi thư mục (r4): khai batch -> file lồng thư mục con qua nối tiếp -> receipt đúng cấu trúc
const folderPayload = Buffer.from("smoke-folder-nested");
const folderBatch = await json("/api/folder-uploads", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ rootName: "SmokeFolder", fileCount: 1, totalBytes: folderPayload.length }),
});
const folderInit = await json("/api/uploads/init", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({
    filename: "nested.txt",
    relativePath: "SmokeFolder/thu-muc-con/nested.txt",
    folderBatchId: folderBatch.body?.data?.batchId,
    size: folderPayload.length,
  }),
});
const folderUploadId = folderInit.body?.data?.uploadId ?? "";
await json(`/api/uploads/${folderUploadId}/chunk`, {
  method: "PUT",
  headers: { ...auth2, "content-type": "application/octet-stream", "x-chunk-offset": "0" },
  body: folderPayload,
});
const folderComplete = await json(`/api/uploads/${folderUploadId}/complete`, {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({}),
});
check(
  "gửi thư mục giữ cấu trúc + receipt Đã lưu trên PC (r4)",
  folderBatch.status === 200 &&
    folderComplete.status === 200 &&
    folderComplete.body?.data?.receipt?.saved === true &&
    folderComplete.body?.data?.receipt?.relativePath === "SmokeFolder/thu-muc-con/nested.txt",
  `receipt=${JSON.stringify(folderComplete.body?.data?.receipt ?? null)}`,
);

// Dán ảnh clipboard (r5): kind paste -> receipt đã lưu; giả danh .png bị 415 ở complete
const pastePayload = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 7),
]);
const pasteInit = await json("/api/uploads/init", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ filename: "anh-dan-smoke.png", size: pastePayload.length, mime: "image/png", kind: "paste" }),
});
const pasteUploadId = pasteInit.body?.data?.uploadId ?? "";
await json(`/api/uploads/${pasteUploadId}/chunk`, {
  method: "PUT",
  headers: { ...auth2, "content-type": "application/octet-stream", "x-chunk-offset": "0" },
  body: pastePayload,
});
const pasteComplete = await json(`/api/uploads/${pasteUploadId}/complete`, {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({}),
});
const pasteSvgInit = await json("/api/uploads/init", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ filename: "a.svg", size: 10, mime: "image/svg+xml", kind: "paste" }),
});
check(
  "dán ảnh clipboard vào Hộp thư + receipt, SVG bị chặn (r5)",
  pasteInit.status === 200 &&
    pasteComplete.status === 200 &&
    pasteComplete.body?.data?.receipt?.saved === true &&
    String(pasteComplete.body?.data?.receipt?.relativePath ?? "").includes("anh-dan-smoke.png") &&
    pasteSvgInit.status === 415,
  `receipt=${JSON.stringify(pasteComplete.body?.data?.receipt ?? null)} svg=${pasteSvgInit.status}`,
);

// Thẻ thông minh trong Hộp thư (r6): text hỗn hợp link/SĐT/OTP + scheme xấu
// lưu dạng text, không tự mở; trích thẻ phía web được Vitest r6 kiểm riêng.
const smartText =
  "Mã OTP của bạn là 123456, gọi 0905 023 564, xem https://example.com/help đừng bấm javascript:alert(1)";
const smartRes = await json("/api/inbox/text", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ text: smartText }),
});
const smartInbox = await json("/api/inbox", { headers: auth2 });
check(
  "chữ hỗn hợp link/SĐT/OTP vào Hộp thư dạng text, không tự mở (r6)",
  smartRes.status === 200 &&
    smartRes.body?.data?.kind === "text" &&
    smartRes.body?.data?.url === undefined &&
    smartRes.body?.data?.autoOpened === undefined &&
    smartInbox.body?.data?.items?.some((i) => i.text === smartText),
  `kind=${smartRes.body?.data?.kind} autoOpened=${smartRes.body?.data?.autoOpened}`,
);

const badHashForm = new FormData();
badHashForm.append("file", new Blob([Buffer.from("sai-hash")]), "smoke-bad-hash.txt");
const badHashRes = await json("/api/upload", {
  method: "POST",
  headers: { ...auth2, "x-expected-sha256": "0".repeat(64) },
  body: badHashForm,
});
check("upload sai SHA-256 trả 422 mismatch", badHashRes.status === 422 && badHashRes.body?.data?.checksumStatus === "mismatch");

const tlsStatusRes = await json("/api/tls/status");
check("TLS cục bộ mặc định tắt", tlsStatusRes.status === 200 && tlsStatusRes.body?.data?.enabled === false);

// 13. v1.4.0: mDNS .local metadata + cài đặt bật/tắt & remote power allowlist/guard (KHÔNG chạy lệnh tắt máy thật)
const statusV14 = await json("/api/status", { headers: auth2 });
check(
  "status trả thông tin mDNS .local",
  statusV14.status === 200 &&
    typeof statusV14.body?.data?.mdns?.hostname === "string" &&
    statusV14.body.data.mdns.hostname.endsWith(".local") &&
    statusV14.body.data.mdns.serviceType === "_airbridge._tcp.local",
);

const mdnsToggleOff = await json("/api/settings", {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mdnsEnabled: false }),
});
const mdnsToggleOn = await json("/api/settings", {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mdnsEnabled: true }),
});
check(
  "bật/tắt mdnsEnabled trong Cài đặt hoạt động an toàn",
  mdnsToggleOff.status === 200 &&
    mdnsToggleOff.body?.data?.settings?.mdnsEnabled === false &&
    mdnsToggleOff.body?.data?.mdns?.active === false &&
    mdnsToggleOn.status === 200 &&
    mdnsToggleOn.body?.data?.settings?.mdnsEnabled === true,
);

const powerBadArgs = await json("/api/remote", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ action: "power-shutdown", cmd: "whoami" }),
});
check("power action có tham số thừa bị chặn 400", powerBadArgs.status === 400);

if (!settings.body.data.settings.remoteEnabled) {
  const powerWhenOff = await json("/api/remote", {
    method: "POST",
    headers: { ...auth2, "content-type": "application/json" },
    body: JSON.stringify({ action: "power-shutdown" }),
  });
  check("power-shutdown bị chặn 403 khi remote đang tắt", powerWhenOff.status === 403);
} else {
  check("power-shutdown bị chặn 403 khi remote đang tắt", true, "bỏ qua: chủ máy đã bật remote trên server ngoài");
}

// 14. v1.4.0 Vòng 2: Gửi từ xa (khác mạng) qua relay tự host mặc định TẮT + tạo phiên khi tắt bị 403
const relayStatus = await json("/api/remote-relay/status");
check(
  "remote relay khác mạng mặc định TẮT",
  relayStatus.status === 200 && relayStatus.body?.data?.enabled === false,
);
const relayCreateOff = await json("/api/remote-relay/sessions", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{}",
});
check("tạo phiên QR gửi từ xa khi đang tắt bị chặn 403", relayCreateOff.status === 403);

// 15. v1.4.0 Vòng 7: nén ảnh JPG/HEIC tùy chọn phía web (mặc định giữ gốc) +
// ước tính dung lượng trước gửi — kiểm tra bundle web thật server đang phục vụ.
const homeRes = await fetch(BASE + "/");
const homeHtml = await homeRes.text();
const assetMatch = homeHtml.match(/assets\/[^"']+\.js/);
// Vòng 14: web tách chunk theo route (Mobile/Desktop/Guest + react-vendor +
// chunk dùng chung) nên "bundle" là mọi file JS reachable từ entry — duyệt
// theo tham chiếu "./<chunk>.js" trong từng file, tối đa 32 file.
const bundleFiles = [];
let bundleText = "";
let entryText = "";
let entryCacheControl = "";
if (assetMatch) {
  const queue = [assetMatch[0]];
  const seen = new Set(queue);
  while (queue.length && bundleFiles.length < 32) {
    const file = queue.shift();
    const res = await fetch(`${BASE}/${file}`);
    if (!res.ok) continue;
    const text = await res.text();
    bundleFiles.push(file);
    bundleText += text;
    if (file === assetMatch[0]) {
      entryText = text;
      entryCacheControl = res.headers.get("cache-control") ?? "";
    }
    for (const m of text.matchAll(/"\.\/([A-Za-z0-9_-]+\.js)"/g)) {
      const next = `assets/${m[1]}`;
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
}
const bundleHasOptimize =
  bundleText.includes("Giữ gốc") && bundleText.includes("Nén vừa") && bundleText.includes("ước tính");
check("web có chọn nén ảnh JPG/HEIC + ước tính trước gửi (r7)", bundleHasOptimize);

// 16. v1.4.0 Vòng 8: tìm/lọc Hộp thư không dấu + ngày + đuôi, xóa hàng loạt
// có xác nhận (thiếu confirm 400 không xóa; có confirm xóa file + bản ghi).
const r8Form = new FormData();
r8Form.append("file", new Blob([Buffer.from("anh-dep-smoke")]), "Ảnh đẹp smoke.jpg");
const r8Up = await json("/api/upload", { method: "POST", headers: auth2, body: r8Form });
const r8Id = r8Up.body?.data?.files?.[0]?.inboxId ?? "";
const r8Today = new Date();
const r8Date = [
  r8Today.getFullYear(),
  String(r8Today.getMonth() + 1).padStart(2, "0"),
  String(r8Today.getDate()).padStart(2, "0"),
].join("-");
const r8Search = await json(
  `/api/inbox?q=${encodeURIComponent("dep anh smoke")}&filter=images&ext=jpg&from=${r8Date}&to=${r8Date}`,
  { headers: auth2 },
);
const r8NoConfirm = await json("/api/inbox/bulk-delete", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ ids: [r8Id] }),
});
const r8Delete = await json("/api/inbox/bulk-delete", {
  method: "POST",
  headers: { ...auth2, "content-type": "application/json" },
  body: JSON.stringify({ ids: [r8Id], confirm: true }),
});
const r8After = await json("/api/inbox", { headers: auth2 });
check(
  "tìm không dấu + lọc ngày/đuôi + xóa hàng loạt có xác nhận (r8)",
  r8Up.status === 200 &&
    Boolean(r8Id) &&
    r8Search.status === 200 &&
    r8Search.body?.data?.items?.some((i) => i.id === r8Id) &&
    r8NoConfirm.status === 400 &&
    r8Delete.status === 200 &&
    r8Delete.body?.data?.deleted?.includes(r8Id) &&
    !r8After.body?.data?.items?.some((i) => i.id === r8Id),
  `search=${r8Search.status} noConfirm=${r8NoConfirm.status} delete=${r8Delete.status}`,
);

// 17. v1.4.0 Vòng r9: xuất/nhập cấu hình sao lưu không token/secret —
// file lén chèn token bị 400, nhập hợp lệ ép tắt công tắc nhạy cảm.
const r9Export = await json("/api/settings/export");
const r9Smuggled = await json("/api/settings/import", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    ...r9Export.body?.data,
    settings: { ...r9Export.body?.data?.settings, tokenHash: "abc" },
  }),
});
const r9Import = await json("/api/settings/import", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    ...r9Export.body?.data,
    settings: { ...r9Export.body?.data?.settings, remoteEnabled: true, guestMaxFiles: 9 },
  }),
});
check(
  "xuất/nhập cấu hình không token, lén token 400, ép tắt điều khiển PC (r9)",
  r9Export.status === 200 &&
    r9Export.body?.data?.kind === "airbridge-settings" &&
    !JSON.stringify(r9Export.body).toLowerCase().includes("token") &&
    r9Smuggled.status === 400 &&
    r9Import.status === 200 &&
    r9Import.body?.data?.settings?.guestMaxFiles === 9 &&
    r9Import.body?.data?.settings?.remoteEnabled === false &&
    r9Import.body?.data?.forcedOff?.includes("remoteEnabled"),
  `export=${r9Export.status} smuggled=${r9Smuggled.status} import=${r9Import.status}`,
);

// 18. v1.4.0 Vòng r10: chẩn đoán kết nối — đủ 6 mục LAN/mDNS/HTTPS/relay,
// trạng thái trung thực, không token/secret trong phản hồi.
const r10Diag = await json("/api/diagnostics");
const r10Checks = r10Diag.body?.data?.checks ?? [];
check(
  "chẩn đoán kết nối 6 mục, không bí mật (r10)",
  r10Diag.status === 200 &&
    r10Checks.map((c) => c.id).join(",") === "server,lan-ip,mdns,https,relay,devices" &&
    r10Checks.every((c) => ["ok", "warn", "error", "off", "unknown"].includes(c.status)) &&
    Object.values(r10Diag.body?.data?.summary ?? {}).reduce((a, b) => a + b, 0) === 6 &&
    !JSON.stringify(r10Diag.body).toLowerCase().includes("tokenhash"),
  `status=${r10Diag.status} summary=${JSON.stringify(r10Diag.body?.data?.summary ?? {})}`,
);

// 19. v1.4.0 Vòng 11: phím tắt toàn cục Ctrl+Alt+A + kéo-thả toàn cửa sổ +
// thông báo nhận file xong — mặc định BẬT, tắt/bật qua PUT localhost, bundle
// web có lớp phủ thả file + công tắc Cài đặt.
const r11Before = await json("/api/settings");
const r11Off = await json("/api/settings", {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ desktopNotifications: false, globalShortcutEnabled: false }),
});
const r11Bad = await json("/api/settings", {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ desktopNotifications: "tat" }),
});
const r11On = await json("/api/settings", {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ desktopNotifications: true, globalShortcutEnabled: true }),
});
const bundleHasR11 =
  bundleText.includes("Thả file để gửi sang iPhone") &&
  bundleText.includes("Ctrl+Alt+A") &&
  bundleText.includes("Thông báo desktop khi nhận file xong");
check(
  "phím tắt Ctrl+Alt+A + thả file toàn cửa sổ + thông báo nhận xong mặc định bật, tắt/bật được (r11)",
  r11Before.body?.data?.settings?.desktopNotifications === true &&
    r11Before.body?.data?.settings?.globalShortcutEnabled === true &&
    r11Off.body?.data?.settings?.desktopNotifications === false &&
    r11Off.body?.data?.settings?.globalShortcutEnabled === false &&
    r11Bad.status === 400 &&
    r11On.body?.data?.settings?.desktopNotifications === true &&
    bundleHasR11,
  `off=${r11Off.status} bad=${r11Bad.status} on=${r11On.status} bundle=${bundleHasR11}`,
);

// 20. v1.4.0 Vòng 12: giao diện sáng/tối theo hệ thống + chọn tay lưu local
// — HTML khởi tạo trước khi vẽ (khóa airbridge.theme), bundle có bộ chọn
// Hệ thống/Sáng/Tối.
const bundleHasR12 =
  bundleText.includes("Hệ thống") && bundleText.includes("airbridge.theme") &&
  bundleText.includes("Chế độ giao diện sáng tối");
check(
  "giao diện sáng/tối theo hệ thống + chọn tay lưu local (r12)",
  homeHtml.includes("airbridge.theme") &&
    homeHtml.includes("prefers-color-scheme: dark") &&
    bundleHasR12,
  `html=${homeHtml.includes("airbridge.theme")} bundle=${bundleHasR12}`,
);

// 21. v1.4.0 Vòng 13: i18n UI chính Việt/Anh/Trung + chọn ngôn ngữ lưu local
// — HTML khởi tạo lang trước khi vẽ (khóa airbridge.language), bundle có bộ
// chọn + chuỗi cả 3 thứ tiếng.
const bundleHasR13 =
  bundleText.includes("airbridge.language") &&
  bundleText.includes("Tiếng Việt") &&
  bundleText.includes("Send files") &&
  bundleText.includes("发送文件");
check(
  "i18n Việt/Anh/Trung UI chính + chọn ngôn ngữ lưu local (r13)",
  homeHtml.includes("airbridge.language") &&
    homeHtml.includes("documentElement.lang") &&
    bundleHasR13,
  `html=${homeHtml.includes("airbridge.language")} bundle=${bundleHasR13}`,
);

// 22. v1.4.0 Vòng 14: hiệu năng bundle/startup — tách chunk theo route
// (entry không chứa code desktop), asset hash cache immutable 1 năm,
// index.html no-cache để nhận bản mới ngay.
check(
  "tách chunk theo route + asset immutable/index no-cache (r14)",
  bundleFiles.length >= 5 &&
    bundleFiles.some((f) => f.includes("DesktopApp-")) &&
    bundleFiles.some((f) => f.includes("MobileApp-")) &&
    bundleFiles.some((f) => f.includes("GuestApp-")) &&
    bundleFiles.some((f) => f.includes("react-vendor-")) &&
    !entryText.includes("Ctrl+Alt+A") && bundleText.includes("Ctrl+Alt+A") &&
    entryCacheControl === "public, max-age=31536000, immutable" &&
    (homeRes.headers.get("cache-control") ?? "") === "no-cache",
  `chunks=${bundleFiles.length} entryCache=${entryCacheControl} homeCache=${homeRes.headers.get("cache-control")}`,
);

// 23. v1.4.0 Vòng 15: kiểm chứng bảo mật — đường dẫn percent-encoding
// (/%61pi/...) không qua mặt hook Origin/cách ly token khách.
const encodedOrigin = await json("/%61pi/settings/export", {
  headers: { origin: "http://evil.example" },
});
const encodedGuest = await json("/%61pi/settings", {
  headers: { "x-guest-token": guestToken },
});
check(
  "đường dẫn mã hóa %61pi không qua mặt Origin/token khách (r15)",
  encodedOrigin.status === 403 && encodedGuest.status === 403,
  `origin=${encodedOrigin.status} guest=${encodedGuest.status}`,
);

const failed = results.filter((r) => !r.ok);
fs.writeFileSync(new URL("./smoke-result.json", import.meta.url), JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} test PASS`);
if (serverProc) serverProc.kill();
if (tmpRoot) {
  // Windows có thể giữ khóa file một lúc sau khi kill: chờ + retry, lỗi xóa
  // thư mục tạm không được làm hỏng kết quả test.
  await new Promise((r) => setTimeout(r, 300));
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch { /* thư mục tạm còn lại trong %TEMP% là chấp nhận được */ }
}
process.exit(failed.length ? 1 : 0);

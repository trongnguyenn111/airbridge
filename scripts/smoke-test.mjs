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

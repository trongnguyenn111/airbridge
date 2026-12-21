// Kiểm chứng AirBridge v0.1 bằng HTTP thật. Chạy server trước, rồi: node scripts/smoke-test.mjs
import crypto from "node:crypto";
import fs from "node:fs";

const BASE = process.env.AIRBRIDGE_URL ?? "http://127.0.0.1:8765";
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
check("upload 20MB", upload.status === 200 && upload.body.data.files[0].size === size,
  `${(size / 1048576 / uploadSec).toFixed(1)} MB/s trong ${uploadSec.toFixed(2)}s`);
const savedName = upload.body.data.files[0].name;

const t1 = performance.now();
const download = await fetch(`${BASE}/api/files/${encodeURIComponent(savedName)}`, { headers: auth });
const downloaded = Buffer.from(await download.arrayBuffer());
const downloadSec = (performance.now() - t1) / 1000;
const hashAfter = crypto.createHash("sha256").update(downloaded).digest("hex");
check("tải về hash khớp", download.status === 200 && hashAfter === hashBefore,
  `${(size / 1048576 / downloadSec).toFixed(1)} MB/s`);
const range = await fetch(`${BASE}/api/files/${encodeURIComponent(savedName)}`, {
  headers: { ...auth, range: "bytes=0-99" },
});
check("Range 206", range.status === 206 && (await range.arrayBuffer()).byteLength === 100);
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

const failed = results.filter((r) => !r.ok);
fs.writeFileSync(new URL("./smoke-result.json", import.meta.url), JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} test PASS`);
process.exit(failed.length ? 1 : 0);

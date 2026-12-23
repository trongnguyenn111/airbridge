// Vòng 14 (Muse Spark viết): rà hiệu năng bundle/startup, tối ưu đo
// trước/sau (số đo ghi ở CHANGELOG/README). Rà soát trước: web là 1 chunk JS
// 545.319 byte chứa cả Mobile+Desktop+Guest (điện thoại tải cả code desktop +
// thư viện QR), server nạp heic-convert/libheif-js ngay khi khởi động dù chưa
// có file HEIC nào, file tĩnh hash không có cache immutable, tsc chạy lại từ
// đầu mỗi lần. Test khóa: tách chunk theo route, nạp lười HEIC vẫn chuyển
// thật, header cache đúng từng loại file, tsc incremental chỉ ở bản noEmit.
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { staticCacheControl } from "../src/app.js";
import { convertHeicFileToJpeg, isHeicFilename } from "../src/heic.js";
import { makeApp } from "./helpers.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const HEIC_FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "fixtures/sample.heic");

describe("r14 hiệu năng bundle/startup", () => {
  it("App tách chunk theo route bằng React.lazy, không import tĩnh 3 giao diện", () => {
    const app = read("apps/web/src/App.tsx");
    for (const name of ["DesktopApp", "GuestApp", "MobileApp"]) {
      expect(app).toContain(`lazy(() => import('./components/${name}'))`);
      expect(app).not.toContain(`import ${name} from`);
    }
    expect(app).toContain("Suspense");
    expect(app).toContain("common.loading");
  });

  it("vite tách react-vendor riêng + tắt báo cáo gzip khi build", () => {
    const config = read("apps/web/vite.config.ts");
    expect(config).toContain("manualChunks");
    expect(config).toContain("react-vendor");
    expect(config).toContain("reportCompressedSize: false");
  });

  it("heic-convert nạp lười: không import tĩnh, chỉ dynamic import khi chuyển", () => {
    const heic = read("apps/server/src/heic.ts");
    expect(heic).not.toMatch(/^import convert from "heic-convert";/m);
    expect(heic).toContain('import("heic-convert")');
    expect(isHeicFilename("IMG_1.HEIC")).toBe(true);
    expect(isHeicFilename("IMG_1.jpg")).toBe(false);
  });

  it("chuyển HEIC thật qua đường nạp lười, gọi lần hai dùng lại bộ nạp", async () => {
    const dir = await mkdtemp(join(tmpdir(), "airbridge-r14-heic-"));
    try {
      for (const name of ["a.jpg", "b.jpg"]) {
        const dest = join(dir, name);
        const size = await convertHeicFileToJpeg(HEIC_FIXTURE, dest);
        const jpeg = await readFile(dest);
        expect(size).toBe(jpeg.length);
        expect(jpeg.length).toBeGreaterThan(3);
        expect([jpeg[0], jpeg[1], jpeg[2]]).toEqual([0xff, 0xd8, 0xff]);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("staticCacheControl: asset hash immutable 1 năm, còn lại no-cache", () => {
    const immutable = "public, max-age=31536000, immutable";
    expect(staticCacheControl("/srv/web/dist/assets/index-AbC123.js")).toBe(immutable);
    expect(staticCacheControl("/srv/web/dist/assets/index-AbC123.css")).toBe(immutable);
    // Đường dẫn Windows dùng dấu gạch ngược.
    expect(staticCacheControl("C:\\AirBridge\\web\\dist\\assets\\MobileApp-XyZ.js")).toBe(
      immutable,
    );
    for (const p of [
      "/srv/web/dist/index.html",
      "/srv/web/dist/sw.js",
      "/srv/web/dist/manifest.json",
      "/srv/web/dist/icons/icon.png",
      "/srv/web/dist/assets2/index.js",
      "/srv/web/dist/my-assets/index.js",
    ]) {
      expect(staticCacheControl(p)).toBe("no-cache");
    }
  });

  it("integration: server phục vụ asset immutable, index/sw/fallback no-cache", async () => {
    const webDist = await mkdtemp(join(tmpdir(), "airbridge-r14-web-"));
    await mkdir(join(webDist, "assets"), { recursive: true });
    await writeFile(join(webDist, "index.html"), "<!doctype html><title>AirBridge</title>");
    await writeFile(join(webDist, "assets/app-AbC123.js"), "console.log(1)");
    await writeFile(join(webDist, "sw.js"), "self.addEventListener('fetch',()=>{})");
    const ctx = await makeApp({ webDist });
    try {
      const asset = await ctx.app.inject({ method: "GET", url: "/assets/app-AbC123.js" });
      expect(asset.statusCode).toBe(200);
      expect(asset.headers["cache-control"]).toBe("public, max-age=31536000, immutable");

      for (const url of ["/", "/index.html", "/sw.js", "/desktop", "/guest"]) {
        const res = await ctx.app.inject({ method: "GET", url });
        expect(res.statusCode).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-cache");
      }
    } finally {
      await ctx.cleanup();
      await rm(webDist, { recursive: true, force: true });
    }
  });

  it("tsc incremental chỉ ở cấu hình noEmit (web + server typecheck)", () => {
    const web = JSON.parse(read("apps/web/tsconfig.json")) as {
      compilerOptions: Record<string, unknown>;
    };
    expect(web.compilerOptions.noEmit).toBe(true);
    expect(web.compilerOptions.incremental).toBe(true);
    expect(String(web.compilerOptions.tsBuildInfoFile)).toContain("node_modules/.cache");

    const server = JSON.parse(read("apps/server/tsconfig.json")) as {
      compilerOptions: Record<string, unknown>;
    };
    expect(server.compilerOptions.noEmit).toBe(true);
    expect(server.compilerOptions.incremental).toBe(true);
    expect(String(server.compilerOptions.tsBuildInfoFile)).toContain("node_modules/.cache");

    // Bản build emit KHÔNG incremental: xóa dist mà còn tsbuildinfo cũ sẽ
    // khiến tsc bỏ qua emit và mất dist.
    const serverBuild = read("apps/server/tsconfig.build.json");
    expect(serverBuild).not.toContain("incremental");
  });
});

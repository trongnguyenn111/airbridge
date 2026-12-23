// Vòng 12 (Muse Spark viết): giao diện sáng/tối theo hệ thống + chọn tay
// lưu localStorage, rà tương phản và vùng bấm 44px. Rà soát trước: app chỉ
// có nền tối cứng (color-scheme: dark), chưa có lựa chọn/lưu trữ; vài nút
// 36–40px còn sót. Test khóa logic thuần, tương phản WCAG đo thật từ bảng
// màu, và quét source để không nút nào tụt dưới 44px. Hiển thị thật trên
// iPhone/Dell chưa đo.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  applyTheme,
  contrastRatio,
  loadThemePreference,
  parseThemePreference,
  resolveTheme,
  saveThemePreference,
  THEME_COLORS,
  THEME_LABELS,
  THEME_PREFERENCES,
  THEME_STORAGE_KEY,
  THEME_TEXT_PAIRS,
} from "../../web/src/theme.js";

const webSrc = join(dirname(fileURLToPath(import.meta.url)), "../../web/src");

describe("r12 lựa chọn giao diện sáng/tối", () => {
  it("mặc định theo hệ thống; chọn tay thắng hệ thống cả hai chiều", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("giá trị lạ/hỏng trong storage về hệ thống, không vỡ giao diện", () => {
    for (const raw of [null, undefined, "", "auto", "LIGHT", 42, {}, []]) {
      expect(parseThemePreference(raw)).toBe("system");
    }
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
    expect(THEME_PREFERENCES).toEqual(["system", "light", "dark"]);
    expect(THEME_LABELS).toEqual({ system: "Hệ thống", light: "Sáng", dark: "Tối" });
  });

  it("lưu/đọc localStorage đúng khóa; storage bị chặn thì báo false, không ném lỗi", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    expect(loadThemePreference(storage)).toBe("system");
    expect(saveThemePreference("light", storage)).toBe(true);
    expect(store.get(THEME_STORAGE_KEY)).toBe("light");
    expect(loadThemePreference(storage)).toBe("light");
    expect(saveThemePreference("system", storage)).toBe(true);
    expect(loadThemePreference(storage)).toBe("system");

    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadThemePreference(blocked)).toBe("system");
    expect(saveThemePreference("dark", blocked)).toBe(false);
    expect(loadThemePreference(null)).toBe("system");
    expect(saveThemePreference("dark", null)).toBe(false);
  });

  it("applyTheme đặt data-theme/preference/color-scheme/theme-color khớp nhau", () => {
    const meta = { content: "", setAttribute(_k: string, v: string) { this.content = v; } };
    const doc = {
      documentElement: { dataset: {} as Record<string, string>, style: { colorScheme: "" } },
      querySelector: () => meta,
    };

    expect(applyTheme("system", false, doc)).toBe("light");
    expect(doc.documentElement.dataset).toEqual({ theme: "light", themePreference: "system" });
    expect(doc.documentElement.style.colorScheme).toBe("light");
    expect(meta.content).toBe(THEME_COLORS.light);

    expect(applyTheme("dark", false, doc)).toBe("dark");
    expect(doc.documentElement.dataset).toEqual({ theme: "dark", themePreference: "dark" });
    expect(doc.documentElement.style.colorScheme).toBe("dark");
    expect(meta.content).toBe(THEME_COLORS.dark);
  });
});

describe("r12 tương phản WCAG đo thật", () => {
  it("contrastRatio khớp mốc đã biết (đen/trắng = 21, cùng màu = 1)", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#fff", "#ffffff")).toBeCloseTo(1, 5);
    expect(contrastRatio("#0f172a", "#f4f7fb")).toBeGreaterThan(15);
  });

  it("chữ chính + chữ phụ đạt ≥ 4.5:1 trên nền và thẻ ở cả sáng lẫn tối", () => {
    for (const theme of ["light", "dark"] as const) {
      const pair = THEME_TEXT_PAIRS[theme];
      for (const bg of [pair.background, pair.surface]) {
        expect(contrastRatio(pair.text, bg), `${theme} text`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(pair.muted, bg), `${theme} muted`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("chữ trắng trên gradient nút chính (sky/indigo/fuchsia đậm) đạt ≥ 4.5:1", () => {
    // Tailwind sky-700, indigo-600, fuchsia-700 — ba đầu gradient .btn-primary.
    for (const stop of ["#0369a1", "#4f46e5", "#a21caf"]) {
      expect(contrastRatio("#ffffff", stop), stop).toBeGreaterThanOrEqual(4.5);
    }
    // Chữ nhấn tông 800 của giao diện sáng trên nền sáng/trắng.
    for (const accent of ["#92400e", "#065f46", "#9f1239", "#075985", "#155e75", "#3730a3"]) {
      expect(contrastRatio(accent, "#ffffff"), accent).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(accent, "#f4f7fb"), accent).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("r12 vùng bấm 44px + khởi tạo không nháy màu", () => {
  const tsxFiles = readdirSync(join(webSrc, "components"))
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => join(webSrc, "components", f));

  it("không còn min-h/h nút dưới 44px trong component", () => {
    for (const file of tsxFiles) {
      const src = readFileSync(file, "utf8");
      const small = [...src.matchAll(/min-h-\[(\d+)px\]/g)].filter((m) => Number(m[1]) < 44);
      expect(small.map((m) => m[0]), file).toEqual([]);
      // Nút xóa tìm kiếm từng là h-10 w-10 (40px).
      expect(src.includes("h-10 w-10 -translate-y-1/2"), file).toBe(false);
    }
    const css = readFileSync(join(webSrc, "index.css"), "utf8");
    expect(css).toContain("button, select, [role=\"button\"] { min-height: 44px; }");
    expect(css).toContain("summary { min-height: 44px;");
    expect(css).toContain('html[data-theme="light"]');
  });

  it("index.html đặt giao diện trước khi vẽ, cùng khóa lưu với theme.ts", () => {
    const html = readFileSync(join(webSrc, "../index.html"), "utf8");
    expect(html).toContain(THEME_STORAGE_KEY);
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain('media="(prefers-color-scheme: light)"');
    expect(html.indexOf("airbridge.theme")).toBeLessThan(html.indexOf("/src/main.tsx"));
  });

  it("bộ chọn Hệ thống/Sáng/Tối có mặt ở Desktop, Mobile và trang khách", () => {
    for (const name of ["DesktopApp.tsx", "MobileApp.tsx", "GuestApp.tsx"]) {
      const src = readFileSync(join(webSrc, "components", name), "utf8");
      expect(src, name).toContain("<ThemeToggle");
    }
    const toggle = readFileSync(join(webSrc, "components/ThemeToggle.tsx"), "utf8");
    expect(toggle).toContain("aria-pressed");
    expect(toggle).toContain("min-h-[44px] min-w-[44px]");
    expect(toggle).toContain("prefers-color-scheme: dark");
  });
});

// Vòng giao diện 24/12/2026 (Muse Spark viết; Antigravity agy hết quota
// 429 nên không dùng được): Flat Design primary #2563EB / accent #D97706,
// bỏ gradient tím-hồng + emoji làm icon chính, hai nút Cùng Wi-Fi/Khác mạng
// to rõ, PIN to, thẻ Hộp thư có chip loại file, trạng thái rỗng 3 bước.
// Test khóa token màu, tương phản đo thật và chuỗi i18n 3 ngôn ngữ.
// Hiển thị thật trên iPhone/Windows chưa đo.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { translate } from "../../web/src/i18n.js";
import { contrastRatio } from "../../web/src/theme.js";

const webSrc = join(dirname(fileURLToPath(import.meta.url)), "../../web/src");
const read = (rel: string) => readFileSync(join(webSrc, rel), "utf8");

describe("ui flat design tokens", () => {
  const css = read("index.css");

  it("có đủ token đã tra: primary/accent/nền/chữ/muted/border, không tải font mạng", () => {
    for (const token of ["#2563eb", "#d97706", "#f8fafc", "#0f172a", "#475569", "#e4ecfc"]) {
      expect(css.toLowerCase()).toContain(token);
    }
    expect(css).toContain('"Poppins", "Open Sans"');
    expect(css).not.toContain("@import url");
    expect(css).not.toContain("fonts.googleapis");
  });

  it("không còn gradient tím-hồng/fuchsia trong CSS và component", () => {
    expect(css).not.toContain("fuchsia");
    const files = readdirSync(join(webSrc, "components")).filter((f) => f.endsWith(".tsx"));
    for (const file of files) {
      const src = read(join("components", file));
      expect(src, file).not.toContain("fuchsia");
      expect(src, file).not.toContain("to-fuchsia");
    }
  });

  it("tương phản đo thật: chữ trắng trên primary + chữ chính/phụ sáng-tối ≥ 4.5:1", () => {
    expect(contrastRatio("#ffffff", "#2563eb")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#ffffff", "#1d4ed8")).toBeGreaterThanOrEqual(4.5);
    // Accent #D97706 chỉ dùng viền/nền icon lớn; chữ nhấn dùng #B45309.
    expect(contrastRatio("#b45309", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#0f172a", "#f8fafc")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#475569", "#f8fafc")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#f8fafc", "#0b1020")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#cbd5e1", "#111827")).toBeGreaterThanOrEqual(4.5);
  });

  it("focus visible, reduced-motion, vùng bấm 44px và utility mới còn đủ", () => {
    expect(css).toContain(":focus-visible");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain('button, select, [role="button"] { min-height: 44px; }');
    for (const cls of [".mode-card", ".icon-chip", ".step-badge", ".pin-code", ".file-card", ".empty-state", ".skeleton"]) {
      expect(css).toContain(cls);
    }
  });
});

describe("ui màn hình chính + hộp thư + tab điện thoại", () => {
  it("hai nút chế độ dùng mode-card + icon SVG, tiêu đề i18n không emoji", () => {
    const desktop = read("components/DesktopApp.tsx");
    expect(desktop).toContain("mode-card");
    expect(desktop).toContain("<WifiIcon");
    expect(desktop).toContain("<GlobeIcon");
    expect(desktop).toContain("pin-code");
    expect(translate("vi", "connect.lanTitle")).toBe("Cùng Wi-Fi");
    expect(translate("vi", "connect.remoteTitle")).toBe("Khác mạng / ở xa (4G)");
  });

  it("icon SVG đều aria-hidden, tab điện thoại không còn emoji icon", () => {
    const icons = read("components/icons.tsx");
    expect(icons).toContain('aria-hidden="true"');
    expect(icons).toContain('focusable="false"');
    const mobile = read("components/MobileApp.tsx");
    expect(mobile).toContain("tabDef.Icon");
    expect(mobile).not.toContain("icon: '📤'");
  });

  it("chuỗi mới đủ Việt/Anh/Trung: hint, hộp thư rỗng 3 bước, loại mục", () => {
    const keys = [
      "connect.hint",
      "inbox.emptyTitle",
      "inbox.emptyStep1",
      "inbox.emptyStep2",
      "inbox.emptyStep3",
      "inbox.kindFile",
      "inbox.kindText",
      "inbox.kindLink",
      "inbox.loading",
    ] as const;
    for (const key of keys) {
      for (const locale of ["vi", "en", "zh-CN"] as const) {
        expect(translate(locale, key).length, `${locale} ${key}`).toBeGreaterThan(0);
      }
    }
    const inbox = read("components/SmartInboxSection.tsx");
    expect(inbox).toContain("empty-state");
    expect(inbox).toContain("skeleton");
    expect(inbox).toContain("itemTypeLabel");
  });
});

describe('QuickStartCard v1.4.0', () => {
  const card = () => read('components/QuickStartCard.tsx');
  const desktop = () => read('components/DesktopApp.tsx');
  const mobile = () => read('components/MobileApp.tsx');
  const css = () => read('index.css');

  it('dùng đúng storage key airbridge.quickstart.dismissed.v1', () => {
    expect(card()).toContain('airbridge.quickstart.dismissed.v1');
  });

  it('có aria-labelledby cho section quickstart-card', () => {
    expect(card()).toContain('aria-labelledby');
  });

  it('có đủ các bước cho cả variant desktop và mobile', () => {
    const src = card();
    expect(src).toContain('desktop');
    expect(src).toContain('mobile');
    expect(src).toMatch(/quickstart\.[A-Za-z0-9_.-]+/);
  });

  it('DesktopApp gắn QuickStartCard variant desktop', () => {
    expect(desktop()).toMatch(/<QuickStartCard\s+[^>]*variant="desktop"[^>]*\/>/);
  });

  it('MobileApp gắn QuickStartCard variant mobile', () => {
    expect(mobile()).toMatch(/<QuickStartCard\s+[^>]*variant="mobile"[^>]*\/>/);
  });

  it('translate quickstart.title có giá trị ở vi, en, zh-CN và vi khác en', () => {
    const vi = translate('vi', 'quickstart.title');
    const en = translate('en', 'quickstart.title');
    const zh = translate('zh-CN', 'quickstart.title');
    expect(vi.trim().length).toBeGreaterThan(0);
    expect(en.trim().length).toBeGreaterThan(0);
    expect(zh.trim().length).toBeGreaterThan(0);
    expect(vi).not.toBe(en);
  });

  it('index.css có .quickstart-step và override light theme', () => {
    const src = css();
    expect(src).toContain('.quickstart-step');
    expect(src).toContain('html[data-theme="light"] .quickstart-step');
  });
});

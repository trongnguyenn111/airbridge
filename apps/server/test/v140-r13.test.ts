// Vòng 13 (Muse Spark viết): i18n UI chính Việt/Anh/Trung + chọn ngôn ngữ
// lưu localStorage. Rà soát trước: UI cứng tiếng Việt, chưa có bộ chọn/lưu
// trữ ngôn ngữ (chỉ README 3 thứ tiếng). Test khóa logic thuần, đủ khóa +
// placeholder khớp cả 3 bản dịch, và quét source để bộ chọn có mặt ở
// Desktop/Mobile/Guest. Hiển thị thật trên iPhone/Dell chưa đo.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  applyLanguage,
  LANGUAGE_LABELS,
  LANGUAGE_PREFERENCES,
  LANGUAGE_STORAGE_KEY,
  loadLanguagePreference,
  localeFromSystemLanguages,
  LOCALES,
  MESSAGE_KEYS,
  messagesFor,
  parseLanguagePreference,
  resolveLocale,
  saveLanguagePreference,
  translate,
} from "../../web/src/i18n.js";

const webSrc = join(dirname(fileURLToPath(import.meta.url)), "../../web/src");
const read = (rel: string) => readFileSync(join(webSrc, rel), "utf8");

describe("r13 i18n Việt/Anh/Trung UI chính", () => {
  it("mặc định theo hệ thống; chọn tay thắng hệ thống cả ba chiều", () => {
    expect(resolveLocale("system", ["vi-VN", "en"])).toBe("vi");
    expect(resolveLocale("system", ["en-US"])).toBe("en");
    expect(resolveLocale("system", ["zh-CN"])).toBe("zh-CN");
    expect(resolveLocale("vi", ["en-US"])).toBe("vi");
    expect(resolveLocale("en", ["vi-VN"])).toBe("en");
    expect(resolveLocale("zh-CN", ["vi-VN"])).toBe("zh-CN");
    expect(LANGUAGE_PREFERENCES).toEqual(["system", "vi", "en", "zh-CN"]);
    expect(LOCALES).toEqual(["vi", "en", "zh-CN"]);
  });

  it("phân giải ngôn ngữ hệ thống: vi/zh/en, lạ về English, rỗng về Việt", () => {
    expect(localeFromSystemLanguages(["vi"])).toBe("vi");
    expect(localeFromSystemLanguages(["zh-TW"])).toBe("zh-CN");
    expect(localeFromSystemLanguages(["zh-HK", "en"])).toBe("zh-CN");
    expect(localeFromSystemLanguages(["en-GB"])).toBe("en");
    expect(localeFromSystemLanguages(["fr-FR"])).toBe("en");
    expect(localeFromSystemLanguages([])).toBe("vi");
    expect(localeFromSystemLanguages(undefined)).toBe("vi");
    expect(localeFromSystemLanguages(null)).toBe("vi");
  });

  it("giá trị lạ/hỏng trong storage về hệ thống, không vỡ giao diện", () => {
    for (const raw of [null, undefined, "", "auto", "VI", "zh", 42, {}, []]) {
      expect(parseLanguagePreference(raw)).toBe("system");
    }
    expect(parseLanguagePreference("vi")).toBe("vi");
    expect(parseLanguagePreference("en")).toBe("en");
    expect(parseLanguagePreference("zh-CN")).toBe("zh-CN");
    expect(LANGUAGE_LABELS.vi).toBe("Tiếng Việt");
    expect(LANGUAGE_LABELS.en).toBe("English");
    expect(LANGUAGE_LABELS["zh-CN"]).toBe("中文");
  });

  it("lưu/đọc localStorage đúng khóa; storage bị chặn thì báo false, không ném lỗi", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    expect(loadLanguagePreference(storage)).toBe("system");
    expect(saveLanguagePreference("en", storage)).toBe(true);
    expect(store.get(LANGUAGE_STORAGE_KEY)).toBe("en");
    expect(loadLanguagePreference(storage)).toBe("en");
    expect(saveLanguagePreference("system", storage)).toBe(true);
    expect(loadLanguagePreference(storage)).toBe("system");

    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadLanguagePreference(blocked)).toBe("system");
    expect(saveLanguagePreference("zh-CN", blocked)).toBe(false);
    expect(loadLanguagePreference(null)).toBe("system");
    expect(saveLanguagePreference("vi", null)).toBe(false);
  });

  it("cả 3 bản dịch đủ cùng tập khóa, không chuỗi rỗng", () => {
    expect(MESSAGE_KEYS.length).toBeGreaterThanOrEqual(100);
    for (const locale of LOCALES) {
      const messages = messagesFor(locale);
      expect(Object.keys(messages).sort()).toEqual([...MESSAGE_KEYS].sort());
      for (const key of MESSAGE_KEYS) {
        expect(messages[key].trim().length, `${locale}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("placeholder {name} khớp nhau giữa 3 bản dịch từng khóa", () => {
    const placeholders = (text: string) =>
      [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const vi = messagesFor("vi");
    const en = messagesFor("en");
    const zh = messagesFor("zh-CN");
    for (const key of MESSAGE_KEYS) {
      expect(placeholders(en[key]), `en:${key}`).toEqual(placeholders(vi[key]));
      expect(placeholders(zh[key]), `zh:${key}`).toEqual(placeholders(vi[key]));
    }
  });

  it("translate thay tham số, giữ nguyên khi thiếu tham số", () => {
    expect(translate("vi", "pair.devicesPaired", { count: 2 })).toContain("2 thiết bị");
    expect(translate("en", "pair.devicesPaired", { count: 2 })).toContain("2 device");
    expect(translate("zh-CN", "pair.devicesPaired", { count: 2 })).toContain("2 台");
    expect(translate("en", "guest.usage", { sent: 1, max: 5, size: "10 MB" })).toBe(
      "Sent 1/5 files · up to 10 MB per file.",
    );
    expect(translate("vi", "tab.send")).toBe("Gửi file");
    expect(translate("en", "tab.send")).toBe("Send files");
    expect(translate("zh-CN", "tab.send")).toBe("发送文件");
  });

  it("applyLanguage đặt html lang/data-language/meta description khớp nhau", () => {
    const meta = { content: "", setAttribute(_k: string, v: string) { this.content = v; } };
    const doc = {
      documentElement: { lang: "", dataset: {} as Record<string, string | undefined> },
      querySelector: () => meta,
    };
    expect(applyLanguage("en", ["vi-VN"], doc)).toBe("en");
    expect(doc.documentElement.lang).toBe("en");
    expect(doc.documentElement.dataset).toEqual({ language: "en", languagePreference: "en" });
    expect(meta.content).toBe(translate("en", "meta.description"));

    expect(applyLanguage("system", ["zh-CN"], doc)).toBe("zh-CN");
    expect(doc.documentElement.lang).toBe("zh-CN");
    expect(doc.documentElement.dataset.languagePreference).toBe("system");
    expect(meta.content).toBe(translate("zh-CN", "meta.description"));
  });

  it("bộ chọn ngôn ngữ có mặt ở Desktop (kể cả drop gọn)/Mobile/Guest + khởi tạo trước khi vẽ", () => {
    const desktop = read("components/DesktopApp.tsx");
    expect(desktop.match(/<LanguageToggle/g)?.length).toBeGreaterThanOrEqual(2);
    expect(read("components/MobileApp.tsx")).toContain("<LanguageToggle");
    expect(read("components/GuestApp.tsx")).toContain("<LanguageToggle");
    const provider = read("components/I18nProvider.tsx");
    expect(provider).toContain("LANGUAGE_STORAGE_KEY");
    expect(provider).toContain("languagechange");
    expect(provider).toContain("min-h-[44px]");
    const html = readFileSync(join(webSrc, "../index.html"), "utf8");
    expect(html).toContain("airbridge.language");
    expect(html).toContain("documentElement.lang");
    expect(read("main.tsx")).toContain("I18nProvider");
  });

  it("UI chính dùng khóa dịch thay chuỗi cứng (tab/trạng thái/ghép đôi/khách)", () => {
    expect(read("components/MobileApp.tsx")).toContain("labelKey: 'tab.send'");
    expect(read("components/DesktopApp.tsx")).toContain("t('tab.desktopInboxSend')");
    expect(read("components/WsStatusBadge.tsx")).toContain("t('ws.connected')");
    expect(read("components/ThemeToggle.tsx")).toContain("t('theme.groupLabel')");
    expect(read("components/GuestApp.tsx")).toContain("t('guest.chooseFile')");
    expect(read("components/SmartInboxSection.tsx")).toContain("t('section.inboxPc')");
  });
});

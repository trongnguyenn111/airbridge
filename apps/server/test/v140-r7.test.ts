// Vòng r7 (Muse Spark viết; Neon/Claude Antigravity hết quota): nén ảnh
// HEIC/JPG tùy chọn phía iPhone (canvas resize + JPEG theo mức chất lượng,
// mặc định giữ gốc) + dung lượng ước tính trước khi gửi. Phần canvas/giải mã
// thật cần iPhone Safari thật — chưa đo; test ở đây khóa logic thuần: nhận
// diện định dạng, kế hoạch resize, ước tính, ngưỡng dùng bản nén, đặt tên.
import { describe, expect, it } from "vitest";
import {
  estimateOptimizedBytes,
  IMAGE_OPTIMIZE_PRESETS,
  isOptimizableImage,
  optimizedFileName,
  optimizeImageFile,
  parseImageOptimizeMode,
  planResize,
  presetForMode,
  shouldUseOptimized,
  summarizeEstimates,
} from "../../web/src/image-optimize.js";

const preset = (mode: string) => IMAGE_OPTIMIZE_PRESETS.find((p) => p.mode === mode)!;

describe("r7 mức nén + mặc định giữ gốc", () => {
  it("3 mức nén cạnh dài/chất lượng giảm dần, original không có preset", () => {
    expect(IMAGE_OPTIMIZE_PRESETS.map((p) => [p.mode, p.maxDimension, p.quality])).toEqual([
      ["high", 2560, 0.9],
      ["balanced", 1920, 0.82],
      ["small", 1280, 0.72],
    ]);
    expect(presetForMode("original")).toBeNull();
    expect(presetForMode("balanced")?.maxDimension).toBe(1920);
  });

  it("giá trị lưu lạ/rỗng đều về giữ gốc (mặc định an toàn)", () => {
    expect(parseImageOptimizeMode(null)).toBe("original");
    expect(parseImageOptimizeMode("")).toBe("original");
    expect(parseImageOptimizeMode("ultra")).toBe("original");
    expect(parseImageOptimizeMode("small")).toBe("small");
  });
});

describe("r7 nhận diện ảnh nén được", () => {
  it("JPEG/HEIC/HEIF nén được, kể cả type rỗng dựa đuôi file (iOS Files)", () => {
    expect(isOptimizableImage({ name: "IMG_1.HEIC", type: "image/heic" })).toBe(true);
    expect(isOptimizableImage({ name: "IMG_2.heif", type: "" })).toBe(true);
    expect(isOptimizableImage({ name: "a.jpg", type: "image/jpeg" })).toBe(true);
    expect(isOptimizableImage({ name: "a.JPEG", type: "" })).toBe(true);
  });

  it("PNG/GIF/WebP/video/file khác không tự đổi sang JPEG", () => {
    expect(isOptimizableImage({ name: "a.png", type: "image/png" })).toBe(false);
    expect(isOptimizableImage({ name: "a.gif", type: "image/gif" })).toBe(false);
    expect(isOptimizableImage({ name: "a.webp", type: "image/webp" })).toBe(false);
    expect(isOptimizableImage({ name: "a.mov", type: "video/quicktime" })).toBe(false);
    // Đuôi .jpg nhưng type khai rõ là PNG: tin type, không nén.
    expect(isOptimizableImage({ name: "a.jpg", type: "image/png" })).toBe(false);
  });
});

describe("r7 kế hoạch resize canvas", () => {
  it("ảnh 4032×3024 (iPhone) thu đúng cạnh dài từng mức, giữ tỉ lệ", () => {
    expect(planResize(4032, 3024, 2560)).toEqual({ width: 2560, height: 1920, scaled: true });
    expect(planResize(4032, 3024, 1920)).toEqual({ width: 1920, height: 1440, scaled: true });
    expect(planResize(3024, 4032, 1280)).toEqual({ width: 960, height: 1280, scaled: true });
  });

  it("không phóng to ảnh nhỏ, kích thước tối thiểu 1px", () => {
    expect(planResize(800, 600, 1920)).toEqual({ width: 800, height: 600, scaled: false });
    expect(planResize(10000, 10, 1280).height).toBeGreaterThanOrEqual(1);
  });
});

describe("r7 ước tính dung lượng trước gửi", () => {
  it("HEIC 4032×3024 1,8MB nén vừa: ước tính nhỏ hơn gốc nhưng không lạc quan quá (sàn JPEG)", () => {
    const est = estimateOptimizedBytes({
      originalBytes: 1_800_000, width: 4032, height: 3024, preset: preset("balanced"),
    })!;
    expect(est.width).toBe(1920);
    expect(est.height).toBe(1440);
    expect(est.likelySmaller).toBe(true);
    // Sàn 1920×1440×0,20 ≈ 553KB: ước tính không thấp hơn sàn này.
    expect(est.estimatedBytes).toBeGreaterThanOrEqual(552_000);
    expect(est.estimatedBytes).toBeLessThan(1_800_000);
  });

  it("mức nén mạnh ước tính ≤ nén vừa ≤ nén nhẹ cho cùng ảnh JPG lớn", () => {
    const base = { originalBytes: 6_000_000, width: 4032, height: 3024 };
    const high = estimateOptimizedBytes({ ...base, preset: preset("high") })!.estimatedBytes;
    const balanced = estimateOptimizedBytes({ ...base, preset: preset("balanced") })!.estimatedBytes;
    const small = estimateOptimizedBytes({ ...base, preset: preset("small") })!.estimatedBytes;
    expect(small).toBeLessThan(balanced);
    expect(balanced).toBeLessThan(high);
    expect(high).toBeLessThan(base.originalBytes);
  });

  it("ảnh đã gọn sẵn: ước tính báo có thể không nhỏ hơn (likelySmaller=false)", () => {
    const est = estimateOptimizedBytes({
      originalBytes: 120_000, width: 4032, height: 3024, preset: preset("high"),
    })!;
    expect(est.likelySmaller).toBe(false);
    expect(est.estimatedBytes).toBeGreaterThan(120_000);
  });

  it("chưa biết kích thước/dung lượng thì trả null, không bịa số", () => {
    expect(estimateOptimizedBytes({ originalBytes: 0, width: 100, height: 100, preset: preset("small") })).toBeNull();
    expect(estimateOptimizedBytes({ originalBytes: 1000, width: 0, height: 100, preset: preset("small") })).toBeNull();
  });

  it("tổng staging: file không ước tính được/ước tính ≥ gốc tính bằng gốc", () => {
    const sum = summarizeEstimates([
      { originalBytes: 2_000_000, estimatedBytes: 500_000 },
      { originalBytes: 1_000_000, estimatedBytes: null },
      { originalBytes: 100_000, estimatedBytes: 300_000 },
    ]);
    expect(sum).toEqual({
      count: 3, originalBytes: 3_100_000, estimatedBytes: 1_600_000,
      savedBytes: 1_500_000, savedPct: 48,
    });
    expect(summarizeEstimates([]).savedPct).toBe(0);
  });
});

describe("r7 ngưỡng dùng bản nén + tên file", () => {
  it("chỉ dùng bản nén khi nhỏ hơn gốc ít nhất 2%", () => {
    expect(shouldUseOptimized(1_000_000, 900_000)).toBe(true);
    expect(shouldUseOptimized(1_000_000, 985_000)).toBe(false);
    expect(shouldUseOptimized(1_000_000, 1_000_000)).toBe(false);
    expect(shouldUseOptimized(1_000_000, 0)).toBe(false);
  });

  it("bản nén đổi đuôi .jpg, giữ tên gốc tiếng Việt, tên rỗng có tên dự phòng", () => {
    expect(optimizedFileName("IMG_0123.HEIC")).toBe("IMG_0123.jpg");
    expect(optimizedFileName("ảnh đẹp.heif")).toBe("ảnh đẹp.jpg");
    expect(optimizedFileName("photo.jpeg")).toBe("photo.jpg");
    expect(optimizedFileName(".heic")).toBe("anh.jpg");
  });

  it("ngoài trình duyệt (Node test) optimize trả decode/unsupported, không ném lỗi", async () => {
    const heic = new File([new Uint8Array([1, 2, 3])], "a.heic", { type: "image/heic" });
    await expect(optimizeImageFile(heic, preset("balanced"))).resolves.toEqual({
      ok: false, reason: "decode",
    });
    const png = new File([new Uint8Array([1])], "a.png", { type: "image/png" });
    await expect(optimizeImageFile(png, preset("balanced"))).resolves.toEqual({
      ok: false, reason: "unsupported",
    });
  });
});

// Vòng r6 (Muse Spark viết; Neon/Claude Antigravity hết quota): Hộp thư thông
// minh trích link http/https, SĐT VN/quốc tế hợp lệ và mã OTP-like từ nội dung
// chữ thành thẻ bấm mở/gọi/sao chép. Chống javascript:/data:/scheme lạ, không
// tự mở/gọi. Máy thật (Dell/iPhone/Android) chưa đo.
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  extractSmartTextEntities,
  SMART_TEXT_MAX_ENTITIES,
  validateSmartLink,
  validateSmartPhone,
} from "../../web/src/smart-text.js";
import { makePairedApp, type TestContext } from "./helpers.js";

let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

const values = (text: string) =>
  extractSmartTextEntities(text).map((e) => `${e.kind}:${e.value}`);

describe("r6 trích link http/https an toàn", () => {
  it("trích link trong câu, bỏ dấu câu đuôi, giữ ngoặc cân bằng, hiện host", () => {
    const entities = extractSmartTextEntities(
      "Xem (https://example.com/a_(b)), rồi https://sub.example.co.uk/x. Nhé!",
    );
    expect(entities.map((e) => e.value)).toEqual([
      "https://example.com/a_(b)",
      "https://sub.example.co.uk/x",
    ]);
    expect(entities[0]).toMatchObject({ kind: "link", host: "example.com" });
    expect(entities[0]!.href).toBe(entities[0]!.value);
  });

  it("chặn javascript:/data:/vbscript:/file:/blob:, link tương đối, www trần, user:pass@", () => {
    const text = [
      "javascript:alert(1)",
      "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "blob:https://example.com/1234",
      "//evil.example.com/x",
      "www.example.com",
      "https://user:pass@example.com/",
      "https://example",
      "ftp://example.com/x",
    ].join(" ");
    expect(extractSmartTextEntities(text)).toEqual([]);
    expect(validateSmartLink("javascript:alert(1)")).toBeNull();
    expect(validateSmartLink("data:text/html,hi")).toBeNull();
    expect(validateSmartLink("https://example.com/a b")).toBeNull();
    expect(validateSmartLink("https://example.com/ok")).toBe("https://example.com/ok");
  });

  it("link localhost/IP LAN hợp lệ, số trong link/email không thành SĐT/OTP", () => {
    expect(values("mở http://192.168.1.10:8765/ hoặc https://localhost:8765/x")).toEqual([
      "link:http://192.168.1.10:8765/",
      "link:https://localhost:8765/x",
    ]);
    expect(
      values("mail a0905023564@example.com link https://example.com/0905023564"),
    ).toEqual(["link:https://example.com/0905023564"]);
  });
});

describe("r6 trích số điện thoại VN/quốc tế", () => {
  it("di động VN mọi định dạng -> E.164 +84, href tel:, hiển thị nhóm số", () => {
    for (const raw of [
      "0905023564",
      "0905 023 564",
      "0905.023.564",
      "+84 905 023 564",
      "+84-905-023-564",
      "0084 905 023 564",
      "84905023564",
    ]) {
      const [entity] = extractSmartTextEntities(`gọi ${raw} nhé`);
      expect(entity, raw).toMatchObject({
        kind: "phone",
        value: "+84905023564",
        display: "0905 023 564",
        href: "tel:+84905023564",
      });
    }
    for (const prefix of ["032", "052", "070", "081", "098"]) {
      expect(validateSmartPhone(`${prefix}1234567`)?.value).toBe(
        `+84${prefix.slice(1)}1234567`,
      );
    }
  });

  it("cố định VN, tổng đài 1800/1900 và quốc tế E.164 (+1 kiểm NANP)", () => {
    expect(values("HN (024) 3826 1234, ĐN 0236 382 1234, hotline 1900 1234, 1800 1234")).toEqual([
      "phone:+842438261234",
      "phone:+842363821234",
      "phone:19001234",
      "phone:18001234",
    ]);
    expect(values("US +1 (415) 555-0132, UK +44 20 7946 0958, SG +65 8123 4567")).toEqual([
      "phone:+14155550132",
      "phone:+442079460958",
      "phone:+6581234567",
    ]);
    expect(validateSmartPhone("19001234")?.href).toBe("tel:19001234");
  });

  it("số không hợp lệ/dãy dài dính chữ không bị cắt thành SĐT", () => {
    const text =
      "sai 0123456789 0412345678 0612345678 090502356 09050235645 " +
      "x0905023564 0905023564abc +1 123 456 7890 +0123456789 đơn 123456789012";
    expect(extractSmartTextEntities(text).filter((e) => e.kind === "phone")).toEqual([]);
    expect(validateSmartPhone("0905 023")).toBeNull();
    expect(validateSmartPhone("+84 123 456 789")).toBeNull();
  });

  it("SĐT đứng sau dãy số khác vẫn thấy, trùng số chỉ hiện một thẻ", () => {
    expect(values("mã đơn 123456 gọi 0905 023 564 hoặc 0905023564")).toEqual([
      "phone:+84905023564",
    ]);
  });
});

describe("r6 trích mã OTP-like theo ngữ cảnh", () => {
  it("OTP tiếng Việt có dấu/không dấu, tiếng Anh, mã trước/sau từ khóa, mã nhóm/alnum", () => {
    expect(values("Mã OTP của bạn là 123456. Không chia sẻ.")).toEqual(["otp:123456"]);
    expect(values("Ma xac thuc (OTP) cua ban la 654321. Hieu luc 5 phut.")).toEqual([
      "otp:654321",
    ]);
    expect(values("123456 là mã xác thực của bạn")).toEqual(["otp:123456"]);
    expect(values("Your verification code is 123-456")).toEqual(["otp:123456"]);
    expect(values("code is A1B2C3")).toEqual(["otp:A1B2C3"]);
    expect(values("mã xác thực 12345678 và OTP: 1234")).toEqual(["otp:12345678", "otp:1234"]);
  });

  it("không có ngữ cảnh OTP thì không nhầm năm/giá/số đơn thành mã", () => {
    expect(extractSmartTextEntities("Đơn 123456 năm 2026 giá 1500000 ngày 24/12/2026")).toEqual(
      [],
    );
    expect(extractSmartTextEntities("Đơn 123456, mã xác thực sẽ gửi sau")).toEqual([]);
    expect(extractSmartTextEntities("OTP hết hạn năm 2026")).toEqual([]);
  });

  it("hỗn hợp link + SĐT + OTP theo thứ tự, trần số thẻ, dedupe", () => {
    const text =
      "Mã OTP của bạn là 123456, gọi 0905 023 564, xem https://example.com/help " +
      "hoặc https://example.com/help";
    expect(values(text)).toEqual([
      "otp:123456",
      "phone:+84905023564",
      "link:https://example.com/help",
    ]);
    const many = Array.from({ length: 30 }, (_, i) => `https://example.com/${i}`).join(" ");
    expect(extractSmartTextEntities(many)).toHaveLength(SMART_TEXT_MAX_ENTITIES);
  });
});

describe("r6 integration Hộp thư: chữ hỗn hợp không tự mở", () => {
  it("gửi text chứa link/SĐT/OTP + scheme xấu: lưu text, không tự mở kể cả khi bật tự mở link thuần", async () => {
    ctx = await makePairedApp();
    // Bật tự mở link thuần: text hỗn hợp vẫn không phải link thuần nên không tự mở.
    await request(ctx.app.server).put("/api/settings").send({ inboxAutoOpenLinks: true });

    const text =
      "Mã OTP của bạn là 123456, gọi 0905 023 564, xem https://example.com/help " +
      "đừng bấm javascript:alert(1) hay data:text/html,hi";
    const res = await request(ctx.app.server)
      .post("/api/inbox/text")
      .set(ctx.auth)
      .send({ text });
    expect(res.status).toBe(200);
    expect(res.body.data.kind).toBe("text");
    expect(res.body.data.url).toBeUndefined();
    expect(res.body.data.autoOpened).toBeUndefined();
    expect(ctx.adapter.openedUrls).toEqual([]);

    // Thẻ trích từ chính nội dung đã lưu: chỉ link https, không có scheme xấu.
    expect(values(res.body.data.text)).toEqual([
      "otp:123456",
      "phone:+84905023564",
      "link:https://example.com/help",
    ]);

    const inbox = await request(ctx.app.server).get("/api/inbox").set(ctx.auth);
    expect(inbox.status).toBe(200);
    expect(inbox.body.data.items[0].text).toBe(text);
    expect(ctx.adapter.openedUrls).toEqual([]);
  });

  it("text thuần javascript:/data: vẫn gắn nhãn blocked và bấm mở bị 400 như cũ", async () => {
    ctx = await makePairedApp();
    for (const bad of ["javascript:alert(1)", "data:text/html,<h1>x</h1>"]) {
      const res = await request(ctx.app.server)
        .post("/api/inbox/text")
        .set(ctx.auth)
        .send({ text: bad });
      expect(res.status).toBe(200);
      expect(res.body.data.linkSafety).toBe("blocked");
      expect(extractSmartTextEntities(res.body.data.text)).toEqual([]);
      const open = await request(ctx.app.server)
        .post(`/api/inbox/${res.body.data.id}/open`)
        .set(ctx.auth)
        .send({});
      expect(open.status).toBe(400);
    }
    expect(ctx.adapter.openedUrls).toEqual([]);
  });
});

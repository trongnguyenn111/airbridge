// Chẩn đoán kết nối trong app (vòng r10, 0 dependency mới): gom sự thật đo
// được trên máy chủ (IP LAN, mDNS, HTTPS, relay, thiết bị) thành từng mục
// trạng thái trung thực. Hàm thuần — endpoint trong app.ts chỉ thu thập dữ
// kiện rồi gọi buildDiagnostics. Nguyên tắc không bịa:
// - "off" = đang tắt theo cài đặt, không phải lỗi.
// - "unknown" = cấu hình trông đủ nhưng chưa kiểm chứng thật (chẩn đoán
//   không tự kết nối ra relay/Internet, không giả vờ đã thử).
// - Không bao giờ đưa token/secret/phòng relay/tên thiết bị vào kết quả;
//   chuỗi lỗi từ hệ thống được làm sạch trước khi hiện.
import type {
  ConnectionDiagnostics,
  DiagnosticCheck,
  DiagnosticStatus,
} from "@airbridge/shared";

export type Ipv4Kind = "private" | "link-local" | "loopback" | "public" | "invalid";

/** Phân loại IPv4: riêng (RFC 1918) / link-local / loopback / công cộng. */
export function classifyIpv4(ip: string): Ipv4Kind {
  const parts = ip.trim().split(".");
  if (parts.length !== 4) return "invalid";
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return "invalid";
  const [a, b] = nums as [number, number, number, number];
  if (a === 127) return "loopback";
  if (a === 169 && b === 254) return "link-local";
  if (a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) {
    return "private";
  }
  return "public";
}

/**
 * Làm sạch chuỗi lỗi tự do trước khi đưa vào chẩn đoán/báo cáo: cắt mọi thứ
 * trông như token/secret/mật khẩu, URL chứa thông tin đăng nhập/fragment và
 * chuỗi dài kiểu khóa, giới hạn độ dài. IP giữ nguyên ở tầng này (giao diện
 * trên máy chủ đã hiện IP LAN) — báo cáo sao chép phía web che IP thêm lần nữa.
 */
export function sanitizeDiagnosticText(text: string, maxChars = 220): string {
  const cleaned = text
    .replace(/\bBearer\s+\S+/gi, "Bearer <đã che>")
    .replace(
      /\b(token|secret|password|passwd|pin|registerToken|authorization)\b\s*[:=]\s*\S+/gi,
      "$1=<đã che>",
    )
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1<đã che>@")
    .replace(/#\S+/g, "#<đã che>")
    .replace(/\b[0-9a-f]{32,}\b/gi, "<đã che>")
    .replace(/\b[A-Za-z0-9+/=_-]{40,}\b/g, "<đã che>")
    .split("")
    .map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1)}…` : cleaned;
}

export interface DiagnosticsFacts {
  version: string;
  platform: string;
  port: number;
  httpsPort: number;
  /** Mọi IPv4 không phải loopback của máy (tên card + địa chỉ). */
  lanAddresses: { name: string; address: string }[];
  /** IP LAN server đang chọn để hiện QR/địa chỉ (lanIp()). */
  chosenLanIp: string;
  mdns: { enabled: boolean; active: boolean; hostname: string; error?: string };
  https: {
    enabled: boolean;
    active: boolean;
    hasCert: boolean;
    validTo?: string;
    restartRequired?: boolean;
  };
  relay: {
    enabled: boolean;
    /** Chỉ scheme + có/không địa chỉ; không đưa host relay vào chẩn đoán. */
    relayUrl: string;
    senderUrl: string;
    hasRegisterToken: boolean;
    requiresRegisterToken: boolean;
    activeSessionState: string | null;
    lastError?: string;
  };
  devices: { paired: number; online: number };
  now?: Date;
}

function urlScheme(url: string): string {
  try {
    return new URL(url).protocol.replace(/:$/, "");
  } catch {
    return "";
  }
}

function lanCheck(facts: DiagnosticsFacts): DiagnosticCheck {
  const usable = facts.lanAddresses.filter((a) => classifyIpv4(a.address) !== "invalid");
  const chosenKind = classifyIpv4(facts.chosenLanIp);
  const list = usable.map((a) => `${a.name}: ${a.address}`).join(", ");
  if (usable.length === 0 || chosenKind === "loopback" || chosenKind === "invalid") {
    return {
      id: "lan-ip",
      status: "error",
      title: "Địa chỉ IP mạng nhà (LAN)",
      detail:
        "Máy tính chưa có địa chỉ IPv4 nào ngoài loopback (127.0.0.1) — điện thoại trong Wi-Fi nhà sẽ không mở được AirBridge.",
      hint: "Kiểm tra máy tính đã nối Wi-Fi/dây mạng chưa, tắt VPN nếu đang chặn mạng nhà, rồi chạy chẩn đoán lại.",
    };
  }
  if (usable.every((a) => classifyIpv4(a.address) === "link-local")) {
    return {
      id: "lan-ip",
      status: "error",
      title: "Địa chỉ IP mạng nhà (LAN)",
      detail: `Chỉ thấy địa chỉ link-local (${list}) — thường là máy chưa nhận được IP từ router (DHCP).`,
      hint: "Ngắt/kết nối lại Wi-Fi trên máy tính hoặc khởi động lại router, chờ máy nhận IP dạng 192.168.x.x rồi thử lại.",
    };
  }
  if (chosenKind === "public") {
    return {
      id: "lan-ip",
      status: "warn",
      title: "Địa chỉ IP mạng nhà (LAN)",
      detail: `Địa chỉ đang chọn ${facts.chosenLanIp} không phải IP riêng trong nhà (các card: ${list}). Điện thoại cùng Wi-Fi có thể không tới được địa chỉ này.`,
      hint: "Thường do VPN/card mạng ảo. Tắt VPN hoặc nối máy tính vào đúng Wi-Fi nhà rồi chạy chẩn đoán lại.",
    };
  }
  const multi =
    usable.length > 1
      ? ` Máy có ${usable.length} địa chỉ (${list}); AirBridge chọn ${facts.chosenLanIp} — điện thoại phải cùng mạng với địa chỉ này.`
      : "";
  return {
    id: "lan-ip",
    status: "ok",
    title: "Địa chỉ IP mạng nhà (LAN)",
    detail: `Đang dùng ${facts.chosenLanIp}:${facts.port} (IP riêng trong nhà).${multi}`,
  };
}

function mdnsCheck(facts: DiagnosticsFacts): DiagnosticCheck {
  const { mdns } = facts;
  if (!mdns.enabled) {
    return {
      id: "mdns",
      status: "off",
      title: "Địa chỉ .local (mDNS)",
      detail: "Đang tắt quảng bá tên .local trong Cài đặt nâng cao — mở bằng QR hoặc IP LAN vẫn bình thường.",
      hint: "Muốn mở bằng tên máy thay vì IP thì bật lại mDNS trong Cài đặt nâng cao trên PC.",
    };
  }
  if (mdns.active) {
    return {
      id: "mdns",
      status: "ok",
      title: "Địa chỉ .local (mDNS)",
      detail: `Đang quảng bá http://${mdns.hostname}:${facts.port} trong mạng nhà. Chẩn đoán chỉ xác nhận phía máy tính đang phát — chưa chứng minh điện thoại phân giải được tên này (một số router chặn thiết bị thấy nhau).`,
      hint: "Nếu điện thoại không mở được tên .local, hãy dùng QR/IP LAN và kiểm tra router có bật cách ly thiết bị (AP/client isolation) không.",
    };
  }
  return {
    id: "mdns",
    status: "warn",
    title: "Địa chỉ .local (mDNS)",
    detail: `Đã bật nhưng chưa phát được${mdns.error ? `: ${sanitizeDiagnosticText(mdns.error)}` : ""}. Địa chỉ QR/IP LAN không bị ảnh hưởng.`,
    hint: "Kiểm tra tường lửa cho phép UDP 5353, hoặc tắt/bật lại mDNS trong Cài đặt nâng cao; trong lúc chờ cứ dùng QR/IP LAN.",
  };
}

function httpsCheck(facts: DiagnosticsFacts, now: Date): DiagnosticCheck {
  const { https } = facts;
  const title = "HTTPS mạng nhà (CA cục bộ)";
  if (!https.enabled && !https.active) {
    return {
      id: "https",
      status: "off",
      title,
      detail: "Đang tắt (mặc định). HTTP trong Wi-Fi nhà vẫn dùng bình thường; HTTPS chỉ là tùy chọn thêm.",
    };
  }
  if (https.enabled && !https.hasCert) {
    return {
      id: "https",
      status: "error",
      title,
      detail: "Đã bật HTTPS nhưng chưa có chứng chỉ CA cục bộ nên cổng HTTPS chưa chạy được.",
      hint: "Vào Cài đặt nâng cao trên PC, tạo chứng chỉ HTTPS rồi khởi động lại AirBridge.",
    };
  }
  if (https.validTo) {
    const validTo = new Date(https.validTo);
    if (!Number.isNaN(validTo.getTime()) && validTo.getTime() <= now.getTime()) {
      return {
        id: "https",
        status: "error",
        title,
        detail: `Chứng chỉ HTTPS đã hết hạn ngày ${https.validTo.slice(0, 10)}.`,
        hint: "Tạo lại chứng chỉ trong Cài đặt nâng cao trên PC, cài lại CA trên điện thoại rồi khởi động lại AirBridge.",
      };
    }
  }
  if (https.enabled && !https.active) {
    return {
      id: "https",
      status: "warn",
      title,
      detail: `Đã bật và có chứng chỉ nhưng cổng HTTPS ${facts.httpsPort} chưa hoạt động${https.restartRequired ? " — cần khởi động lại AirBridge để áp dụng" : ""}.`,
      hint: "Khởi động lại AirBridge trên PC rồi chạy chẩn đoán lại.",
    };
  }
  if (!https.enabled && https.active) {
    return {
      id: "https",
      status: "warn",
      title,
      detail: `Cổng HTTPS ${facts.httpsPort} vẫn đang chạy dù cài đặt đã tắt — cần khởi động lại AirBridge để tắt hẳn.`,
      hint: "Khởi động lại AirBridge trên PC.",
    };
  }
  const expiry = https.validTo ? ` Chứng chỉ còn hạn tới ${https.validTo.slice(0, 10)}.` : "";
  return {
    id: "https",
    status: "ok",
    title,
    detail: `Đang chạy ở cổng ${facts.httpsPort}.${expiry} Chẩn đoán chưa kiểm chứng điện thoại đã tin cậy CA cục bộ hay chưa — đó là bước cài trên từng điện thoại.`,
  };
}

function relayCheck(facts: DiagnosticsFacts): DiagnosticCheck {
  const { relay } = facts;
  const title = "Gửi từ xa khác mạng (relay tự host)";
  if (!relay.enabled) {
    return {
      id: "relay",
      status: "off",
      title,
      detail: "Đang tắt (mặc định). Gửi file trong cùng Wi-Fi nhà không cần relay.",
    };
  }
  if (!relay.relayUrl.trim()) {
    return {
      id: "relay",
      status: "error",
      title,
      detail: "Đã bật gửi từ xa nhưng chưa nhập địa chỉ relay (wss://…).",
      hint: "Nhập địa chỉ relay tự host trong mục Gửi từ xa ở Cài đặt nâng cao trên PC.",
    };
  }
  const scheme = urlScheme(relay.relayUrl);
  if (scheme !== "wss" && scheme !== "ws") {
    return {
      id: "relay",
      status: "error",
      title,
      detail: "Địa chỉ relay không phải wss:// hợp lệ.",
      hint: "Sửa địa chỉ relay thành dạng wss://ten-mien-cua-ban trong Cài đặt nâng cao trên PC.",
    };
  }
  if (relay.requiresRegisterToken && !relay.hasRegisterToken) {
    return {
      id: "relay",
      status: "error",
      title,
      detail: "Đã có địa chỉ relay nhưng chưa lưu mã đăng ký relay trên PC.",
      hint: "Nhập mã đăng ký (RELAY_REGISTER_TOKEN của máy chủ relay) trong mục Gửi từ xa trên PC.",
    };
  }
  const senderScheme = urlScheme(relay.senderUrl);
  const senderNote =
    senderScheme !== "https"
      ? " Trang gửi tin cậy hiện không phải https:// — nên đổi về trang HTTPS mặc định."
      : "";
  const sessionNote = relay.activeSessionState
    ? ` Đang có phiên gửi từ xa ở trạng thái “${sanitizeDiagnosticText(relay.activeSessionState, 40)}”.`
    : "";
  const errorNote = relay.lastError
    ? ` Lỗi phiên gần nhất: ${sanitizeDiagnosticText(relay.lastError)}`
    : "";
  const authNote = relay.requiresRegisterToken
    ? " + mã đăng ký đã lưu"
    : " — relay mặc định không cần mã đăng ký";
  return {
    id: "relay",
    status: "unknown",
    title,
    detail: `Cấu hình đủ (địa chỉ ${scheme}://${authNote}) nhưng chẩn đoán không tự kết nối ra relay nên chưa kiểm chứng relay có tới được hay không.${sessionNote}${errorNote}${senderNote}`,
    hint: "Tạo mã QR gửi từ xa mới và thử quét bằng điện thoại dùng 4G — đó là phép thử thật duy nhất.",
  };
}

export function buildDiagnostics(facts: DiagnosticsFacts): ConnectionDiagnostics {
  const now = facts.now ?? new Date();
  const checks: DiagnosticCheck[] = [
    {
      id: "server",
      status: "ok",
      title: "Máy chủ AirBridge trên PC",
      detail: `Đang chạy phiên bản ${facts.version} (${facts.platform}), cổng ${facts.port}, và vừa trả lời yêu cầu chẩn đoán này.`,
    },
    lanCheck(facts),
    mdnsCheck(facts),
    httpsCheck(facts, now),
    relayCheck(facts),
    facts.devices.paired === 0
      ? {
          id: "devices",
          status: "warn" as const,
          title: "Thiết bị đã ghép đôi",
          detail: "Chưa có điện thoại nào ghép đôi với máy tính này.",
          hint: "Quét mã QR ghép đôi trên trang chủ AirBridge bằng điện thoại cùng Wi-Fi nhà.",
        }
      : {
          id: "devices",
          status: "ok" as const,
          title: "Thiết bị đã ghép đôi",
          detail: `Có ${facts.devices.paired} thiết bị đã ghép, ${facts.devices.online} đang mở kết nối lúc chẩn đoán.`,
        },
  ];
  const summary: Record<DiagnosticStatus, number> = {
    ok: 0,
    warn: 0,
    error: 0,
    off: 0,
    unknown: 0,
  };
  for (const check of checks) summary[check.status] += 1;
  return {
    checkedAt: now.toISOString(),
    version: facts.version,
    platform: facts.platform,
    checks,
    summary,
  };
}

// Tích hợp tiện tay cho Windows (HKCU Explorer context menu "Gửi sang iPhone",
// xử lý tham số --send-file và stream file tới server nội bộ).
// - Dùng HKCU (KHÔNG cần quyền Administrator), gọi reg.exe qua execFile với args cố định (không shell).
// - Guard process.platform === "win32": trên Linux/macOS/dev là no-op an toàn.
// - LƯU Ý: Chưa kiểm chứng thực tế trên máy Windows thật (mới unit-test logic thuần trên Linux).
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";

export const HKCU_CONTEXT_MENU_KEY = "HKCU\\Software\\Classes\\*\\shell\\AirBridgeSendToiPhone";
export const HKCU_CONTEXT_MENU_COMMAND_KEY = `${HKCU_CONTEXT_MENU_KEY}\\command`;
export const CONTEXT_MENU_LABEL = "Gửi sang iPhone (AirBridge)";

export interface RegistryCommandSpec {
  file: string;
  args: string[];
}

export interface IntegrationResult {
  ok: boolean;
  unsupported?: boolean;
  note?: string;
  error?: string;
}

export type ExecRunner = (file: string, args: string[]) => Promise<{ stdout: string; stderr: string }>;

function defaultExecRunner(file: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 10_000 }, (err, stdout, stderr) => {
      if (err) reject(err);
      else resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

/** Tách danh sách đường dẫn file sau cờ --send-file từ process.argv / second-instance argv. */
export function parseSendFileArgs(argv: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--send-file" && i + 1 < argv.length) {
      const candidate = argv[i + 1] ?? "";
      if (candidate && !candidate.includes("\0")) {
        out.push(candidate);
      }
      i += 1;
    } else if (typeof arg === "string" && arg.startsWith("--send-file=")) {
      const candidate = arg.slice("--send-file=".length);
      if (candidate && !candidate.includes("\0")) {
        out.push(candidate);
      }
    }
  }
  return out;
}

/** Kiểm tra đường dẫn file thực thi trước khi ghi vào HKCU registry (chặn ký tự điều khiển / dấu ngoặc kép). */
export function validateExePathForRegistry(
  exePath: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = exePath.trim();
  if (!trimmed) return { ok: false, error: "Đường dẫn ứng dụng rỗng" };
  // eslint-disable-next-line no-control-regex -- chặn ký tự điều khiển/xuống dòng khi ghi registry
  if (/["\u0000-\u001f\u007f]/.test(trimmed)) {
    return { ok: false, error: "Đường dẫn ứng dụng chứa ký tự không an toàn" };
  }
  const isWinAbs = /^[a-zA-Z]:\\/.test(trimmed) || trimmed.startsWith("\\\\");
  if (!isWinAbs && !path.isAbsolute(trimmed)) {
    return { ok: false, error: "Đường dẫn ứng dụng phải là đường dẫn tuyệt đối" };
  }
  return { ok: true, value: trimmed };
}

/** Tạo danh sách lệnh reg.exe cố định để đăng ký menu chuột phải Explorer trong HKCU (không cần admin). */
export function buildRegisterContextMenuCommands(exePath: string): RegistryCommandSpec[] {
  const checked = validateExePathForRegistry(exePath);
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  const cleanExe = checked.value;
  return [
    {
      file: "reg.exe",
      args: ["add", HKCU_CONTEXT_MENU_KEY, "/ve", "/t", "REG_SZ", "/d", CONTEXT_MENU_LABEL, "/f"],
    },
    {
      file: "reg.exe",
      args: ["add", HKCU_CONTEXT_MENU_KEY, "/v", "Icon", "/t", "REG_SZ", "/d", `"${cleanExe}",0`, "/f"],
    },
    {
      file: "reg.exe",
      args: [
        "add",
        HKCU_CONTEXT_MENU_COMMAND_KEY,
        "/ve",
        "/t",
        "REG_SZ",
        "/d",
        `"${cleanExe}" --send-file "%1"`,
        "/f",
      ],
    },
  ];
}

/** Tạo lệnh reg.exe cố định để gỡ sạch khóa HKCU menu chuột phải Explorer. */
export function buildUnregisterContextMenuCommand(): RegistryCommandSpec {
  return {
    file: "reg.exe",
    args: ["delete", HKCU_CONTEXT_MENU_KEY, "/f"],
  };
}

export async function registerExplorerContextMenu(
  exePath: string,
  options: { platform?: string; runner?: ExecRunner } = {},
): Promise<IntegrationResult> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") {
    return {
      ok: false,
      unsupported: true,
      note: "Menu chuột phải Explorer chỉ hỗ trợ Windows (win32) — no-op trên nền tảng hiện tại.",
    };
  }
  const checked = validateExePathForRegistry(exePath);
  if (!checked.ok) return { ok: false, error: checked.error };
  const runner = options.runner ?? defaultExecRunner;
  try {
    for (const cmd of buildRegisterContextMenuCommands(checked.value)) {
      await runner(cmd.file, cmd.args);
    }
    return {
      ok: true,
      note: 'Đã thêm “Gửi sang iPhone (AirBridge)” vào menu chuột phải Explorer (HKCU, không cần admin).',
    };
  } catch (err) {
    return {
      ok: false,
      error: `Không ghi được HKCU registry: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function unregisterExplorerContextMenu(
  options: { platform?: string; runner?: ExecRunner } = {},
): Promise<IntegrationResult> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") {
    return {
      ok: false,
      unsupported: true,
      note: "Menu chuột phải Explorer chỉ hỗ trợ Windows (win32) — no-op trên nền tảng hiện tại.",
    };
  }
  const runner = options.runner ?? defaultExecRunner;
  const cmd = buildUnregisterContextMenuCommand();
  try {
    await runner(cmd.file, cmd.args);
    return { ok: true, note: "Đã gỡ menu chuột phải Explorer (HKCU)." };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Nếu khóa đã không tồn tại coi như đã gỡ sạch.
    if (/unable to find|cannot find|không tìm thấy|exit code 1/i.test(msg)) {
      return { ok: true, note: "Menu chuột phải Explorer đã được gỡ sạch." };
    }
    return { ok: false, error: `Không gỡ được HKCU registry: ${msg}` };
  }
}

export async function isExplorerContextMenuRegistered(
  options: { platform?: string; runner?: ExecRunner } = {},
): Promise<boolean> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") return false;
  const runner = options.runner ?? defaultExecRunner;
  try {
    await runner("reg.exe", ["query", HKCU_CONTEXT_MENU_KEY]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stream trực tiếp 1 file cục bộ từ PC lên endpoint localhost POST /api/desktop/send
 * (không nạp cả file lớn vào RAM và không tạo API đọc file tuỳ ý trên server).
 */
export async function streamLocalFileToAirBridge(params: {
  port: number;
  filePath: string;
  targetDeviceId?: string;
}): Promise<{ ok: boolean; targetDeviceName?: string; onlineTargets?: number; error?: string }> {
  const stat = await fsp.lstat(params.filePath).catch(() => null);
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) {
    return { ok: false, error: "File không tồn tại hoặc không phải file thường hợp lệ" };
  }
  const fileName = path.basename(params.filePath).replace(/["\r\n]/g, "_");
  const boundary = `----AirBridgeDesktop${crypto.randomBytes(8).toString("hex")}`;
  const headerBuf = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n`,
    "utf8",
  );
  const footerBuf = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  const totalLength = headerBuf.length + stat.size + footerBuf.length;

  return new Promise((resolve) => {
    const qs = params.targetDeviceId
      ? `?targetDeviceId=${encodeURIComponent(params.targetDeviceId)}`
      : "";
    const req = http.request(
      {
        host: "127.0.0.1",
        port: params.port,
        path: `/api/desktop/send${qs}`,
        method: "POST",
        headers: {
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": String(totalLength),
          ...(params.targetDeviceId ? { "X-Target-Device-Id": params.targetDeviceId } : {}),
        },
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (d) => {
          raw += d;
        });
        res.on("end", () => {
          try {
            const parsed = JSON.parse(raw) as {
              ok?: boolean;
              error?: string;
              data?: { targetDeviceName?: string; onlineTargets?: number };
            };
            if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300 && parsed.ok) {
              resolve({
                ok: true,
                ...(parsed.data?.targetDeviceName !== undefined
                  ? { targetDeviceName: parsed.data.targetDeviceName }
                  : {}),
                ...(parsed.data?.onlineTargets !== undefined
                  ? { onlineTargets: parsed.data.onlineTargets }
                  : {}),
              });
            } else {
              resolve({ ok: false, error: parsed.error ?? `Máy chủ trả lỗi (${res.statusCode ?? 0})` });
            }
          } catch {
            resolve({ ok: false, error: `Phản hồi không hợp lệ (${res.statusCode ?? 0})` });
          }
        });
      },
    );
    req.on("error", (err) => {
      resolve({ ok: false, error: `Không kết nối được server AirBridge: ${err.message}` });
    });

    req.write(headerBuf);
    const rs = fs.createReadStream(params.filePath, { highWaterMark: 256 * 1024 });
    rs.on("error", (err) => {
      req.destroy(err);
    });
    rs.on("end", () => {
      req.end(footerBuf);
    });
    rs.pipe(req, { end: false });
  });
}

// PlatformAdapter: mọi thao tác hệ điều hành đi qua đây.
// Windows: execFile với args cố định, dữ liệu động đi qua stdin, KHÔNG nội suy input người dùng vào shell.
// Linux/macOS/dev: điều khiển chuột/phím dùng chế độ mock/no-op có ghi log tối thiểu (không log nội dung gõ)
// để kiểm chứng logic/UI; lệnh nguồn (tắt/khởi động lại/hủy) dùng bảng allowlist cố định theo platform qua execFile;
// mDNS dùng responder thuần Node.js (apps/server/src/mdns.ts, 0 dependency).
import { execFile } from "node:child_process";
import type {
  PlatformCapabilities,
  RemoteAction,
  RemoteCommand,
  RemotePowerAction,
  RemoteSpecialKey,
} from "@airbridge/shared";
import { MdnsResponder, type MdnsStateChange, type MdnsTransport } from "./mdns.js";
import { isRemotePowerAction } from "./remote.js";

export interface PlatformResult {
  ok: boolean;
  unsupported?: boolean;
  /** true khi hệ điều hành từ chối vì thiếu quyền thực thi lệnh (vd lệnh nguồn trên Linux/macOS). */
  permissionDenied?: boolean;
  /** true khi chạy ở chế độ mô phỏng (mock/no-op trên Linux/dev — không điều khiển chuột/phím OS thật). */
  simulated?: boolean;
  /** Độ trễ thực tế của lệnh nguồn đã thực thi (giây); 0 = thực thi ngay, không có đếm ngược. */
  delaySec?: number;
  /** Lệnh nguồn vừa chạy có thể hủy được bằng power-cancel-shutdown hay không. */
  cancellable?: boolean;
  note?: string;
  error?: string;
}

export interface ClipboardReadResult extends PlatformResult {
  text?: string;
}

export interface MdnsStartOptions {
  hostname?: string;
  version?: string;
  getIp?: () => string;
  allowLoopbackIp?: boolean;
  announceDelayMs?: number;
  probeDelayMs?: number;
  transportFactory?: () => MdnsTransport;
  membershipInterfaces?: string[];
  onError?: (err: Error) => void;
  onStateChange?: (state: MdnsStateChange) => void;
}

export interface MdnsStartResult extends PlatformResult {
  hostname?: string;
  serviceName?: string;
  serviceType?: string;
  stop?: () => Promise<void>;
}

export interface PlatformAdapter {
  readonly platform: string;
  readonly supportsClipboard: boolean;
  readonly supportsOpenFile: boolean;
  readonly supportsOpenFolder: boolean;
  readonly supportsRemote: boolean;
  readonly remoteMode: "windows" | "mock" | "unsupported";
  readonly supportsPowerControl?: boolean;
  readonly supportsPowerCancel?: boolean;
  readonly powerDelaySec?: number | undefined;
  readClipboard(): Promise<ClipboardReadResult>;
  writeClipboard(text: string): Promise<PlatformResult>;
  openUrl(url: string): Promise<PlatformResult>;
  openFile(filePath: string): Promise<PlatformResult>;
  openFolder(dir: string): Promise<PlatformResult>;
  remote(command: RemoteCommand): Promise<PlatformResult>;
  /** Quảng bá mDNS/DNS-SD thuần Node (<ten-may>.local + _airbridge._tcp.local). */
  startMdns(port: number, options?: MdnsStartOptions): Promise<MdnsStartResult>;
}

export function getPlatformCapabilities(adapter: PlatformAdapter): PlatformCapabilities {
  return {
    openFile: adapter.supportsOpenFile,
    openFolder: adapter.supportsOpenFolder,
    remote: adapter.supportsRemote,
    remoteMode: adapter.remoteMode,
    clipboard: adapter.supportsClipboard,
    ...(adapter.supportsPowerControl !== undefined
      ? { powerControl: adapter.supportsPowerControl }
      : {}),
    ...(adapter.supportsPowerCancel !== undefined
      ? { powerCancel: adapter.supportsPowerCancel }
      : {}),
    ...(adapter.powerDelaySec !== undefined ? { powerDelaySec: adapter.powerDelaySec } : {}),
  };
}

function unsupported(what: string): PlatformResult {
  return { ok: false, unsupported: true, error: `${what} chưa được hỗ trợ trên nền tảng này` };
}

export interface RunOptions {
  input?: string;
  timeoutMs?: number;
}

export type ExecFileRunner = (
  file: string,
  args: string[],
  options?: RunOptions,
) => Promise<{ stdout: string }>;

function run(file: string, args: string[], options: RunOptions = {}): Promise<{ stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      { timeout: options.timeoutMs ?? 10_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err) reject(err instanceof Error ? err : new Error(String(err)));
        else resolve({ stdout });
      },
    );
    if (options.input !== undefined) {
      child.stdin?.end(options.input, "utf8");
    }
  });
}

export interface PowerCommandSpec {
  readonly file: string;
  readonly args: readonly string[];
  readonly delaySec: number;
  readonly cancellable: boolean;
}

/**
 * Bảng allowlist cố định các lệnh nguồn theo hệ điều hành.
 * TUYỆT ĐỐI không nhận tham số từ client; mọi lệnh gọi qua execFile với mảng args bất biến.
 * Trên Linux chỉ dùng lệnh `shutdown` hẹn giờ (+1 phút, hủy được bằng `shutdown -c`) — KHÔNG fallback
 * sang `systemctl poweroff`/`reboot` tức thì để tránh tắt nguồn không thể hủy sai với đếm ngược trên UI.
 */
export function getPowerCommandSpec(
  platform: string,
  action: RemotePowerAction,
): PowerCommandSpec | null {
  if (platform === "win32") {
    if (action === "power-shutdown") {
      return { file: "shutdown.exe", args: ["/s", "/t", "30"], delaySec: 30, cancellable: true };
    }
    if (action === "power-restart") {
      return { file: "shutdown.exe", args: ["/r", "/t", "30"], delaySec: 30, cancellable: true };
    }
    if (action === "power-cancel-shutdown") {
      return { file: "shutdown.exe", args: ["/a"], delaySec: 0, cancellable: false };
    }
  }
  if (platform === "linux") {
    if (action === "power-shutdown") {
      return {
        file: "shutdown",
        args: ["-h", "+1"],
        delaySec: 60,
        cancellable: true,
      };
    }
    if (action === "power-restart") {
      return {
        file: "shutdown",
        args: ["-r", "+1"],
        delaySec: 60,
        cancellable: true,
      };
    }
    if (action === "power-cancel-shutdown") {
      return { file: "shutdown", args: ["-c"], delaySec: 0, cancellable: false };
    }
  }
  if (platform === "darwin") {
    if (action === "power-shutdown") {
      return {
        file: "osascript",
        args: ["-e", 'tell application "System Events" to shut down'],
        delaySec: 0,
        cancellable: false,
      };
    }
    if (action === "power-restart") {
      return {
        file: "osascript",
        args: ["-e", 'tell application "System Events" to restart'],
        delaySec: 0,
        cancellable: false,
      };
    }
    // macOS không có lệnh chuẩn hủy tắt máy an toàn không cần root.
    return null;
  }
  return null;
}

const PERMISSION_ERR_RE =
  /permission denied|access is denied|access denied|must be root|super-user|not authorized|interactive authentication required|operation not permitted|not permitted|privilege/i;

const NO_PENDING_SHUTDOWN_RE =
  /no shutdown was in progress|no scheduled shutdown|unable to abort|1116/i;

function extractErrorDetails(err: unknown): { code: string | number | undefined; message: string } {
  const e = err as { code?: string | number; stderr?: string; message?: string } | null;
  const code = e?.code;
  const parts = [e?.message ?? "", typeof e?.stderr === "string" ? e.stderr : ""].filter(Boolean);
  return { code, message: parts.join(" ") || String(err) };
}

/** Thực thi lệnh nguồn theo allowlist cố định qua execFile runner; trả lỗi trung thực khi không hỗ trợ/thiếu quyền. */
export async function executePowerAction(
  platform: string,
  action: RemotePowerAction,
  runner: ExecFileRunner = run,
): Promise<PlatformResult> {
  const spec = getPowerCommandSpec(platform, action);
  if (!spec) {
    const label =
      action === "power-cancel-shutdown"
        ? "Hủy tắt máy tính"
        : action === "power-restart"
          ? "Khởi động lại máy tính"
          : "Tắt máy tính";
    return unsupported(label);
  }

  try {
    await runner(spec.file, [...spec.args], { timeoutMs: 10_000 });
  } catch (err) {
    const info = extractErrorDetails(err);
    if (info.code === "ENOENT") {
      return {
        ok: false,
        unsupported: true,
        error:
          platform === "linux"
            ? "Hệ thống Linux không có lệnh shutdown hẹn giờ — không thực hiện tắt nguồn tức thì ngoài ý muốn"
            : "Hệ thống không có lệnh nguồn được hỗ trợ để thực hiện thao tác này",
      };
    }
    if (
      info.code === "EACCES" ||
      info.code === "EPERM" ||
      PERMISSION_ERR_RE.test(info.message)
    ) {
      return {
        ok: false,
        permissionDenied: true,
        error: "Không đủ quyền hệ thống để tắt/khởi động lại máy tính này",
      };
    }
    if (
      action === "power-cancel-shutdown" &&
      (info.code === 1116 || NO_PENDING_SHUTDOWN_RE.test(info.message))
    ) {
      return {
        ok: false,
        error: "Hiện không có lịch tắt hoặc khởi động lại nào đang chờ để hủy",
      };
    }
    return {
      ok: false,
      error:
        action === "power-cancel-shutdown"
          ? "Không hủy được lịch tắt máy tính trên hệ thống"
          : "Không thực hiện được lệnh nguồn trên máy tính",
    };
  }

  if (action === "power-cancel-shutdown") {
    return {
      ok: true,
      delaySec: 0,
      cancellable: false,
      note: "Đã hủy lịch tắt / khởi động lại máy tính",
    };
  }
  const verb = action === "power-restart" ? "khởi động lại" : "tắt";
  if (spec.delaySec <= 0) {
    return {
      ok: true,
      delaySec: 0,
      cancellable: false,
      note: `Đã gửi lệnh ${verb} máy tính`,
    };
  }
  const delayLabel = spec.delaySec === 60 ? "1 phút" : `${spec.delaySec} giây`;
  return {
    ok: true,
    delaySec: spec.delaySec,
    cancellable: spec.cancellable,
    note: `Đã hẹn ${verb} máy tính sau ${delayLabel}${spec.cancellable ? " — bấm Hủy tắt máy nếu đổi ý" : ""}`,
  };
}

async function startNodeMdns(port: number, options: MdnsStartOptions = {}): Promise<MdnsStartResult> {
  const responder = new MdnsResponder({
    port,
    ...(options.hostname !== undefined ? { hostname: options.hostname } : {}),
    ...(options.version !== undefined ? { version: options.version } : {}),
    ...(options.getIp ? { getIp: options.getIp } : {}),
    ...(options.allowLoopbackIp !== undefined ? { allowLoopbackIp: options.allowLoopbackIp } : {}),
    ...(options.announceDelayMs !== undefined ? { announceDelayMs: options.announceDelayMs } : {}),
    ...(options.probeDelayMs !== undefined ? { probeDelayMs: options.probeDelayMs } : {}),
    ...(options.transportFactory ? { transportFactory: options.transportFactory } : {}),
    ...(options.membershipInterfaces !== undefined
      ? { membershipInterfaces: options.membershipInterfaces }
      : {}),
    ...(options.onError ? { onError: options.onError } : {}),
    ...(options.onStateChange ? { onStateChange: options.onStateChange } : {}),
  });
  const outcome = await responder.start();
  if (!outcome.ok) {
    return {
      ok: false,
      hostname: outcome.hostname,
      serviceName: outcome.serviceName,
      serviceType: outcome.serviceType,
      ...(outcome.error ? { error: outcome.error } : {}),
    };
  }
  return {
    ok: true,
    hostname: outcome.hostname,
    serviceName: outcome.serviceName,
    serviceType: outcome.serviceType,
    stop: () => responder.stop(),
  };
}

// Bảng mã Virtual-Key cố định cho hành động media/âm lượng/trình chiếu (không có nội suy chuỗi).
const SIMPLE_VK_CODES: Partial<Record<RemoteAction, number>> = {
  "volume-up": 0xaf,
  "volume-down": 0xae,
  mute: 0xad,
  "media-play-pause": 0xb3,
  "media-next": 0xb0,
  "media-prev": 0xb1,
  "present-prev": 0x25, // VK_LEFT
  "present-next": 0x27, // VK_RIGHT
};

// Allowlist mã Virtual-Key cố định cho phím đặc biệt bàn phím.
const SPECIAL_KEY_VK_CODES: Readonly<Record<RemoteSpecialKey, number>> = {
  Enter: 0x0d,
  Backspace: 0x08,
  Tab: 0x09,
  Escape: 0x1b,
  Space: 0x20,
  ArrowLeft: 0x25,
  ArrowUp: 0x26,
  ArrowRight: 0x27,
  ArrowDown: 0x28,
  PageUp: 0x21,
  PageDown: 0x22,
  End: 0x23,
  Home: 0x24,
  F1: 0x70,
  F2: 0x71,
  F3: 0x72,
  F4: 0x73,
  F5: 0x74,
  F6: 0x75,
  F7: 0x76,
  F8: 0x77,
  F9: 0x78,
  F10: 0x79,
  F11: 0x7a,
  F12: 0x7b,
};

function keyTapScript(vk: number): string {
  return [
    "Add-Type -Namespace AirBridge -Name Keys -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, System.UIntPtr dwExtraInfo);';",
    `[AirBridge.Keys]::keybd_event(${vk}, 0, 0, [System.UIntPtr]::Zero);`,
    `[AirBridge.Keys]::keybd_event(${vk}, 0, 2, [System.UIntPtr]::Zero);`,
  ].join(" ");
}

// Script PowerShell cố định cho di chuyển chuột tương đối (dx,dy đi qua stdin). Chưa đo Windows thật.
const MOUSE_MOVE_SCRIPT = [
  "Add-Type -TypeDefinition @'",
  "using System.Runtime.InteropServices;",
  "public static class AirBridgeMouseMove {",
  "  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }",
  "  [DllImport(\"user32.dll\")] public static extern bool GetCursorPos(out POINT lpPoint);",
  "  [DllImport(\"user32.dll\")] public static extern bool SetCursorPos(int X, int Y);",
  "}",
  "'@;",
  "$parts = ([Console]::In.ReadToEnd()).Trim().Split(',');",
  "$dx = [int]$parts[0]; $dy = [int]$parts[1];",
  "$pt = New-Object AirBridgeMouseMove+POINT;",
  "[void][AirBridgeMouseMove]::GetCursorPos([ref]$pt);",
  "[void][AirBridgeMouseMove]::SetCursorPos($pt.X + $dx, $pt.Y + $dy);",
].join("\n");

const MOUSE_CLICK_LEFT_SCRIPT = [
  "Add-Type -Namespace AirBridge -Name MouseBtn -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, System.UIntPtr dwExtraInfo);';",
  "[AirBridge.MouseBtn]::mouse_event(0x0002, 0, 0, 0, [System.UIntPtr]::Zero);",
  "[AirBridge.MouseBtn]::mouse_event(0x0004, 0, 0, 0, [System.UIntPtr]::Zero);",
].join(" ");

const MOUSE_CLICK_RIGHT_SCRIPT = [
  "Add-Type -Namespace AirBridge -Name MouseBtn -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, System.UIntPtr dwExtraInfo);';",
  "[AirBridge.MouseBtn]::mouse_event(0x0008, 0, 0, 0, [System.UIntPtr]::Zero);",
  "[AirBridge.MouseBtn]::mouse_event(0x0010, 0, 0, 0, [System.UIntPtr]::Zero);",
].join(" ");

// Script PowerShell cố định cho cuộn dọc (dy đi qua stdin). Chưa đo Windows thật.
const MOUSE_SCROLL_SCRIPT = [
  "Add-Type -Namespace AirBridge -Name MouseWheel -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, System.UIntPtr dwExtraInfo);';",
  "$dy = [int]([Console]::In.ReadToEnd()).Trim();",
  "[AirBridge.MouseWheel]::mouse_event(0x0800, 0, 0, $dy, [System.UIntPtr]::Zero);",
].join(" ");

// Script PowerShell cố định gõ văn bản Unicode qua Win32 SendInput (KEYEVENTF_UNICODE).
// Nội dung chữ đi qua stdin UTF-8, KHÔNG nội suy vào script và KHÔNG dùng SendKeys (tránh metacharacter).
// Chưa kiểm chứng trên máy Windows thật.
const KEYBOARD_TEXT_SCRIPT = [
  "Add-Type -TypeDefinition @'",
  "using System;",
  "using System.Runtime.InteropServices;",
  "public static class AirBridgeUnicodeInput {",
  "  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }",
  "  [StructLayout(LayoutKind.Explicit)] public struct InputUnion {",
  "    [FieldOffset(0)] public MOUSEINPUT mi;",
  "    [FieldOffset(0)] public KEYBDINPUT ki;",
  "  }",
  "  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {",
  "    public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;",
  "  }",
  "  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {",
  "    public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;",
  "  }",
  "  [DllImport(\"user32.dll\", SetLastError = true)] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);",
  "  public static void SendText(string text) {",
  "    int size = Marshal.SizeOf(typeof(INPUT));",
  "    foreach (char ch in text) {",
  "      if (ch == '\\r') continue;",
  "      INPUT[] pair = new INPUT[2];",
  "      if (ch == '\\n' || ch == '\\t') {",
  "        ushort vk = (ch == '\\n') ? (ushort)0x0D : (ushort)0x09;",
  "        pair[0].type = 1; pair[0].U.ki.wVk = vk; pair[0].U.ki.dwFlags = 0;",
  "        pair[1].type = 1; pair[1].U.ki.wVk = vk; pair[1].U.ki.dwFlags = 0x0002;",
  "      } else {",
  "        pair[0].type = 1; pair[0].U.ki.wScan = (ushort)ch; pair[0].U.ki.dwFlags = 0x0004;",
  "        pair[1].type = 1; pair[1].U.ki.wScan = (ushort)ch; pair[1].U.ki.dwFlags = 0x0006;",
  "      }",
  "      SendInput(2, pair, size);",
  "    }",
  "  }",
  "}",
  "'@;",
  "[Console]::InputEncoding = [System.Text.Encoding]::UTF8;",
  "$t = [Console]::In.ReadToEnd();",
  "[AirBridgeUnicodeInput]::SendText($t);",
].join("\n");

export class WindowsAdapter implements PlatformAdapter {
  readonly platform = "win32";
  readonly supportsClipboard = true;
  readonly supportsOpenFile = true;
  readonly supportsOpenFolder = true;
  readonly supportsRemote = true;
  readonly remoteMode = "windows" as const;
  readonly supportsPowerControl = true;
  readonly supportsPowerCancel = true;
  readonly powerDelaySec = 30;
  private readonly runner: ExecFileRunner;

  constructor(runner: ExecFileRunner = run) {
    this.runner = runner;
  }

  async readClipboard(): Promise<ClipboardReadResult> {
    try {
      // Ép UTF-8 ở stdout để dấu tiếng Việt không hỏng theo codepage mặc định.
      const { stdout } = await this.runner("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw",
      ]);
      return { ok: true, text: stdout.replace(/\r\n$/, "") };
    } catch (err) {
      return {
        ok: false,
        error: `Không đọc được clipboard Windows: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async writeClipboard(text: string): Promise<PlatformResult> {
    try {
      // Script cố định, nội dung đi qua stdin dạng UTF-8 (clip.exe dễ hỏng dấu
      // tiếng Việt theo codepage). Chưa đo trên Windows thật.
      await this.runner(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; " +
            "$t = [Console]::In.ReadToEnd(); Set-Clipboard -Value $t",
        ],
        { input: text },
      );
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: `Không ghi được clipboard Windows: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async openUrl(url: string): Promise<PlatformResult> {
    // url đã được validate http/https ở tầng API; truyền dạng arg riêng, không qua shell.
    try {
      await this.runner("rundll32.exe", ["url.dll,FileProtocolHandler", url]);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: `Không mở được link: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async openFile(filePath: string): Promise<PlatformResult> {
    // filePath đã được kiểm tra nằm trong thư mục AirBridge và không phải file thực thi/script.
    // Truyền qua explorer.exe như arg cố định (không qua cmd shell). Chưa đo Windows thật.
    try {
      await this.runner("explorer.exe", [filePath]);
      return { ok: true };
    } catch {
      // explorer.exe thường trả exit code 1 dù đã chuyển sang shell Windows thành công.
      return { ok: true };
    }
  }

  async openFolder(dir: string): Promise<PlatformResult> {
    try {
      await this.runner("explorer.exe", [dir]);
      return { ok: true };
    } catch {
      // explorer.exe thường trả exit code 1 dù đã mở thành công.
      return { ok: true };
    }
  }

  async remote(command: RemoteCommand): Promise<PlatformResult> {
    if (isRemotePowerAction(command.action)) {
      return executePowerAction(this.platform, command.action, this.runner);
    }
    try {
      if (command.action === "lock") {
        await this.runner("rundll32.exe", ["user32.dll,LockWorkStation"]);
        return { ok: true };
      }
      if (command.action === "mouse-move") {
        await this.runner(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", MOUSE_MOVE_SCRIPT],
          { input: `${Math.trunc(command.dx)},${Math.trunc(command.dy)}` },
        );
        return { ok: true };
      }
      if (command.action === "mouse-click") {
        await this.runner("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          MOUSE_CLICK_LEFT_SCRIPT,
        ]);
        return { ok: true };
      }
      if (command.action === "mouse-right-click") {
        await this.runner("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          MOUSE_CLICK_RIGHT_SCRIPT,
        ]);
        return { ok: true };
      }
      if (command.action === "mouse-scroll") {
        await this.runner(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", MOUSE_SCROLL_SCRIPT],
          { input: String(Math.trunc(command.dy)) },
        );
        return { ok: true };
      }
      if (command.action === "keyboard-text") {
        await this.runner(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", KEYBOARD_TEXT_SCRIPT],
          { input: command.text },
        );
        return { ok: true };
      }
      if (command.action === "keyboard-key") {
        const vk = SPECIAL_KEY_VK_CODES[command.key];
        await this.runner("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          keyTapScript(vk),
        ]);
        return { ok: true };
      }
      const simpleVk = SIMPLE_VK_CODES[command.action];
      if (simpleVk !== undefined) {
        await this.runner("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          keyTapScript(simpleVk),
        ]);
        return { ok: true };
      }
      return { ok: false, error: "Hành động điều khiển không được hỗ trợ" };
    } catch (err) {
      return {
        ok: false,
        error: `Điều khiển từ xa thất bại: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async startMdns(port: number, options?: MdnsStartOptions): Promise<MdnsStartResult> {
    return startNodeMdns(port, options);
  }
}

/**
 * Linux/macOS/CI: không crash; clipboard báo unsupported; chuột/phím chạy chế độ mock/no-op
 * có ghi nhận loại lệnh (không log nội dung chữ gõ); lệnh nguồn dùng allowlist cố định qua execFile
 * và trả lỗi trung thực khi không hỗ trợ/thiếu quyền.
 */
export class PosixAdapter implements PlatformAdapter {
  readonly platform: string;
  readonly supportsClipboard = false;
  readonly supportsOpenFile: boolean;
  readonly supportsOpenFolder: boolean;
  readonly supportsRemote = true;
  readonly remoteMode = "mock" as const;
  readonly supportsPowerControl: boolean;
  readonly supportsPowerCancel: boolean;
  readonly powerDelaySec: number | undefined;
  readonly mockRemoteLog: { at: string; action: RemoteAction }[] = [];
  private readonly runner: ExecFileRunner;

  constructor(platform: string = process.platform, runner: ExecFileRunner = run) {
    this.platform = platform;
    this.runner = runner;
    const hasGui =
      platform === "darwin" || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
    this.supportsOpenFile = hasGui;
    this.supportsOpenFolder = hasGui;
    const shutdownSpec = getPowerCommandSpec(platform, "power-shutdown");
    this.supportsPowerControl = shutdownSpec !== null;
    this.supportsPowerCancel = getPowerCommandSpec(platform, "power-cancel-shutdown") !== null;
    this.powerDelaySec = shutdownSpec?.delaySec;
  }

  async readClipboard(): Promise<ClipboardReadResult> {
    return unsupported("Đọc clipboard hệ thống");
  }

  async writeClipboard(): Promise<PlatformResult> {
    return unsupported("Ghi clipboard hệ thống");
  }

  async openUrl(url: string): Promise<PlatformResult> {
    if (!this.supportsOpenFile) return unsupported("Mở link trên máy chủ");
    const opener = this.platform === "darwin" ? "open" : "xdg-open";
    try {
      await this.runner(opener, [url], { timeoutMs: 5_000 });
      return { ok: true };
    } catch {
      return unsupported("Mở link trên máy chủ");
    }
  }

  async openFile(filePath: string): Promise<PlatformResult> {
    if (!this.supportsOpenFile) return unsupported("Mở file trên máy chủ");
    const opener = this.platform === "darwin" ? "open" : "xdg-open";
    try {
      await this.runner(opener, [filePath], { timeoutMs: 5_000 });
      return { ok: true };
    } catch {
      return unsupported("Mở file trên máy chủ");
    }
  }

  async openFolder(dir: string): Promise<PlatformResult> {
    if (!this.supportsOpenFolder) return unsupported("Mở thư mục trên máy chủ");
    const opener = this.platform === "darwin" ? "open" : "xdg-open";
    try {
      await this.runner(opener, [dir], { timeoutMs: 5_000 });
      return { ok: true };
    } catch {
      return unsupported("Mở thư mục trên máy chủ");
    }
  }

  async remote(command: RemoteCommand): Promise<PlatformResult> {
    if (isRemotePowerAction(command.action)) {
      return executePowerAction(this.platform, command.action, this.runner);
    }
    // Mock/no-op cho chuột/phím/media trên Linux/dev: chỉ lưu loại hành động, tuyệt đối không lưu nội dung chữ gõ.
    this.mockRemoteLog.push({ at: new Date().toISOString(), action: command.action });
    if (this.mockRemoteLog.length > 200) {
      this.mockRemoteLog.splice(0, this.mockRemoteLog.length - 200);
    }
    return {
      ok: true,
      simulated: true,
      note: "Chế độ mô phỏng (Linux/dev no-op) — điều khiển chuột/phím OS thật chỉ chạy trên Windows",
    };
  }

  async startMdns(port: number, options?: MdnsStartOptions): Promise<MdnsStartResult> {
    return startNodeMdns(port, options);
  }
}

export function createPlatformAdapter(platform: string = process.platform): PlatformAdapter {
  return platform === "win32" ? new WindowsAdapter() : new PosixAdapter(platform);
}

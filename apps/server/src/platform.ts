// PlatformAdapter: mọi thao tác hệ điều hành đi qua đây.
// Windows: execFile với args cố định, KHÔNG nội suy input người dùng vào shell.
// Nền tảng không hỗ trợ: trả { ok:false, unsupported:true } rõ ràng, không crash,
// không giả vờ thành công.
import { execFile } from "node:child_process";
import type { RemoteAction } from "@airbridge/shared";

export interface PlatformResult {
  ok: boolean;
  unsupported?: boolean;
  error?: string;
}

export interface ClipboardReadResult extends PlatformResult {
  text?: string;
}

export interface PlatformAdapter {
  readonly platform: string;
  readonly supportsClipboard: boolean;
  readClipboard(): Promise<ClipboardReadResult>;
  writeClipboard(text: string): Promise<PlatformResult>;
  openUrl(url: string): Promise<PlatformResult>;
  openFolder(dir: string): Promise<PlatformResult>;
  remote(action: RemoteAction): Promise<PlatformResult>;
  /** Quảng bá mDNS/Bonjour. Chưa có thư viện MIT phù hợp đã kiểm chứng nên stub rõ ràng. */
  startMdns(port: number): Promise<PlatformResult>;
}

function unsupported(what: string): PlatformResult {
  return { ok: false, unsupported: true, error: `${what} chưa được hỗ trợ trên nền tảng này` };
}

interface RunOptions {
  input?: string;
  timeoutMs?: number;
}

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

// Script PowerShell CỐ ĐỊNH theo từng hành động (phím media/âm lượng qua keybd_event).
// Không có bất kỳ nội suy chuỗi nào từ người dùng.
const VK_CODES: Record<Exclude<RemoteAction, "lock">, number> = {
  "volume-up": 0xaf,
  "volume-down": 0xae,
  mute: 0xad,
  "media-play-pause": 0xb3,
  "media-next": 0xb0,
  "media-prev": 0xb1,
};

function mediaKeyScript(vk: number): string {
  return [
    "Add-Type -Namespace AirBridge -Name Keys -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, System.UIntPtr dwExtraInfo);';",
    `[AirBridge.Keys]::keybd_event(${vk}, 0, 0, [System.UIntPtr]::Zero);`,
    `[AirBridge.Keys]::keybd_event(${vk}, 0, 2, [System.UIntPtr]::Zero);`,
  ].join(" ");
}

export class WindowsAdapter implements PlatformAdapter {
  readonly platform = "win32";
  readonly supportsClipboard = true;

  async readClipboard(): Promise<ClipboardReadResult> {
    try {
      // Ép UTF-8 ở stdout để dấu tiếng Việt không hỏng theo codepage mặc định.
      const { stdout } = await run("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw",
      ]);
      return { ok: true, text: stdout.replace(/\r\n$/, "") };
    } catch (err) {
      return { ok: false, error: `Không đọc được clipboard Windows: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  async writeClipboard(text: string): Promise<PlatformResult> {
    try {
      // Script cố định, nội dung đi qua stdin dạng UTF-8 (clip.exe dễ hỏng dấu
      // tiếng Việt theo codepage). Chưa đo trên Windows thật.
      await run(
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
      return { ok: false, error: `Không ghi được clipboard Windows: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  async openUrl(url: string): Promise<PlatformResult> {
    // url đã được validate http/https ở tầng API; truyền dạng arg riêng, không qua shell.
    try {
      await run("rundll32.exe", ["url.dll,FileProtocolHandler", url]);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: `Không mở được link: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  async openFolder(dir: string): Promise<PlatformResult> {
    try {
      await run("explorer.exe", [dir]);
      return { ok: true };
    } catch {
      // explorer.exe thường trả exit code 1 dù đã mở thành công.
      return { ok: true };
    }
  }

  async remote(action: RemoteAction): Promise<PlatformResult> {
    try {
      if (action === "lock") {
        await run("rundll32.exe", ["user32.dll,LockWorkStation"]);
      } else {
        await run("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          mediaKeyScript(VK_CODES[action]),
        ]);
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: `Điều khiển từ xa thất bại: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  async startMdns(): Promise<PlatformResult> {
    return unsupported("mDNS/Bonjour");
  }
}

/** Linux/macOS/CI: không crash; clipboard/media/lock báo unsupported rõ ràng. */
export class PosixAdapter implements PlatformAdapter {
  readonly platform: string;
  readonly supportsClipboard = false;

  constructor(platform: string = process.platform) {
    this.platform = platform;
  }

  async readClipboard(): Promise<ClipboardReadResult> {
    return unsupported("Đọc clipboard hệ thống");
  }

  async writeClipboard(): Promise<PlatformResult> {
    return unsupported("Ghi clipboard hệ thống");
  }

  async openUrl(url: string): Promise<PlatformResult> {
    const opener = this.platform === "darwin" ? "open" : "xdg-open";
    try {
      await run(opener, [url], { timeoutMs: 5_000 });
      return { ok: true };
    } catch {
      return unsupported("Mở link trên máy chủ");
    }
  }

  async openFolder(dir: string): Promise<PlatformResult> {
    const opener = this.platform === "darwin" ? "open" : "xdg-open";
    try {
      await run(opener, [dir], { timeoutMs: 5_000 });
      return { ok: true };
    } catch {
      return unsupported("Mở thư mục trên máy chủ");
    }
  }

  async remote(): Promise<PlatformResult> {
    return unsupported("Điều khiển từ xa (âm lượng/media/khóa máy)");
  }

  async startMdns(): Promise<PlatformResult> {
    return unsupported("mDNS/Bonjour");
  }
}

export function createPlatformAdapter(platform: string = process.platform): PlatformAdapter {
  return platform === "win32" ? new WindowsAdapter() : new PosixAdapter(platform);
}

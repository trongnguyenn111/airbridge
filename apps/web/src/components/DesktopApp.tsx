import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, formatTime, type ClipItem, type Device, type PairingCreate, type SettingsInfo } from '../api';
import { useToast } from './Toasts';

function pairUrl(data: PairingCreate): string {
  const base = data.pairUrl || data.url || data.lanUrl || `${location.origin}/`;
  if (base.includes('pair=')) return base;
  return `${base}${base.includes('?') ? '&' : '?'}pair=${encodeURIComponent(data.pin)}`;
}

export default function DesktopApp() {
  const toast = useToast();
  const [serverName, setServerName] = useState('');
  const [pairing, setPairing] = useState<PairingCreate | null>(null);
  const [qr, setQr] = useState('');
  const [creating, setCreating] = useState(false);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [devicesError, setDevicesError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [clipText, setClipText] = useState('');
  const [clipItems, setClipItems] = useState<ClipItem[]>([]);
  const [settingsInfo, setSettingsInfo] = useState<SettingsInfo | null>(null);
  const [downloadDirInput, setDownloadDirInput] = useState('');

  const loadSettings = useCallback(async () => {
    try {
      const info = await api.settings();
      setSettingsInfo(info);
      setDownloadDirInput(info.settings.downloadDir);
    } catch { /* trang không phải localhost */ }
  }, []);

  async function patchSettings(patch: Partial<SettingsInfo['settings']>, okMsg: string) {
    try {
      const info = await api.updateSettings(patch);
      setSettingsInfo((prev) => (prev ? { ...prev, ...info } : info));
      toast(okMsg, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Không lưu được cài đặt', 'error');
      void loadSettings();
    }
  }

  const loadClip = useCallback(async () => {
    try { setClipItems((await api.clipboard()).items ?? []); } catch { /* giữ lịch sử cũ */ }
  }, []);

  const loadDevices = useCallback(async () => {
    try { setDevices(await api.devices()); setDevicesError(''); }
    catch (e) { setDevicesError(e instanceof Error ? e.message : 'Không tải được danh sách thiết bị'); }
  }, []);

  useEffect(() => {
    api.status().then((s) => setServerName(s.serverName ?? '')).catch(() => {});
    void loadDevices();
    void loadClip();
    void loadSettings();
    const poll = setInterval(() => { void loadDevices(); void loadClip(); }, 8000);
    // WebSocket localhost: nhận sự kiện mở link / file mới / ghép đôi từ iPhone.
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const connect = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as { type?: string; url?: string; from?: string; file?: { name?: string }; device?: { name?: string } };
          if (msg.type === 'open-link' && msg.url) {
            const opened = window.open(msg.url, '_blank', 'noopener');
            if (opened) toast(`Đã mở link từ ${msg.from ?? 'iPhone'}`, 'ok');
            else toast(`Trình duyệt chặn cửa sổ mới — hãy cho phép popup cho trang này, hoặc mở tay: ${msg.url}`, 'error');
          }
          else if (msg.type === 'upload') toast(`📥 Nhận file: ${msg.file?.name ?? ''} từ ${msg.from ?? 'iPhone'}`, 'ok');
          else if (msg.type === 'camera') toast(`📸 Ảnh chụp mới: ${msg.file?.name ?? ''} từ ${msg.from ?? 'iPhone'}`, 'ok');
          else if (msg.type === 'pairing') { toast(`📱 Đã ghép đôi: ${msg.device?.name ?? 'thiết bị mới'}`, 'ok'); void loadDevices(); }
          else if (msg.type === 'clipboard') { toast('📋 Có văn bản mới từ iPhone (đã ghi vào clipboard PC)', 'ok'); void loadClip(); }
        } catch { /* bỏ qua */ }
      };
      ws.onclose = (e) => {
        // 4401: trang không phải localhost nên không có quyền desktop; đừng nối lại vô hạn.
        if (e.code === 4401) {
          toast('Trang desktop chỉ hoạt động trên chính máy tính chạy AirBridge (localhost)', 'error');
          return;
        }
        if (!closed) retry = setTimeout(connect, 3000);
      };
    };
    connect();
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { closed = true; clearInterval(poll); clearInterval(tick); clearTimeout(retry); ws?.close(); };
  }, [loadDevices, loadClip, loadSettings]);

  async function createPin() {
    setCreating(true);
    try {
      const data = await api.createPairing();
      setPairing(data);
      setQr(await QRCode.toDataURL(pairUrl(data), {
        width: 560, margin: 2, color: { dark: '#0b1020', light: '#ffffff' },
      }));
      toast('Đã tạo mã PIN ghép đôi', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Không tạo được PIN (trang này chỉ dùng trên chính máy tính)', 'error');
    } finally { setCreating(false); }
  }

  async function revoke(device: Device) {
    const id = device.id ?? device.deviceId;
    const name = device.deviceName ?? device.name ?? 'thiết bị này';
    if (!id) return;
    if (!window.confirm(`Thu hồi ghép đôi của ${name}? Thiết bị sẽ bị đăng xuất ngay.`)) return;
    try {
      await api.revokeDevice(id);
      toast(`Đã thu hồi ${name}`, 'ok');
      void loadDevices();
    } catch (e) { toast(e instanceof Error ? e.message : 'Thu hồi thất bại', 'error'); }
  }

  const expiresIn = pairing?.expiresAt
    ? Math.max(0, Math.round((new Date(pairing.expiresAt).getTime() - now) / 1000))
    : null;
  const qrIsLocalhost = pairing && !pairing.pairUrl && !pairing.url && !pairing.lanUrl
    && ['localhost', '127.0.0.1'].includes(location.hostname);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-12 pt-8">
      <header className="glass flex flex-wrap items-center justify-between gap-3 rounded-3xl px-5 py-4">
        <div className="flex items-center gap-3">
          <img src="/icons/icon.svg" alt="" className="h-12 w-12 rounded-2xl" />
          <div>
            <h1 className="text-xl font-bold leading-tight">AirBridge <span className="text-slate-400">· Máy tính</span></h1>
            <p className="text-sm text-slate-400">{serverName ? `Máy chủ: ${serverName}` : 'Kết nối iPhone qua mạng LAN'}</p>
          </div>
        </div>
        <a href="/" className="btn-soft text-sm">Mở giao diện điện thoại →</a>
      </header>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <section className="glass rounded-[2rem] p-6">
          <h2 className="text-xl font-bold">Ghép đôi iPhone</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            Tạo mã PIN, rồi trên iPhone quét mã QR (cùng mạng Wi-Fi) hoặc mở địa chỉ AirBridge và nhập PIN.
          </p>

          {!pairing ? (
            <button className="btn-primary mt-6 w-full py-4 text-base" disabled={creating} onClick={() => void createPin()}>
              {creating ? 'Đang tạo…' : '🔗 Tạo mã PIN ghép đôi'}
            </button>
          ) : (
            <div className="mt-6 flex flex-col items-center text-center">
              {qr && <img src={qr} alt={`Mã QR ghép đôi, PIN ${pairing.pin}`}
                className="w-56 max-w-full rounded-3xl bg-white p-2 shadow-2xl" />}
              <p className="mt-5 text-sm text-slate-400">Mã PIN</p>
              <p className="text-5xl font-extrabold tracking-[.3em]">{pairing.pin}</p>
              {expiresIn !== null && (
                <p className={`mt-2 text-sm ${expiresIn === 0 ? 'text-red-300' : 'text-slate-400'}`}>
                  {expiresIn === 0 ? 'Mã đã hết hạn — tạo mã mới nhé' : `Hết hạn sau ${expiresIn} giây`}
                </p>
              )}
              <p className="mt-3 max-w-full break-all text-xs text-slate-500">{pairUrl(pairing)}</p>
              {qrIsLocalhost && (
                <p className="mt-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-xs leading-relaxed text-amber-100">
                  ⚠️ QR đang trỏ tới localhost vì máy chủ chưa trả địa chỉ LAN — điện thoại sẽ không mở được.
                  Hãy nhập PIN tay trên iPhone, hoặc mở trang này bằng địa chỉ IP LAN của máy tính.
                </p>
              )}
              <button className="btn-soft mt-5" disabled={creating} onClick={() => void createPin()}>
                {creating ? 'Đang tạo…' : '↻ Tạo mã mới'}
              </button>
            </div>
          )}
        </section>

        <section className="glass rounded-[2rem] p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold">Thiết bị đã ghép đôi</h2>
            <button className="btn-soft !px-3 !py-1.5 text-sm" onClick={() => void loadDevices()}>↻ Làm mới</button>
          </div>
          {devicesError && (
            <p className="mt-4 rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-100">{devicesError}</p>
          )}
          {devices === null && !devicesError && <p className="mt-4 text-sm text-slate-400">Đang tải…</p>}
          {devices?.length === 0 && (
            <p className="mt-4 text-sm leading-relaxed text-slate-400">
              Chưa có thiết bị nào. Tạo mã PIN ở khung bên cạnh rồi quét QR bằng iPhone.
            </p>
          )}
          <ul className="mt-4 space-y-3">
            {devices?.map((d, i) => {
              const id = d.id ?? d.deviceId ?? String(i);
              return (
                <li key={id} className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                  <span className="text-2xl">📱</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-medium">
                      <span className="truncate">{d.deviceName ?? d.name ?? 'Thiết bị'}</span>
                      {d.online !== undefined && (
                        <span className={`h-2 w-2 shrink-0 rounded-full ${d.online ? 'dot-live bg-emerald-400' : 'bg-slate-500'}`} />
                      )}
                    </span>
                    <span className="block text-xs text-slate-400">
                      {d.createdAt ? `Ghép đôi ${formatTime(d.createdAt)}` : ''}
                      {d.lastSeenAt ? ` · Hoạt động ${formatTime(d.lastSeenAt)}` : ''}
                    </span>
                  </span>
                  <button className="btn-ghost shrink-0 !text-red-300 hover:!bg-red-500/15" onClick={() => void revoke(d)}>
                    Thu hồi
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-5 text-xs leading-relaxed text-slate-500">
            Thu hồi sẽ ngắt kết nối của thiết bị ngay lập tức. Trang máy tính này chỉ nên mở trên chính máy Windows chạy AirBridge.
          </p>
        </section>
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <section className="glass rounded-[2rem] p-6">
          <h2 className="text-xl font-bold">Clipboard hai chiều</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            Văn bản iPhone gửi lên được ghi thẳng vào clipboard Windows. Gửi ngược lại: dán vào ô dưới,
            hoặc copy trên PC rồi bấm “Kéo clipboard PC vào lịch sử”.
          </p>
          <textarea className="field mt-4 resize-y" rows={3} placeholder="Nội dung gửi sang iPhone…"
            value={clipText} onChange={(e) => setClipText(e.target.value)} />
          <div className="mt-3 flex flex-wrap gap-2.5">
            <button className="btn-primary flex-1" disabled={!clipText.trim()} onClick={() => void (async () => {
              try { await api.sendClipboard(clipText); setClipText(''); toast('Đã gửi sang iPhone', 'ok'); void loadClip(); }
              catch (e) { toast(e instanceof Error ? e.message : 'Gửi thất bại', 'error'); }
            })()}>Gửi sang iPhone</button>
            <button className="btn-soft" onClick={() => void (async () => {
              try { const r = await api.pullClipboard(); toast(r.changed ? 'Đã kéo clipboard PC vào lịch sử' : 'Clipboard PC chưa có gì mới', 'ok'); void loadClip(); }
              catch (e) { toast(e instanceof Error ? e.message : 'Không đọc được clipboard PC', 'error'); }
            })()}>Kéo clipboard PC</button>
          </div>
          <ul className="mt-4 space-y-2.5">
            {clipItems.slice(0, 10).map((item, i) => (
              <li key={`${String(item.at)}-${i}`} className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                <span className="block whitespace-pre-wrap break-words text-sm">{item.text}</span>
                <span className="mt-1 block text-xs text-slate-400">{item.from ? `${item.from} · ` : ''}{formatTime(item.at)}</span>
              </li>
            ))}
          </ul>
          {clipItems.length === 0 && <p className="mt-3 text-sm text-slate-400">Chưa có nội dung clipboard nào.</p>}
        </section>

        <section className="glass rounded-[2rem] p-6">
          <h2 className="text-xl font-bold">📱 iOS Shortcuts Setup</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-300">
            <li>Ghép đôi iPhone bằng QR/PIN ở khung trên, rồi trong PWA tab Clipboard bấm “Copy Device Token”.</li>
            <li>Mở app <strong>Phím tắt</strong> trên iPhone, tạo phím tắt theo hướng dẫn từng bước trong <strong>shortcuts/README.md</strong> (Share Sheet gửi ảnh, Back Tap clipboard 2 chiều).</li>
            <li>Điền địa chỉ server{settingsInfo?.lanUrl ? <> là <strong className="break-all">{settingsInfo.lanUrl}</strong></> : ' là IP LAN của máy này, cổng 8765'}, kèm header Authorization: Bearer + token.</li>
          </ol>
          <p className="mt-3 text-xs leading-relaxed text-slate-500">
            Shortcuts gọi API gọn: POST /api/shortcuts/upload, GET/POST /api/shortcuts/clipboard,
            POST /api/shortcuts/open-url, POST /api/shortcuts/camera. Chưa đo trên iPhone thật.
          </p>
        </section>
      </div>

      <section className="glass mt-5 rounded-[2rem] p-6">
        <h2 className="text-xl font-bold">⚙️ Cài đặt</h2>
        {!settingsInfo ? (
          <p className="mt-3 text-sm text-slate-400">Đang tải cài đặt… (trang Cài đặt chỉ dùng trên chính máy tính)</p>
        ) : (
          <div className="mt-4 space-y-5">
            <label className="flex items-start justify-between gap-4">
              <span>
                <span className="block font-medium">Tự chuyển HEIC → JPG khi nhận ảnh</span>
                <span className="block text-sm text-slate-400">Giữ cả file gốc; chuyển lỗi thì chỉ giữ gốc, không mất file.</span>
              </span>
              <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-sky-500"
                checked={settingsInfo.settings.heicConvert}
                onChange={(e) => void patchSettings({ heicConvert: e.target.checked }, e.target.checked ? 'Đã bật chuyển HEIC → JPG' : 'Đã tắt chuyển HEIC → JPG')} />
            </label>
            <label className="flex items-start justify-between gap-4">
              <span>
                <span className="block font-medium">Cho phép điều khiển từ xa (âm lượng / media / khóa máy)</span>
                <span className="block text-sm text-slate-400">Mặc định TẮT. Chỉ bật khi bạn tin các thiết bị đã ghép đôi.</span>
              </span>
              <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-sky-500"
                checked={settingsInfo.settings.remoteEnabled}
                onChange={(e) => void patchSettings({ remoteEnabled: e.target.checked }, e.target.checked ? 'Đã bật điều khiển từ xa' : 'Đã tắt điều khiển từ xa')} />
            </label>
            <div>
              <label htmlFor="download-dir" className="mb-1.5 block font-medium">Thư mục nhận file</label>
              <p className="mb-2 text-sm text-slate-400">
                Đang nhận tại: <span className="break-all text-slate-200">{settingsInfo.effectiveDownloadDir}</span>
                {' '}(để trống = mặc định Downloads/AirBridge)
              </p>
              <div className="flex flex-wrap gap-2.5">
                <input id="download-dir" className="field min-w-0 flex-1" placeholder="Ví dụ: D:\AirBridge"
                  value={downloadDirInput} onChange={(e) => setDownloadDirInput(e.target.value)} />
                <button className="btn-primary" onClick={() => void patchSettings({ downloadDir: downloadDirInput.trim() }, 'Đã đổi thư mục nhận file')}>
                  Lưu thư mục
                </button>
                <button className="btn-soft" onClick={() => void (async () => {
                  try { await api.openFolder(); }
                  catch (e) { toast(e instanceof Error ? e.message : 'Không mở được thư mục', 'error'); }
                })()}>Mở thư mục nhận</button>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-slate-500">
              Trạng thái: AirBridge {settingsInfo.version ? `v${settingsInfo.version}` : ''} ·
              nền tảng {settingsInfo.platform ?? '—'} · máy {settingsInfo.serverName ?? '—'} ·
              {' '}{settingsInfo.devices ?? 0} thiết bị đã ghép đôi.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

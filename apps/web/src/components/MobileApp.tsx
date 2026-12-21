import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  api, auth, downloadUrl, formatBytes, formatTime, uploadCamera, uploadFile, wsUrl,
  type ClipItem, type FileItem, type RemoteAction, type Status, type WsEvent,
} from '../api';
import { useToast } from './Toasts';

type Tab = 'send' | 'files' | 'clip' | 'link' | 'remote';
interface UploadJob { id: number; name: string; size: number; pct: number; state: 'wait' | 'up' | 'done' | 'error'; error?: string }

const TABS: { id: Tab; icon: string; label: string }[] = [
  { id: 'send', icon: '📤', label: 'Gửi file' },
  { id: 'files', icon: '🗂️', label: 'File trên PC' },
  { id: 'clip', icon: '📋', label: 'Clipboard' },
  { id: 'link', icon: '🌐', label: 'Mở link' },
  { id: 'remote', icon: '🎛️', label: 'Điều khiển' },
];

export default function MobileApp() {
  const toast = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [paired, setPaired] = useState<boolean | null>(null); // null = đang kiểm tra
  const [wsLive, setWsLive] = useState(false);
  const [tab, setTab] = useState<Tab>('send');

  const [pin, setPin] = useState(() => new URLSearchParams(location.search).get('pair')?.replace(/\D/g, '').slice(0, 6) ?? '');
  const [deviceName, setDeviceName] = useState(auth.deviceName ?? 'iPhone');
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState('');

  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [files, setFiles] = useState<FileItem[] | null>(null);
  const [filesError, setFilesError] = useState('');
  const [clipText, setClipText] = useState('');
  const [clipItems, setClipItems] = useState<ClipItem[]>([]);
  const [linkUrl, setLinkUrl] = useState('');
  const jobSeq = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [remoteError, setRemoteError] = useState('');

  const loadFiles = useCallback(async () => {
    try { setFiles(await api.files()); setFilesError(''); }
    catch (e) { setFilesError(e instanceof Error ? e.message : 'Không tải được danh sách file'); }
  }, []);

  const loadClip = useCallback(async () => {
    try { setClipItems((await api.clipboard()).items ?? []); }
    catch { /* giữ lịch sử cũ, toast ở thao tác gửi */ }
  }, []);

  // Kiểm tra phiên ghép đôi khi mở app.
  useEffect(() => {
    if (!auth.token) { setPaired(false); return; }
    api.status()
      .then((s) => { setStatus(s); setPaired(Boolean(s.paired)); if (!s.paired) auth.clear(); })
      .catch(() => setPaired(false));
  }, []);

  // WebSocket: toast sự kiện, revoke -> về màn ghép đôi. Tự nối lại khi rớt.
  useEffect(() => {
    if (!paired) return;
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout>;
    let closed = false;
    const connect = () => {
      ws = new WebSocket(wsUrl());
      ws.onopen = () => setWsLive(true);
      ws.onclose = (e) => { setWsLive(false); if (e.code === 4401) { auth.clear(); setPaired(false); setStatus(null); return; } if (!closed) retry = setTimeout(connect, 3000); };
      ws.onerror = () => ws?.close();
      ws.onmessage = (ev) => {
        let msg: WsEvent;
        try { msg = JSON.parse(String(ev.data)) as WsEvent; } catch { return; }
        if (msg.type === 'revoke') {
          auth.clear(); setPaired(false); setStatus(null);
          toast('Thiết bị đã bị thu hồi ghép đôi trên PC', 'error');
        } else if (msg.type === 'clipboard') {
          toast(`📋 Clipboard mới${msg.item?.from ? ` từ ${String(msg.item.from)}` : ''}: ${String(msg.item?.text ?? '').slice(0, 80)}`);
          void loadClip();
        } else if (msg.type === 'upload') {
          toast(`📥 PC vừa nhận file: ${String(msg.file?.name ?? '')}`, 'ok');
          void loadFiles();
        } else if (msg.type === 'pairing') {
          toast('🔗 Có thiết bị vừa ghép đôi', 'ok');
        }
      };
    };
    connect();
    return () => { closed = true; clearTimeout(retry); ws?.close(); };
  }, [paired, loadClip, loadFiles, toast]);

  useEffect(() => {
    if (!paired) return;
    if (tab === 'files') void loadFiles();
    if (tab === 'clip') void loadClip();
  }, [paired, tab, loadFiles, loadClip]);

  async function onPair(e: FormEvent) {
    e.preventDefault();
    setPairError(''); setPairing(true);
    try {
      const { token, deviceId } = await api.pair(pin, deviceName.trim());
      auth.save(token, deviceId, deviceName.trim());
      history.replaceState(null, '', location.pathname); // xoá ?pair= khỏi thanh địa chỉ
      setStatus(await api.status().catch(() => ({ paired: true, deviceName: deviceName.trim() })));
      setPaired(true);
      toast('Ghép đôi thành công 🎉', 'ok');
    } catch (err) {
      setPairError(err instanceof Error ? err.message : 'Ghép đôi thất bại, kiểm tra lại PIN');
    } finally { setPairing(false); }
  }

  async function sendFiles(list: FileList | File[]) {
    const chosen = [...list];
    if (!chosen.length) return;
    const newJobs: UploadJob[] = chosen.map((f) => ({
      id: ++jobSeq.current, name: f.name, size: f.size, pct: 0, state: 'wait',
    }));
    setJobs((j) => [...newJobs, ...j]);
    for (let i = 0; i < chosen.length; i++) {
      const job = newJobs[i];
      setJobs((j) => j.map((x) => (x.id === job.id ? { ...x, state: 'up' } : x)));
      try {
        await uploadFile(chosen[i], (pct) =>
          setJobs((j) => j.map((x) => (x.id === job.id ? { ...x, pct } : x))));
        setJobs((j) => j.map((x) => (x.id === job.id ? { ...x, pct: 100, state: 'done' } : x)));
        toast(`Đã gửi ${job.name} lên PC`, 'ok');
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Tải lên thất bại';
        setJobs((j) => j.map((x) => (x.id === job.id ? { ...x, state: 'error', error: message } : x)));
        toast(`Gửi ${job.name} thất bại: ${message}`, 'error');
      }
    }
    void loadFiles();
  }

  function onDrop(e: DragEvent) {
    e.preventDefault(); setDragOver(false);
    void sendFiles(e.dataTransfer.files);
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Đã copy vào clipboard', 'ok');
    } catch {
      // Safari iOS trên HTTP LAN khoá Clipboard API: dùng cách cũ, vẫn không được thì báo rõ.
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      toast(ok ? 'Đã copy vào clipboard' : 'Safari chặn copy tự động — nhấn giữ đoạn chữ để copy tay', ok ? 'ok' : 'error');
    }
  }

  async function pasteFromDevice() {
    try {
      setClipText(await navigator.clipboard.readText());
    } catch {
      toast('Safari iOS khoá đọc clipboard trên HTTP LAN — hãy nhấn giữ ô nhập rồi chọn Dán', 'error');
    }
  }

  async function onSendClip() {
    if (!clipText.trim()) return;
    try {
      await api.sendClipboard(clipText);
      setClipText(''); toast('Đã gửi văn bản sang PC', 'ok'); void loadClip();
    } catch (e) { toast(e instanceof Error ? e.message : 'Gửi thất bại', 'error'); }
  }

  async function onOpenLink(e: FormEvent) {
    e.preventDefault();
    const url = /^https?:\/\//i.test(linkUrl.trim()) ? linkUrl.trim() : `https://${linkUrl.trim()}`;
    try {
      await api.openLink(url);
      toast('Đã mở link trên PC 🌐', 'ok'); setLinkUrl('');
    } catch (err) { toast(err instanceof Error ? err.message : 'Không mở được link', 'error'); }
  }

  return (
    <div className="mx-auto w-full max-w-xl px-4 pb-10 pt-[max(1rem,env(safe-area-inset-top))] sm:max-w-2xl">
      <header className="glass flex items-center justify-between gap-3 rounded-3xl px-4 py-3">
        <div className="flex items-center gap-3">
          <img src="/icons/icon.svg" alt="" className="h-11 w-11 rounded-2xl" />
          <div>
            <h1 className="text-lg font-bold leading-tight">AirBridge</h1>
            <p className="text-xs text-slate-400">{status?.serverName ? `Máy tính: ${status.serverName}` : 'iPhone ↔ Windows qua LAN'}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <span className={`h-2.5 w-2.5 rounded-full ${paired && wsLive ? 'dot-live bg-emerald-400' : paired ? 'bg-amber-400' : 'bg-slate-500'}`} />
          {paired === null ? 'Đang kiểm tra…' : !paired ? 'Chưa ghép đôi' : wsLive ? 'Đã kết nối' : 'Đang nối lại…'}
        </div>
      </header>

      {paired === null && <p className="mt-10 text-center text-slate-400">Đang kiểm tra kết nối…</p>}

      {paired === false && (
        <section className="glass mt-5 rounded-[2rem] p-6">
          <div className="text-4xl">🔗</div>
          <h2 className="mt-3 text-2xl font-bold">Ghép đôi với máy tính</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-300">
            {pin
              ? 'Mã PIN đã được điền sẵn từ mã QR. Kiểm tra tên thiết bị rồi bấm Ghép đôi.'
              : 'Mở AirBridge trên Windows (trang /desktop), bấm tạo PIN rồi nhập mã 6 số vào đây — hoặc quét QR trên màn hình PC. Hai thiết bị phải cùng mạng Wi-Fi.'}
          </p>
          <form onSubmit={onPair} className="mt-5 space-y-4">
            <div>
              <label htmlFor="pin" className="mb-1.5 block text-sm font-medium text-slate-300">Mã PIN</label>
              <input id="pin" className="field text-center text-3xl font-bold tracking-[.45em]"
                inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
                placeholder="••••••" value={pin} required
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} />
            </div>
            <div>
              <label htmlFor="device-name" className="mb-1.5 block text-sm font-medium text-slate-300">Tên thiết bị này</label>
              <input id="device-name" className="field" maxLength={40} required
                value={deviceName} onChange={(e) => setDeviceName(e.target.value)} />
            </div>
            {pairError && <p role="alert" className="rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-100">{pairError}</p>}
            <button className="btn-primary w-full py-3.5 text-base" disabled={pairing || pin.length !== 6}>
              {pairing ? 'Đang ghép đôi…' : 'Ghép đôi'}
            </button>
          </form>
          <p className="mt-4 text-center text-xs text-slate-500">Sau khi ghép đôi: Chia sẻ → “Thêm vào MH chính” để dùng như app.</p>
        </section>
      )}

      {paired && (
        <>
          <div className="glass mt-4 flex items-center justify-between gap-3 rounded-3xl px-4 py-3">
            <p className="min-w-0 text-sm">
              <strong className="block truncate">{status?.deviceName || auth.deviceName || 'Thiết bị này'}</strong>
              <span className="text-xs text-slate-400">đã ghép đôi{status?.serverName ? ` với ${status.serverName}` : ''}</span>
            </p>
            <button className="btn-ghost shrink-0" onClick={() => void (async () => {
              if (!window.confirm('Huỷ ghép đôi thiết bị này? Token sẽ mất hiệu lực ngay, muốn dùng lại phải ghép đôi bằng PIN mới.')) return;
              try {
                await api.unpair();
                toast('Đã huỷ ghép đôi', 'ok');
              } catch {
                toast('Không báo được cho PC — đã xoá token trên máy này; hãy thu hồi thiết bị trên trang desktop của PC', 'error');
              }
              auth.clear(); setPaired(false); setStatus(null);
            })()}>
              Huỷ ghép đôi
            </button>
          </div>

          <nav className="glass mt-4 grid grid-cols-5 gap-1 rounded-3xl p-1.5" role="tablist" aria-label="Tính năng">
            {TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                className={`flex flex-col items-center gap-0.5 rounded-2xl px-1 py-2.5 text-[11px] font-medium transition sm:text-xs ${
                  tab === t.id ? 'bg-gradient-to-r from-sky-500/80 to-fuchsia-500/80 text-white shadow-lg' : 'text-slate-300 hover:bg-white/10'}`}>
                <span className="text-lg leading-none">{t.icon}</span>{t.label}
              </button>
            ))}
          </nav>

          {tab === 'send' && (
            <section className="glass mt-4 rounded-[2rem] p-5">
              <h2 className="text-xl font-bold">Gửi file lên PC</h2>
              <div role="button" tabIndex={0} aria-label="Kéo thả file hoặc bấm để chọn"
                onClick={() => fileInput.current?.click()}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileInput.current?.click(); }}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)} onDrop={onDrop}
                className={`mt-4 cursor-pointer rounded-3xl border-2 border-dashed px-4 py-10 text-center transition ${
                  dragOver ? 'border-sky-400 bg-sky-400/15 scale-[1.01]' : 'border-white/20 bg-white/5 hover:bg-white/10'}`}>
                <div className="text-5xl">☁️</div>
                <p className="mt-3 font-semibold">Kéo &amp; thả file vào đây</p>
                <p className="mt-1 text-sm text-slate-400">hoặc bấm để chọn ảnh / file từ iPhone</p>
              </div>
              <input ref={fileInput} type="file" multiple hidden
                onChange={(e) => { if (e.target.files) void sendFiles(e.target.files); e.target.value = ''; }} />
              <input ref={photoInput} type="file" accept="image/*" multiple hidden
                onChange={(e) => { if (e.target.files) void sendFiles(e.target.files); e.target.value = ''; }} />
              <div className="mt-4 flex gap-3">
                <button className="btn-primary flex-1" onClick={() => fileInput.current?.click()}>Chọn file</button>
                <button className="btn-soft flex-1" onClick={() => photoInput.current?.click()}>Chọn ảnh</button>
              </div>
              <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  void uploadCamera(file)
                    .then((savedFiles) => {
                      const convError = savedFiles.find((f) => f.conversionError);
                      toast(convError ? `📸 Đã gửi ảnh gốc, chuyển JPG lỗi: ${convError.conversionError}` : '📸 Đã chụp gửi lên PC', convError ? 'error' : 'ok');
                      void loadFiles();
                    })
                    .catch((err) => toast(err instanceof Error ? err.message : 'Gửi ảnh thất bại', 'error'));
                }} />
              <button className="btn-soft mt-3 w-full" onClick={() => cameraInput.current?.click()}>
                📸 Chụp gửi thẳng lên PC (Instant Camera)
              </button>
              <p className="mt-3 text-xs text-slate-500">
                Ảnh HEIC được tự chuyển thêm bản JPG trên PC (tắt/bật trong Cài đặt trên PC), file gốc vẫn giữ.
              </p>
              {jobs.length > 0 && (
                <ul className="mt-5 space-y-3">
                  {jobs.map((j) => (
                    <li key={j.id} className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate font-medium">{j.name}</span>
                        <span className="shrink-0 text-xs text-slate-400">
                          {j.state === 'done' ? '✅ Xong' : j.state === 'error' ? '❌ Lỗi' : j.state === 'wait' ? 'Đang chờ' : `${j.pct}%`}
                          {' · '}{formatBytes(j.size)}
                        </span>
                      </div>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
                        <div className={`h-full rounded-full transition-all duration-200 ${
                          j.state === 'error' ? 'bg-red-400' : 'bg-gradient-to-r from-sky-400 to-fuchsia-400'}`}
                          style={{ width: `${j.state === 'error' ? 100 : j.pct}%` }} />
                      </div>
                      {j.error && <p className="mt-1.5 text-xs text-red-200">{j.error}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {tab === 'files' && (
            <section className="glass mt-4 rounded-[2rem] p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-bold">File trên PC</h2>
                <button className="btn-soft !px-3 !py-1.5 text-sm" onClick={() => void loadFiles()}>↻ Làm mới</button>
              </div>
              {filesError && <p className="mt-3 rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-100">{filesError}</p>}
              {files === null && !filesError && <p className="mt-4 text-sm text-slate-400">Đang tải danh sách…</p>}
              {files?.length === 0 && <p className="mt-4 text-sm text-slate-400">Chưa có file nào trên PC. Gửi file ở tab đầu tiên nhé.</p>}
              <ul className="mt-4 space-y-2.5">
                {files?.map((f) => (
                  <li key={f.name}>
                    <a href={downloadUrl(f.name)} download={f.name}
                      className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 transition hover:bg-white/10 active:scale-[.99]">
                      <span className="text-2xl">📄</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{f.name}</span>
                        <span className="block text-xs text-slate-400">{formatBytes(f.size)} · {formatTime(f.mtime)}</span>
                      </span>
                      <span className="text-sm font-semibold text-sky-300">Tải ↓</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {tab === 'clip' && (
            <section className="glass mt-4 rounded-[2rem] p-5">
              <h2 className="text-xl font-bold">Clipboard</h2>
              <label htmlFor="clip-text" className="mb-1.5 mt-4 block text-sm font-medium text-slate-300">Gửi văn bản sang PC</label>
              <textarea id="clip-text" className="field resize-y" rows={4}
                placeholder="Dán hoặc nhập nội dung cần gửi…" value={clipText}
                onChange={(e) => setClipText(e.target.value)} />
              <div className="mt-3 flex flex-wrap gap-2.5">
                <button className="btn-primary flex-1" disabled={!clipText.trim()} onClick={() => void onSendClip()}>Gửi sang PC</button>
                <button className="btn-soft" onClick={() => void pasteFromDevice()}>Dán từ máy này</button>
                <button className="btn-ghost" onClick={() => void loadClip()}>↻ Làm mới</button>
                <button className="btn-ghost" onClick={() => void (async () => {
                  try { const r = await api.pullClipboard(); toast(r.changed ? 'Đã kéo clipboard từ PC' : 'Clipboard PC chưa có gì mới', 'ok'); void loadClip(); }
                  catch (e) { toast(e instanceof Error ? e.message : 'Không kéo được clipboard PC', 'error'); }
                })()}>⬇ Kéo từ PC</button>
              </div>
              <p className="mt-4 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-xs leading-relaxed text-amber-100">
                ℹ️ Safari iOS khoá clipboard hệ thống trên HTTP trong mạng LAN. Văn bản gửi từ đây được ghi
                thẳng vào clipboard của PC. Muốn gửi/nhận clipboard hệ thống của iPhone tự động, hãy tạo
                phím tắt theo mục “iOS Shortcuts Setup” bên dưới.
              </p>
              <h3 className="mt-5 font-semibold">Lịch sử</h3>
              <p className="text-xs text-slate-400">Bấm vào một mục để copy.</p>
              {clipItems.length === 0 && <p className="mt-3 text-sm text-slate-400">Chưa có nội dung nào.</p>}
              <ul className="mt-3 space-y-2.5">
                {clipItems.map((item, i) => (
                  <li key={`${String(item.at)}-${i}`}>
                    <button onClick={() => void copyText(item.text)}
                      className="w-full rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-left transition hover:bg-white/10 active:scale-[.99]">
                      <span className="block whitespace-pre-wrap break-words text-sm">{item.text}</span>
                      <span className="mt-1 block text-xs text-slate-400">
                        {item.from ? `${item.from} · ` : ''}{formatTime(item.at)} · bấm để copy
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="mt-6 rounded-2xl border border-sky-400/30 bg-sky-400/10 px-4 py-4 text-sm leading-relaxed text-sky-50">
                <h3 className="font-semibold">📱 iOS Shortcuts Setup (Phím tắt)</h3>
                <p className="mt-1.5 text-sky-100/90">
                  Tạo 5 phím tắt trong app Phím tắt: gửi ảnh/file từ Share Sheet, chạm mặt lưng (Back Tap)
                  gửi clipboard lên PC, lấy clipboard PC về iPhone, mở link trên PC và chụp gửi thẳng lên PC.
                  Hướng dẫn từng bước: thư mục
                  <strong> shortcuts/README.md</strong> trong repo AirBridge.
                </p>
                <p className="mt-2 break-all text-xs text-sky-100/80">Địa chỉ server: {location.origin}</p>
                <button className="btn-soft mt-3" onClick={() => void copyText(auth.token ?? '')}>
                  Copy Device Token cho Shortcuts
                </button>
                <p className="mt-2 text-xs text-sky-100/70">Token chỉ của thiết bị này — đừng chia sẻ cho ai.</p>
              </div>
            </section>
          )}

          {tab === 'link' && (
            <section className="glass mt-4 rounded-[2rem] p-5">
              <h2 className="text-xl font-bold">Mở link trên PC</h2>
              <p className="mt-1.5 text-sm text-slate-400">Link sẽ mở trong trình duyệt mặc định trên Windows.</p>
              <form onSubmit={onOpenLink} className="mt-4 space-y-4">
                <div>
                  <label htmlFor="link-url" className="mb-1.5 block text-sm font-medium text-slate-300">Địa chỉ web</label>
                  <input id="link-url" className="field" type="text" inputMode="url" required
                    placeholder="https://example.com" value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)} />
                </div>
                <button className="btn-primary w-full py-3.5">Mở trên PC 🌐</button>
              </form>
            </section>
          )}

          {tab === 'remote' && (
            <section className="glass mt-4 rounded-[2rem] p-5">
              <h2 className="text-xl font-bold">Điều khiển PC từ xa</h2>
              <p className="mt-1.5 text-sm text-slate-400">
                Âm lượng, media và khóa máy. Tính năng mặc định TẮT — chủ máy bật trong
                Cài đặt trên trang desktop của PC.
              </p>
              {remoteError && (
                <p role="alert" className="mt-3 rounded-2xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">{remoteError}</p>
              )}
              <div className="mt-4 grid grid-cols-3 gap-2.5">
                {([
                  ['volume-down', '🔉', 'Giảm âm'],
                  ['mute', '🔇', 'Tắt tiếng'],
                  ['volume-up', '🔊', 'Tăng âm'],
                  ['media-prev', '⏮️', 'Bài trước'],
                  ['media-play-pause', '⏯️', 'Phát/Dừng'],
                  ['media-next', '⏭️', 'Bài sau'],
                ] as [RemoteAction, string, string][]).map(([action, icon, label]) => (
                  <button key={action} className="btn-soft flex flex-col items-center gap-1 py-3.5"
                    onClick={() => void (async () => {
                      try { await api.remote(action); setRemoteError(''); }
                      catch (e) { setRemoteError(e instanceof Error ? e.message : 'Điều khiển thất bại'); }
                    })()}>
                    <span className="text-xl">{icon}</span><span className="text-xs">{label}</span>
                  </button>
                ))}
              </div>
              <button className="btn-ghost mt-3 w-full !text-red-300 hover:!bg-red-500/15"
                onClick={() => {
                  if (!window.confirm('Khóa máy tính ngay?')) return;
                  void (async () => {
                    try { await api.remote('lock'); setRemoteError(''); toast('🔒 Đã khóa máy tính', 'ok'); }
                    catch (e) { setRemoteError(e instanceof Error ? e.message : 'Khóa máy thất bại'); }
                  })();
                }}>
                🔒 Khóa máy tính
              </button>
            </section>
          )}
        </>
      )}

      <footer className="mt-6 text-center text-xs text-slate-500">AirBridge · Chỉ hoạt động trong mạng LAN của bạn</footer>
    </div>
  );
}

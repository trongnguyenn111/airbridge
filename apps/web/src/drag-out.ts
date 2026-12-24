// Kéo thả file từ Hộp thư ra app Windows khác (đột phá v1.4.0).
// Web (Chrome/Edge): DownloadURL "mime:name:absoluteUrl" — Explorer/app nhận file khi thả.
// Electron: preload expose startDrag(path) native. File nguy hiểm/cách ly/sai checksum: cấm kéo.
export interface DragOutItemFlags {
  kind: string;
  dangerous?: boolean;
  quarantined?: boolean;
  checksumStatus?: string;
}
export function canDragOut(item: DragOutItemFlags): boolean {
  return (
    item.kind === 'file' &&
    !item.dangerous &&
    !item.quarantined &&
    item.checksumStatus !== 'mismatch'
  );
}
export function buildDownloadUrlDragData(mime: string, name: string, absoluteUrl: string): string {
  const safeMime = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(mime)
    ? mime
    : 'application/octet-stream';
  const safeName = name.replace(/[:\r\n]/g, '_') || 'file';
  return `${safeMime}:${safeName}:${absoluteUrl}`;
}
export interface ElectronDragBridge {
  startDrag: (filePath: string) => void;
}
export function getElectronDragBridge(): ElectronDragBridge | null {
  const w = globalThis as { airbridgeDesktop?: Partial<ElectronDragBridge> };
  return typeof w.airbridgeDesktop?.startDrag === 'function'
    ? (w.airbridgeDesktop as ElectronDragBridge)
    : null;
}

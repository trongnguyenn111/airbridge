// Icon SVG inline dùng chung (vòng giao diện 1.4.0): thay emoji làm icon
// chính bằng nét vẽ nhất quán 24px, stroke 1.8, màu theo currentColor.
// Mọi icon đều trang trí cạnh chữ visible nên aria-hidden + focusable=false;
// nút chứa icon phải có chữ hoặc aria-label riêng.
import type { ReactNode } from 'react';

function Svg({ children, className = 'h-6 w-6' }: { children: ReactNode; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function WifiIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M2.5 9a15 15 0 0 1 19 0" />
      <path d="M5.5 12.5a10.5 10.5 0 0 1 13 0" />
      <path d="M8.6 16a6 6 0 0 1 6.8 0" />
      <circle cx="12" cy="19.4" r="1.15" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function GlobeIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a13.5 13.5 0 0 1 0 18" />
      <path d="M12 3a13.5 13.5 0 0 0 0 18" />
    </Svg>
  );
}

export function SendIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M21 3 10.5 13.5" />
      <path d="M21 3 14 21l-3.5-7.5L3 10Z" />
    </Svg>
  );
}

export function InboxIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M3 13.5 5.6 5h12.8L21 13.5V19a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19Z" />
      <path d="M3 13.5h5l1.2 2h5.6l1.2-2h5" />
    </Svg>
  );
}

export function ClipboardIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <rect x="6" y="4.5" width="12" height="16.5" rx="2" />
      <path d="M9.5 4.5V3h5v1.5" />
      <path d="M9.5 11h5M9.5 15h5" />
    </Svg>
  );
}

export function LinkIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 1 0-6.4-6.4l-1.5 1.5" />
      <path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 1 0 6.4 6.4l1.5-1.5" />
    </Svg>
  );
}

export function RemoteIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <rect x="3" y="4.5" width="18" height="12" rx="2" />
      <path d="M9 20.5h6M12 16.5v4" />
      <path d="m10 8 5 2.5-5 2.5Z" />
    </Svg>
  );
}

export function FileIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M6 3h8l4 4v13a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 20V4.5A1.5 1.5 0 0 1 6 3Z" />
      <path d="M14 3v4h4" />
    </Svg>
  );
}

export function ImageIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m4.5 17.5 4.5-4 3.5 3 3-2.5 4 3.5" />
    </Svg>
  );
}

export function VideoIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <rect x="3" y="6" width="13" height="12" rx="2" />
      <path d="m16 10.5 5-3v9l-5-3" />
    </Svg>
  );
}

export function AudioIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M9 18V6l10-2v11" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="15" r="2.5" />
    </Svg>
  );
}

export function ArchiveIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <rect x="3.5" y="4" width="17" height="5" rx="1.5" />
      <path d="M5.5 9v10a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5V9" />
      <path d="M10 13h4" />
    </Svg>
  );
}

export function TextIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M5 6h14M5 11h14M5 16h8" />
    </Svg>
  );
}

export function WarningIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M12 4 2.8 20h18.4Z" />
      <path d="M12 10v4.5" />
      <circle cx="12" cy="17.2" r="0.6" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function CheckIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="m4.5 12.5 5 5 10-11" />
    </Svg>
  );
}

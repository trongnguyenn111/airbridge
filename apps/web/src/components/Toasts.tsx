import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export type ToastFn = (
  message: string,
  kind?: 'info' | 'ok' | 'error',
  action?: ToastAction,
) => void;

const ToastContext = createContext<ToastFn>(() => {});
export const useToast = () => useContext(ToastContext);

interface Toast {
  id: number;
  message: string;
  kind: 'info' | 'ok' | 'error';
  action?: ToastAction;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const toast = useCallback<ToastFn>((message, kind = 'info', action) => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-3), { id, message, kind, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 6500 : 4200);
  }, []);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 sm:bottom-4 pb-[env(safe-area-inset-bottom)]">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`keep-dark toast-in pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl border bg-zinc-950/95 px-4 py-3 text-sm shadow-2xl backdrop-blur-xl ${
              t.kind === 'error'
                ? 'border-rose-400/50 text-rose-100'
                : t.kind === 'ok'
                  ? 'border-emerald-400/50 text-emerald-50'
                  : 'border-white/20 text-slate-100'
            }`}
          >
            <span className="min-w-0 flex-1 break-words leading-snug">{t.message}</span>
            {t.action && (
              <button
                type="button"
                className="min-h-[44px] shrink-0 rounded-xl border border-white/25 bg-white/15 px-3.5 py-1.5 text-sm font-semibold text-white transition hover:bg-white/25 active:scale-95"
                onClick={() => {
                  t.action?.onClick();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

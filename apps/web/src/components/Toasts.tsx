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
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`glass toast-in pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl px-4 py-3 text-sm shadow-2xl ${
              t.kind === 'error'
                ? 'border-red-400/40 text-red-100'
                : t.kind === 'ok'
                  ? 'border-emerald-400/40 text-emerald-50'
                  : 'text-slate-100'
            }`}
          >
            <span className="min-w-0 flex-1 break-words">{t.message}</span>
            {t.action && (
              <button
                type="button"
                className="shrink-0 rounded-xl border border-white/20 bg-white/15 px-3 py-1 text-xs font-semibold text-white transition hover:bg-white/25 active:scale-95"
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

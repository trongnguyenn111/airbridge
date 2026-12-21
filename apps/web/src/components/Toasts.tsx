import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';

type ToastFn = (message: string, kind?: 'info' | 'ok' | 'error') => void;
const ToastContext = createContext<ToastFn>(() => {});
export const useToast = () => useContext(ToastContext);

interface Toast { id: number; message: string; kind: 'info' | 'ok' | 'error' }

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  const toast = useCallback<ToastFn>((message, kind = 'info') => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-3), { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {toasts.map((t) => (
          <div key={t.id} role="status"
            className={`glass toast-in max-w-md rounded-2xl px-4 py-3 text-sm shadow-2xl ${
              t.kind === 'error' ? 'border-red-400/40 text-red-100'
              : t.kind === 'ok' ? 'border-emerald-400/40 text-emerald-50' : 'text-slate-100'}`}>
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ToastProvider } from './components/Toasts';
import { applyTheme, loadThemePreference } from './theme';
import './index.css';

// Áp giao diện sáng/tối ngay (index.html đã đặt trước khi vẽ; đây là lớp dự phòng).
applyTheme(loadThemePreference());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
);

// Service worker chỉ ở bản build (dev để tránh cache cũ khi sửa code).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* PWA vẫn dùng được không cần SW */ });
  });
}

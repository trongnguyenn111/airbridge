import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { I18nProvider } from './components/I18nProvider';
import { ToastProvider } from './components/Toasts';
import { applyLanguage, loadLanguagePreference } from './i18n';
import { applyTheme, loadThemePreference } from './theme';
import './index.css';

// Áp giao diện sáng/tối ngay (index.html đã đặt trước khi vẽ; đây là lớp dự phòng).
applyTheme(loadThemePreference());
applyLanguage(loadLanguagePreference());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </I18nProvider>
  </StrictMode>,
);

// Service worker chỉ ở bản build (dev để tránh cache cũ khi sửa code).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* PWA vẫn dùng được không cần SW */ });
  });
}

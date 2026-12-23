import { Suspense, lazy } from 'react';
import { useI18n } from './components/I18nProvider';

// Route theo pathname, không cần react-router:
//   /         -> giao diện điện thoại đã ghép đôi (PWA)
//   /desktop  -> giao diện máy tính (tạo PIN/QR, khách QR, Hộp thư, Cài đặt)
//   /guest    -> trang khách tối giản nền đen (CHỈ gửi file/chữ vào Hộp thư PC)
// Mỗi giao diện là một chunk riêng (React.lazy): điện thoại không phải tải
// code desktop (kèm thư viện QR) và ngược lại; khách QR chỉ tải phần tối giản.
const DesktopApp = lazy(() => import('./components/DesktopApp'));
const GuestApp = lazy(() => import('./components/GuestApp'));
const MobileApp = lazy(() => import('./components/MobileApp'));

export default function App() {
  const { t } = useI18n();
  const path = location.pathname;
  const isDesktop = path === '/desktop' || path.startsWith('/desktop/');
  const isGuest = path === '/guest' || path.startsWith('/guest/');
  return (
    <>
      <div className="aurora" aria-hidden="true" />
      <Suspense
        fallback={
          <p role="status" className="p-6 text-sm text-slate-300">
            {t('common.loading')}
          </p>
        }
      >
        {isGuest ? <GuestApp /> : isDesktop ? <DesktopApp /> : <MobileApp />}
      </Suspense>
    </>
  );
}

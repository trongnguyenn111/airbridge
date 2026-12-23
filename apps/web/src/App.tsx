import DesktopApp from './components/DesktopApp';
import GuestApp from './components/GuestApp';
import MobileApp from './components/MobileApp';

// Route theo pathname, không cần react-router:
//   /         -> giao diện điện thoại đã ghép đôi (PWA)
//   /desktop  -> giao diện máy tính (tạo PIN/QR, khách QR, Hộp thư, Cài đặt)
//   /guest    -> trang khách tối giản nền đen (CHỈ gửi file/chữ vào Hộp thư PC)
export default function App() {
  const path = location.pathname;
  const isDesktop = path === '/desktop' || path.startsWith('/desktop/');
  const isGuest = path === '/guest' || path.startsWith('/guest/');
  return (
    <>
      <div className="aurora" aria-hidden="true" />
      {isGuest ? <GuestApp /> : isDesktop ? <DesktopApp /> : <MobileApp />}
    </>
  );
}

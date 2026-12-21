import DesktopApp from './components/DesktopApp';
import MobileApp from './components/MobileApp';

// Route theo pathname, không cần react-router:
//   /         -> giao diện điện thoại (PWA)
//   /desktop  -> giao diện máy tính (tạo PIN/QR, quản lý thiết bị)
export default function App() {
  const isDesktop = location.pathname === '/desktop' || location.pathname.startsWith('/desktop/');
  return (
    <>
      <div className="aurora" aria-hidden="true" />
      {isDesktop ? <DesktopApp /> : <MobileApp />}
    </>
  );
}

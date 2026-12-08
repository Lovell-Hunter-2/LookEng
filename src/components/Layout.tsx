import React from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  BookA,
  BookMarked,
  BookOpen,
  BookText,
  Headphones,
  History,
  Info,
  Languages,
  Layers,
  MessageSquareHeart,
  MoreHorizontal,
  Quote,
  Search,
  Settings,
  Sparkles,
  Star,
  WifiOff,
  ScrollText,
  UserCircle2,
} from 'lucide-react';
import { useApp } from '../store/useApp';
import { useAuth } from '../store/useAuth';
import { useSync } from '../store/useSync';
import { BrandLogo } from './BrandLogo';
import { LookupModal } from './LookupModal';
import { PWAInstallButton } from './PWAInstallButton';
import { ToastContainer } from './ToastContainer';

const PRIMARY_NAV = [
  { to: '/', label: 'Tra từ', icon: Search },
  { to: '/vocab', label: 'Từ vựng', icon: BookA },
  { to: '/grammar', label: 'Ngữ pháp', icon: BookOpen },
  { to: '/review', label: 'Ôn tập', icon: Layers },
];

const SECONDARY_NAV = [
  { to: '/phrases', label: 'Phrases & Collocations', icon: BookMarked },
  { to: '/stories', label: 'Truyện song ngữ', icon: BookText },
  { to: '/quotes', label: 'Danh ngôn', icon: Quote },
  { to: '/idioms', label: 'Thành ngữ & Tục ngữ', icon: ScrollText },
  { to: '/shadowing', label: 'Shadowing', icon: Headphones },
  { to: '/translate', label: 'Dịch văn bản', icon: Languages },
  { to: '/ai', label: 'Hỏi AI', icon: Sparkles },
  { to: '/favorites', label: 'Yêu thích', icon: Star },
  { to: '/history', label: 'Lịch sử', icon: History },
  { to: '/feedback', label: 'Góp ý', icon: MessageSquareHeart },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const isOnline = useApp((s) => s.isOnline);
  const healthOk = useApp((s) => s.healthOk);
  const authUser = useAuth((s) => s.user);
  const isAdmin = useAuth((s) => s.isAdmin);
  const syncStatus = useSync((s) => s.status);
  const location = useLocation();
  const navigate = useNavigate();
  const isOfflineMode = !isOnline || !healthOk;

  const isSecondaryRoute =
    SECONDARY_NAV.some((item) => location.pathname.startsWith(item.to)) ||
    location.pathname.startsWith('/settings') ||
    location.pathname.startsWith('/privacy') ||
    location.pathname.startsWith('/terms') ||
    location.pathname.startsWith('/about');

  const isMoreActive = location.pathname === '/more' || isSecondaryRoute;

  const showBackButton =
    location.pathname !== '/' || Boolean(location.search);

  const handleBack = () => {
    const hasHistory =
      typeof window !== 'undefined' &&
      typeof window.history.state?.idx === 'number' &&
      window.history.state.idx > 0;

    if (hasHistory) {
      navigate(-1);
      return;
    }

    if (isSecondaryRoute) {
      navigate('/more');
      return;
    }

    navigate('/');
  };

  React.useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [location.pathname]);

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[var(--bg)] text-[var(--text)]">
      {/* Desktop Sidebar (272px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[272px] lg:fixed lg:inset-y-0 lg:left-0 bg-[var(--sidebar-bg)] border-r border-[var(--border)] z-30">
        <div className="px-2.5 py-3 flex items-center justify-between gap-1 border-b border-[var(--border)]">
          <NavLink
            to="/"
            aria-label="LookEng Up - Trang chủ"
            className="inline-flex items-center gap-1 min-w-0 shrink-0"
          >
            <img
              src="/icons/LookEng-192x192.png"
              alt=""
              className="w-[42px] h-[42px] rounded-xl object-contain shrink-0 scale-[1.08]"
            />
            <BrandLogo className="h-[24px] w-auto shrink-0" />
          </NavLink>
          <div className="flex items-center gap-1 shrink-0">
            <PWAInstallButton compact />
            <span
              title={isOfflineMode ? 'Chế độ offline' : 'Đang trực tuyến'}
              aria-label={isOfflineMode ? 'Offline' : 'Online'}
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                isOfflineMode ? 'bg-[var(--secondary)]' : 'bg-[var(--primary)]'
              }`}
            />
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Điều hướng chính">
          <div className="space-y-1">
            {PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3.5 py-2.5 rounded-full text-sm transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[var(--primary)] text-[var(--primary-text)] font-bold'
                        : 'font-medium text-[var(--text-muted)] hover:bg-[var(--surface)]/80 hover:text-[var(--text)]'
                    }`
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </div>

          <div>
            <p className="px-3.5 mb-2 text-xs font-semibold text-[var(--text-muted)]">Khác</p>
            <div className="space-y-1">
              {SECONDARY_NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3.5 py-2 rounded-full text-sm transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-[var(--primary)] text-[var(--primary-text)] font-bold'
                          : 'font-medium text-[var(--text-muted)] hover:bg-[var(--surface)]/80 hover:text-[var(--text)]'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </div>
        </nav>

        <div className="p-3 border-t border-[var(--border)] space-y-1">
          <NavLink
            to="/settings"
            className="flex items-center gap-2.5 px-3 py-2 mb-1 rounded-[16px] app-surface-2 hover:bg-[var(--matcha)]/40 transition-colors"
          >
            {authUser?.photoURL ? (
              <img
                src={authUser.photoURL}
                alt={authUser.displayName}
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-full object-cover shrink-0"
              />
            ) : (
              <UserCircle2 className="w-7 h-7 text-[var(--text-muted)] shrink-0" strokeWidth={1.75} />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold truncate">
                {authUser ? authUser.displayName : 'Chế độ Khách'}
              </p>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                {authUser
                  ? isAdmin
                    ? 'Admin • Đã đăng nhập'
                    : authUser.isAnonymous
                      ? syncStatus === 'synced'
                        ? 'Ẩn danh • Đã đồng bộ'
                        : 'Phiên ẩn danh'
                      : syncStatus === 'synced'
                        ? 'Đã đồng bộ'
                        : syncStatus === 'syncing'
                          ? 'Đang đồng bộ...'
                          : authUser.provider === 'password'
                            ? 'Tài khoản Email'
                            : 'Tài khoản Google'
                  : 'Đăng nhập để đồng bộ'}
              </p>
            </div>
          </NavLink>
          <NavLink
            to="/settings"
            className={({ isActive }) =>
              `flex items-center gap-3 px-3.5 py-2 rounded-full text-sm transition-colors ${
                isActive
                  ? 'bg-[var(--primary)] text-[var(--primary-text)] font-bold'
                  : 'font-medium text-[var(--text-muted)] hover:bg-[var(--surface)]/80 hover:text-[var(--text)]'
              }`
            }
          >
            <Settings className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <span>Cài đặt</span>
          </NavLink>
          <NavLink
            to="/about"
            className={({ isActive }) =>
              `flex items-center gap-3 px-3.5 py-2 rounded-full text-sm transition-colors ${
                isActive
                  ? 'bg-[var(--primary)] text-[var(--primary-text)] font-bold'
                  : 'font-medium text-[var(--text-muted)] hover:bg-[var(--surface)]/80 hover:text-[var(--text)]'
              }`
            }
          >
            <Info className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <span>Giới thiệu &amp; nguồn</span>
          </NavLink>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header
        data-testid="mobile-top-header"
        className="lg:hidden sticky top-0 z-30 h-[60px] px-2.5 min-[380px]:px-3 sm:px-4 flex items-center justify-between gap-1.5 bg-[var(--sidebar-bg)]/95 backdrop-blur-md border-b border-[var(--border)]"
      >
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          {showBackButton && (
            <button
              type="button"
              onClick={handleBack}
              aria-label="Quay lại chức năng trước"
              title="Quay lại"
              className="w-8 h-8 min-[380px]:w-9 min-[380px]:h-9 -ml-0.5 flex items-center justify-center rounded-full hover:bg-[var(--sidebar-active)]/60 active:bg-[var(--sidebar-active)] text-[var(--text)] shrink-0 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" strokeWidth={2} />
            </button>
          )}
          <NavLink
            to="/"
            aria-label="LookEng Up - Trang chủ"
            className="inline-flex items-center gap-1.5 min-w-0 shrink-0"
          >
            <img
              src="/icons/LookEng-192x192.png"
              alt=""
              className="w-9 h-9 min-[380px]:w-[42px] min-[380px]:h-[42px] rounded-xl object-contain shrink-0 scale-[1.08]"
            />
            <BrandLogo className="h-[25px] min-[380px]:h-[29px] w-auto shrink-0" />
          </NavLink>
          <PWAInstallButton compact />
        </div>
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <span
            title={isOfflineMode ? 'Đang offline' : 'Đang trực tuyến'}
            aria-label={isOfflineMode ? 'Offline' : 'Online'}
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              isOfflineMode ? 'bg-[var(--secondary)]' : 'bg-[var(--primary)]'
            }`}
          />
          <button
            type="button"
            onClick={() => navigate('/settings')}
            aria-label="Cài đặt"
            className="min-w-[36px] min-h-[36px] sm:min-w-[40px] sm:min-h-[40px] flex items-center justify-center rounded-full hover:bg-[var(--sidebar-active)] shrink-0"
          >
            <Settings className="w-5 h-5" strokeWidth={1.75} />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-[272px] flex flex-col min-h-screen">
        {isOfflineMode && (
          <div
            role="status"
            className="bg-[var(--butter)] text-[var(--text)] border-b border-[var(--border)] px-4 py-2 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2"
          >
            <WifiOff className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <span>
              Đang hoạt động ngoại tuyến (offline) với nội dung và từ vựng đã lưu trên máy.
            </span>
          </div>
        )}

        <main className="flex-1 px-4 py-4 sm:px-6 lg:px-8 lg:py-6 pb-24 lg:pb-10">
          {showBackButton && (
            <div className="hidden lg:flex items-center mb-4">
              <button
                type="button"
                onClick={handleBack}
                aria-label="Quay lại chức năng trước"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full app-surface-2 hover:bg-[var(--matcha)]/60 text-xs font-bold text-[var(--text)] transition-colors"
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={2} />
                <span>Quay lại</span>
              </button>
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Thanh điều hướng dưới"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-[var(--surface)]/95 backdrop-blur-md border-t border-[var(--border)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-16">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                    isActive
                      ? 'text-[var(--text)] font-bold'
                      : 'text-[var(--text-muted)]'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      className={`px-3 py-1 rounded-full transition-colors ${
                        isActive ? 'bg-[var(--primary)] text-[var(--primary-text)]' : ''
                      }`}
                    >
                      <Icon className="w-4 h-4" strokeWidth={1.75} />
                    </span>
                    <span className="truncate max-w-full px-1">{item.label}</span>
                  </>
                )}
              </NavLink>
            );
          })}
          <NavLink
            to="/more"
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
              isMoreActive ? 'text-[var(--text)] font-bold' : 'text-[var(--text-muted)]'
            }`}
          >
            <span
              className={`px-3 py-1 rounded-full transition-colors ${
                isMoreActive ? 'bg-[var(--primary)] text-[var(--primary-text)]' : ''
              }`}
            >
              <MoreHorizontal className="w-4 h-4" strokeWidth={1.75} />
            </span>
            <span>Khác</span>
          </NavLink>
        </div>
      </nav>

      <LookupModal />
      <ToastContainer />
    </div>
  );
}

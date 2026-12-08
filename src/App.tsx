import { useEffect } from 'react';
import { HashRouter, Route, Routes } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { AboutPage } from './pages/AboutPage';
import { AiChatPage } from './pages/AiChatPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { FeedbackPage } from './pages/FeedbackPage';
import { GrammarPage } from './pages/GrammarPage';
import { HistoryPage } from './pages/HistoryPage';
import { HomePage } from './pages/HomePage';
import { IdiomsPage } from './pages/IdiomsPage';
import { MorePage } from './pages/MorePage';
import { PhrasesPage } from './pages/PhrasesPage';
import { PrivacyPolicyPage } from './pages/PrivacyPolicyPage';
import { QuotesPage } from './pages/QuotesPage';
import { ReviewPage } from './pages/ReviewPage';
import { SettingsPage } from './pages/SettingsPage';
import { ShadowingPage } from './pages/ShadowingPage';
import { StoriesPage } from './pages/StoriesPage';
import { TermsOfServicePage } from './pages/TermsOfServicePage';
import { TranslatePage } from './pages/TranslatePage';
import { VocabPage } from './pages/VocabPage';
import {
  startPrivacySafeSessionTracking,
  stopPrivacySafeSessionTracking,
} from './services/analytics/activityTracker';
import { markSyncStatusOffline } from './services/cloudSync/syncManager';
import { useApp } from './store/useApp';
import { useAuth } from './store/useAuth';
import { useSync } from './store/useSync';

export default function App() {
  const init = useApp((s) => s.init);
  const setOnline = useApp((s) => s.setOnline);

  const initAuth = useAuth((s) => s.initAuth);
  const authReady = useAuth((s) => s.authReady);
  const userUid = useAuth((s) => s.user?.uid ?? null);
  const sessionReadyUid = useAuth((s) => s.sessionReadyUid);
  const isLocked = useAuth((s) => s.isLocked);

  const initSync = useSync((s) => s.initSync);
  const onSignedIn = useSync((s) => s.onSignedIn);
  const onSignedOut = useSync((s) => s.onSignedOut);
  const syncNow = useSync((s) => s.syncNow);

  useEffect(() => {
    void init();
    const unsubSync = initSync();
    const unsubAuth = initAuth();

    const handleOnline = () => {
      setOnline(true);
      void syncNow();
    };
    const handleOffline = () => {
      setOnline(false);
      markSyncStatusOffline();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    try {
      registerSW({
        immediate: true,
        onOfflineReady() {
          // Offline precache ready silently
        },
      });
    } catch {
      // Ignore SW registration failure in unsupported environments
    }

    return () => {
      unsubSync();
      unsubAuth();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [init, initAuth, initSync, setOnline, syncNow]);

  useEffect(() => {
    if (!authReady) return;
    if (userUid) {
      if (sessionReadyUid !== userUid) return;
      void onSignedIn(userUid, isLocked);
      if (!isLocked) {
        void startPrivacySafeSessionTracking(userUid);
      }
    } else {
      void stopPrivacySafeSessionTracking();
      void onSignedOut();
    }
  }, [authReady, userUid, sessionReadyUid, isLocked, onSignedIn, onSignedOut]);

  return (
    <ErrorBoundary>
      <HashRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/vocab" element={<VocabPage />} />
            <Route path="/grammar" element={<GrammarPage />} />
            <Route path="/review" element={<ReviewPage />} />
            <Route path="/more" element={<MorePage />} />
            <Route path="/phrases" element={<PhrasesPage />} />
            <Route path="/stories" element={<StoriesPage />} />
            <Route path="/quotes" element={<QuotesPage />} />
            <Route path="/idioms" element={<IdiomsPage />} />
            <Route path="/shadowing" element={<ShadowingPage />} />
            <Route path="/translate" element={<TranslatePage />} />
            <Route path="/ai" element={<AiChatPage />} />
            <Route path="/favorites" element={<FavoritesPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/feedback" element={<FeedbackPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/privacy" element={<PrivacyPolicyPage />} />
            <Route path="/terms" element={<TermsOfServicePage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="*" element={<HomePage />} />
          </Routes>
        </Layout>
      </HashRouter>
    </ErrorBoundary>
  );
}

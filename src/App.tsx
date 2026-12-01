import { useEffect } from 'react';
import { HashRouter, Route, Routes } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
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
import { QuotesPage } from './pages/QuotesPage';
import { ReviewPage } from './pages/ReviewPage';
import { SettingsPage } from './pages/SettingsPage';
import { ShadowingPage } from './pages/ShadowingPage';
import { StoriesPage } from './pages/StoriesPage';
import { TranslatePage } from './pages/TranslatePage';
import { VocabPage } from './pages/VocabPage';
import { useApp } from './store/useApp';

export default function App() {
  const init = useApp((s) => s.init);
  const setOnline = useApp((s) => s.setOnline);

  useEffect(() => {
    void init();

    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);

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
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [init, setOnline]);

  return (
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
          <Route path="/about" element={<AboutPage />} />
          <Route path="*" element={<HomePage />} />
        </Routes>
      </Layout>
    </HashRouter>
  );
}

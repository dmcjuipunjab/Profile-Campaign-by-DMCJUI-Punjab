import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { BackgroundSlideshow } from './components/BackgroundSlideshow';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { ProfileStudio } from './components/ProfileStudio';
import {
  fetchCampaignConfig,
  fetchSupporterCount,
  incrementSupporterCount,
  readCachedConfig,
  readCachedStats,
  subscribeCrossTabSync,
  subscribeVisibilityStatsPolling,
} from './lib/campaignService';
import { DEFAULT_CAMPAIGN_CONFIG, type CampaignConfig } from './types/campaign';

const AdminConsole = lazy(() => import('./components/AdminConsole'));

function isAdminHash(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hash === '#admin';
}

export default function App() {
  const [view, setView] = useState<'studio' | 'admin'>(() =>
    isAdminHash() ? 'admin' : 'studio'
  );
  const [config, setConfig] = useState<CampaignConfig>(
    () => readCachedConfig()?.config ?? DEFAULT_CAMPAIGN_CONFIG
  );
  const [supportersCount, setSupportersCount] = useState<number>(
    () => readCachedStats()?.count ?? 0
  );

  // Sync view with #admin hash navigation
  useEffect(() => {
    const onHashChange = () => {
      setView(isAdminHash() ? 'admin' : 'studio');
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Load cached/remote campaign config & supporter stats with zero onSnapshot listeners
  useEffect(() => {
    let active = true;
    void fetchCampaignConfig().then((nextConfig) => {
      if (active) setConfig(nextConfig);
    });
    void fetchSupporterCount().then((nextCount) => {
      if (active) setSupportersCount(nextCount);
    });

    const unsubSync = subscribeCrossTabSync({
      onConfig: (nextConfig) => setConfig(nextConfig),
      onStats: (nextCount) => setSupportersCount(nextCount),
    });

    const unsubPolling = subscribeVisibilityStatsPolling((nextCount) => {
      setSupportersCount(nextCount);
    });

    return () => {
      active = false;
      unsubSync();
      unsubPolling();
    };
  }, []);

  const navigateToStudio = useCallback(() => {
    if (window.location.hash === '#admin') {
      window.history.pushState(null, '', window.location.pathname + window.location.search);
    }
    setView('studio');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const navigateToAdmin = useCallback(() => {
    if (window.location.hash !== '#admin') {
      window.location.hash = '#admin';
    }
    setView('admin');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleDownloadComplete = useCallback(() => {
    void incrementSupporterCount().then((updatedCount) => {
      setSupportersCount(updatedCount);
    });
  }, []);

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-[#FAF9F6] text-[#141D18] relative">
        <BackgroundSlideshow slideUrls={config.slideUrls} />

        <Header
          supportersCount={supportersCount}
          currentView={view}
          onNavigateStudio={navigateToStudio}
        />

        <main className="flex-1 relative z-10">
          {view === 'admin' ? (
            <Suspense
              fallback={
                <div className="max-w-4xl mx-auto px-4 py-16 text-center text-sm text-[#141D18]/70">
                  Loading Admin Console...
                </div>
              }
            >
              <AdminConsole
                config={config}
                supportersCount={supportersCount}
                onConfigSaved={setConfig}
                onSupportersChanged={setSupportersCount}
                onBackToStudio={navigateToStudio}
              />
            </Suspense>
          ) : (
            <ProfileStudio
              config={config}
              onDownloadComplete={handleDownloadComplete}
            />
          )}
        </main>

        <Footer onNavigateAdmin={navigateToAdmin} />
      </div>
    </ErrorBoundary>
  );
}

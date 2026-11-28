import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { BackgroundSlideshow } from './components/BackgroundSlideshow';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { ProfileStudio } from './components/ProfileStudio';
import {
  fetchCampaignConfig,
  incrementSupporterCount,
  readCachedConfig,
  subscribeCrossTabConfigSync,
  subscribeSupporterCount,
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
  const [supportersCount, setSupportersCount] = useState<number>(0);

  // Sync view with #admin hash navigation
  useEffect(() => {
    const onHashChange = () => {
      setView(isAdminHash() ? 'admin' : 'studio');
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Load campaign config & subscribe to global Firestore onSnapshot counter
  useEffect(() => {
    let active = true;
    void fetchCampaignConfig().then((nextConfig) => {
      if (active) setConfig(nextConfig);
    });

    const unsubConfigSync = subscribeCrossTabConfigSync((nextConfig) => {
      setConfig(nextConfig);
    });

    const unsubSupporters = subscribeSupporterCount((liveCount) => {
      setSupportersCount(liveCount);
    });

    return () => {
      active = false;
      unsubConfigSync();
      unsubSupporters();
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
      if (typeof updatedCount === 'number') {
        setSupportersCount(updatedCount);
      }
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

import { useCallback, useEffect, useState } from 'react';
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

export default function App() {
  const [config, setConfig] = useState<CampaignConfig>(
    () => readCachedConfig()?.config ?? DEFAULT_CAMPAIGN_CONFIG
  );
  const [supportersCount, setSupportersCount] = useState<number>(0);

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

  const scrollToStudio = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleDownloadComplete = useCallback(async (): Promise<void> => {
    const updatedCount = await incrementSupporterCount();
    if (typeof updatedCount === 'number') {
      setSupportersCount(updatedCount);
    }
  }, []);

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-[#FAF9F6] text-[#141D18] relative">
        <BackgroundSlideshow slideUrls={config.slideUrls} />

        <Header
          supportersCount={supportersCount}
          onNavigateStudio={scrollToStudio}
        />

        <main className="flex-1 relative z-10">
          <ProfileStudio
            config={config}
            onDownloadComplete={handleDownloadComplete}
          />
        </main>

        <Footer />
      </div>
    </ErrorBoundary>
  );
}

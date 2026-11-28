import { useCallback, useEffect, useState } from 'react';
import { BackgroundSlideshow } from './components/BackgroundSlideshow';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { ProfileStudio } from './components/ProfileStudio';
import {
  incrementSupporterCount,
  readCachedSupporterCount,
  subscribeSupporterCount,
} from './lib/supporterCounter';
import { DEFAULT_CAMPAIGN_CONFIG } from './types/campaign';

export default function App() {
  const config = DEFAULT_CAMPAIGN_CONFIG;
  const [supporterCount, setSupporterCount] = useState<number>(() =>
    readCachedSupporterCount()
  );

  useEffect(() => {
    return subscribeSupporterCount(setSupporterCount);
  }, []);

  const scrollToStudio = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleDownloadComplete = useCallback(async () => {
    const updatedCount = await incrementSupporterCount();
    setSupporterCount(updatedCount);
  }, []);

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-[#FAF9F6] text-[#141D18] relative">
        <BackgroundSlideshow slideUrls={config.slideUrls} />

        <Header supporterCount={supporterCount} onNavigateStudio={scrollToStudio} />

        <main className="flex-1 relative z-10">
          <ProfileStudio config={config} onDownloadComplete={handleDownloadComplete} />
        </main>

        <Footer />
      </div>
    </ErrorBoundary>
  );
}

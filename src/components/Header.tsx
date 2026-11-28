interface HeaderProps {
  supportersCount: number;
  currentView: 'studio' | 'admin';
  onNavigateStudio: () => void;
}

export function Header({
  supportersCount,
  currentView,
  onNavigateStudio,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 h-16 bg-[#FAF9F6]/92 backdrop-blur-md border-b border-[#E4E7E2]">
      <div className="max-w-6xl mx-auto h-full px-3 sm:px-6 flex items-center justify-between gap-3 sm:gap-8">
        <a
          href="#studio"
          onClick={(e) => {
            e.preventDefault();
            onNavigateStudio();
          }}
          className="font-display font-bold text-sm sm:text-lg tracking-tight text-[#141D18] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#064E3B] rounded-md px-1"
        >
          DMC JUI Punjab
        </a>

        <nav aria-label="Primary Navigation" className="flex items-center justify-center shrink-0">
          <a
            href="#studio"
            onClick={(e) => {
              e.preventDefault();
              onNavigateStudio();
            }}
            className={`text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors px-1.5 py-1 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#064E3B] ${
              currentView === 'studio'
                ? 'text-[#064E3B] underline underline-offset-8 decoration-2 decoration-[#064E3B]'
                : 'text-[#141D18]/75 hover:text-[#141D18]'
            }`}
          >
            Profile Studio
          </a>
        </nav>

        <div
          aria-label="Live supporters count"
          className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 rounded-lg bg-white border border-[#E4E7E2] shrink-0 whitespace-nowrap"
        >
          <span className="text-[10px] sm:text-[11px] font-semibold tracking-wider text-[#B08D57] whitespace-nowrap">
            SUPPORTERS
          </span>
          <span className="font-mono tabular-nums text-xs sm:text-sm font-bold text-[#064E3B]">
            {supportersCount.toLocaleString()}
          </span>
        </div>
      </div>
    </header>
  );
}

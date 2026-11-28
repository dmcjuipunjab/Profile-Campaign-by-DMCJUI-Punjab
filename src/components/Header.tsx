interface HeaderProps {
  onNavigateStudio: () => void;
}

export function Header({ onNavigateStudio }: HeaderProps) {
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
            className="text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors px-1.5 py-1 rounded-md text-[#064E3B] underline underline-offset-8 decoration-2 decoration-[#064E3B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#064E3B]"
          >
            Profile Studio
          </a>
        </nav>
      </div>
    </header>
  );
}

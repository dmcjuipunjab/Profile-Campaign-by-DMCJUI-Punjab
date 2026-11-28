interface FooterProps {
  onNavigateAdmin: () => void;
}

export function Footer({ onNavigateAdmin }: FooterProps) {
  return (
    <footer className="relative z-10 border-t border-[#E4E7E2] bg-[#FAF9F6]/90 py-6 px-4">
      <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-xs sm:text-sm text-[#141D18]/75">
        <span>Designed BY: Muhammad Sufiyan Malik</span>
        <span aria-hidden="true" className="text-[#141D18]/30">
          ·
        </span>
        <a
          href="#admin"
          onClick={(e) => {
            e.preventDefault();
            onNavigateAdmin();
          }}
          className="text-[#064E3B]/80 hover:text-[#064E3B] underline underline-offset-4 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#064E3B] rounded"
        >
          Admin Console
        </a>
      </div>
    </footer>
  );
}

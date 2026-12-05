interface BrandProps {
  size?: 'sm' | 'md' | 'lg';
  showTagline?: boolean;
}

export function Brand({ size = 'md', showTagline = false }: BrandProps) {
  const sizeMap = {
    sm: { box: 'w-7 h-7', text: 'text-sm', tag: 'text-[10px]' },
    md: { box: 'w-8 h-8', text: 'text-base', tag: 'text-[11px]' },
    lg: { box: 'w-10 h-10', text: 'text-lg', tag: 'text-xs' },
  };

  const current = sizeMap[size];

  return (
    <div className="flex items-center gap-3 select-none">
      <div
        className={`${current.box} rounded-xl bg-gradient-to-br from-indigo-600 via-indigo-500 to-violet-600 flex items-center justify-center shadow-md shadow-indigo-500/20 shrink-0 relative overflow-hidden`}
      >
        {/* Subtle internal glow/wave */}
        <div className="absolute inset-0 bg-white/15 mix-blend-overlay" />
        <svg
          className="w-1/2 h-1/2 text-white relative z-10"
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Play triangle + spark */}
          <path
            d="M5 4.5V19.5C5 20.3284 5.92288 20.8229 6.61218 20.3586L18.1122 12.6086C18.7291 12.1974 18.7291 11.3026 18.1122 10.8914L6.61218 3.14141C5.92288 2.67713 5 3.17157 5 4.5Z"
            fill="currentColor"
          />
          <path
            d="M17 14L20 17M20 14L17 17"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="flex flex-col min-w-0">
        <div className={`font-bold tracking-tight text-slate-900 dark:text-white ${current.text} flex items-center gap-0.5 truncate`}>
          <span className="font-normal text-slate-900 dark:text-white">Faceless</span>
          <span className="bg-gradient-to-r from-indigo-600 to-violet-600 bg-clip-text text-transparent font-semibold">
            AI
          </span>
        </div>
        {showTagline && (
          <span className={`text-slate-500 dark:text-slate-400 font-medium tracking-wide ${current.tag}`}>
            Videos on autopilot
          </span>
        )}
      </div>
    </div>
  );
}

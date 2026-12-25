import { Clapperboard, FolderHeart, Home, PlaySquare, Plus } from 'lucide-react';

export type BottomNavRoute = 'home' | 'reels' | 'library' | 'player' | 'watch';

interface BottomTaskBarProps {
  activeRoute: BottomNavRoute;
  savedCount: number;
  onNavigate: (route: Exclude<BottomNavRoute, 'watch'>) => void;
  onOpenUpload: () => void;
}

export function BottomTaskBar({
  activeRoute,
  savedCount,
  onNavigate,
  onOpenUpload,
}: BottomTaskBarProps) {
  return (
    <nav
      aria-label="Bottom task bar"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-white/15 bg-black/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
    >
      <div className="mx-auto flex h-16 max-w-[680px] items-center justify-around px-2 sm:px-6">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          aria-current={activeRoute === 'home' ? 'page' : undefined}
          className={`flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium transition-colors ${
            activeRoute === 'home' ? 'text-white' : 'text-white/55 hover:text-white'
          }`}
        >
          <Home className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>Home</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('reels')}
          aria-current={activeRoute === 'reels' ? 'page' : undefined}
          className={`flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium transition-colors ${
            activeRoute === 'reels' ? 'text-white' : 'text-white/55 hover:text-white'
          }`}
        >
          <Clapperboard className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>Reels</span>
        </button>

        <button
          type="button"
          onClick={onOpenUpload}
          aria-label="Upload video"
          className="mx-2 flex h-11 w-14 shrink-0 items-center justify-center rounded-2xl bg-white text-black shadow-lg transition-transform hover:bg-white/90 active:scale-95"
        >
          <Plus className="h-6 w-6 stroke-[2.5]" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('library')}
          aria-current={activeRoute === 'library' ? 'page' : undefined}
          className={`relative flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium transition-colors ${
            activeRoute === 'library' ? 'text-white' : 'text-white/55 hover:text-white'
          }`}
        >
          <span className="relative">
            <FolderHeart className="h-5 w-5 shrink-0" aria-hidden="true" />
            {savedCount > 0 && (
              <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white px-1 font-mono text-[10px] font-bold text-black tabular-nums">
                {savedCount > 99 ? '99+' : savedCount}
              </span>
            )}
          </span>
          <span>Library</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('player')}
          aria-current={activeRoute === 'player' ? 'page' : undefined}
          className={`flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium transition-colors ${
            activeRoute === 'player' ? 'text-white' : 'text-white/55 hover:text-white'
          }`}
        >
          <PlaySquare className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>Player</span>
        </button>
      </div>
    </nav>
  );
}

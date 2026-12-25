import { Play, Smartphone, Bookmark, BookmarkCheck, Plus, HardDrive } from 'lucide-react';
import type { CatalogItem } from '../utils/catalogData';
import type { SavedVideoRecord } from '../services/firebaseService';
import type { ServerVideoRecord } from '../utils/libraryFormat';
import { formatBytes, formatShortDuration } from '../utils/libraryFormat';

export interface UnifiedVideoCard {
  id: string;
  title: string;
  synopsis: string;
  category: 'movie' | 'kdrama' | 'short' | 'upload';
  metaLine: string;
  sourceLanguage: string;
  posterUrl: string;
  aspectRatio: '16:9' | '9:16';
  sfxPreset: string;
  isFirebase: boolean;
  isServer?: boolean;
  catalogRef?: CatalogItem;
  firebaseRef?: SavedVideoRecord;
  serverRef?: ServerVideoRecord;
}

export type HomeFilterTab = 'all' | 'kdrama' | 'movie' | 'short' | 'saved';

interface CatalogHomeViewProps {
  activeFilter: HomeFilterTab;
  onFilterChange: (filter: HomeFilterTab) => void;
  searchQuery: string;
  catalogItems: CatalogItem[];
  serverVideos: ServerVideoRecord[];
  publicUploads: SavedVideoRecord[];
  myUploads: SavedVideoRecord[];
  bookmarks: Set<string>;
  onWatchItem: (item: UnifiedVideoCard, preferVertical: boolean) => void;
  onToggleBookmark: (item: UnifiedVideoCard) => void;
  onOpenUpload: () => void;
  onOpenReels: (startId?: string) => void;
}

function toUnifiedFromCatalog(item: CatalogItem): UnifiedVideoCard {
  return {
    id: item.id,
    title: item.title,
    synopsis: item.synopsis,
    category: item.category,
    metaLine: `${item.year} · ${item.rating}`,
    sourceLanguage: item.sourceLanguage,
    posterUrl: item.posterUrl,
    aspectRatio: item.aspectRatio,
    sfxPreset: item.sfxPreset,
    isFirebase: false,
    catalogRef: item,
  };
}

function toUnifiedFromServer(vid: ServerVideoRecord, fallbackPoster: string): UnifiedVideoCard {
  const isPublic = vid.visibility !== 'private';
  const dubTag =
    vid.dubLanguages && vid.dubLanguages.length > 0
      ? `Dubbed (${vid.dubLanguages.join(', ').toUpperCase()})`
      : `${vid.targetLanguage} dub`;
  return {
    id: `srv-${vid.id}`,
    title: vid.title,
    synopsis: vid.description || `${formatBytes(vid.sizeBytes)} · Saved on Onshort server`,
    category: vid.category,
    metaLine: `${formatShortDuration(vid.durationSec)} · ${dubTag} · ${isPublic ? 'Published' : 'Private'}`,
    sourceLanguage: vid.sourceLanguage,
    posterUrl: vid.posterUrl || fallbackPoster,
    aspectRatio: vid.aspectRatio,
    sfxPreset: vid.sfxPreset || 'none',
    isFirebase: false,
    isServer: true,
    serverRef: vid,
  };
}

function toUnifiedFromFirebase(rec: SavedVideoRecord, fallbackPoster: string): UnifiedVideoCard {
  return {
    id: rec.id,
    title: rec.title,
    synopsis: rec.description || `Uploaded by ${rec.ownerName}`,
    category: rec.category,
    metaLine: `${rec.ownerName} · ${rec.visibility === 'public' ? 'Public' : 'Private'}`,
    sourceLanguage: rec.sourceLanguage,
    posterUrl: rec.posterUrl || fallbackPoster,
    aspectRatio: rec.aspectRatio,
    sfxPreset: rec.sfxPreset || 'none',
    isFirebase: true,
    firebaseRef: rec,
  };
}

function PosterRow({
  title,
  items,
  bookmarks,
  onWatchItem,
  onToggleBookmark,
}: {
  title: string;
  items: UnifiedVideoCard[];
  bookmarks: Set<string>;
  onWatchItem: (item: UnifiedVideoCard, preferVertical: boolean) => void;
  onToggleBookmark: (item: UnifiedVideoCard) => void;
}) {
  if (items.length === 0) return null;

  return (
    <section className="space-y-3.5">
      <div className="flex items-baseline justify-between">
        <h2 className="text-base font-bold tracking-tight text-white sm:text-lg">{title}</h2>
        <span className="font-mono text-xs tabular-nums text-white/45">{items.length}</span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {items.map((item) => {
          const saved = bookmarks.has(item.id);
          return (
            <article
              key={item.id}
              className="group flex flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0A0A0A] transition-colors hover:border-white/30"
            >
              <button
                type="button"
                onClick={() => onWatchItem(item, item.aspectRatio === '9:16')}
                className="relative aspect-[3/4] w-full overflow-hidden bg-[#121212] text-left"
              >
                <img
                  src={item.posterUrl}
                  alt={item.title}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent"
                />
                {item.isServer && (
                  <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-md bg-black/80 px-2 py-0.5 text-[10px] font-semibold text-white">
                    <HardDrive className="h-2.5 w-2.5" aria-hidden="true" />
                    {item.serverRef?.visibility === 'private' ? 'Private' : 'Published'}
                  </span>
                )}
                <div className="absolute inset-x-3 bottom-3 space-y-0.5">
                  <p className="line-clamp-1 text-[11px] font-medium text-white/75">
                    {item.isServer
                      ? item.metaLine
                      : `${
                          item.category === 'kdrama'
                            ? 'K-Drama'
                            : item.category === 'movie'
                            ? 'Movie'
                            : item.category === 'short'
                            ? 'Short'
                            : 'Upload'
                        } · ${item.sourceLanguage}`}
                  </p>
                  <h3 className="line-clamp-1 text-sm font-semibold text-white">{item.title}</h3>
                </div>
              </button>
              <div className="flex items-center gap-2 border-t border-white/10 p-2">
                <button
                  type="button"
                  onClick={() => onWatchItem(item, item.aspectRatio === '9:16')}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-white px-2.5 text-xs font-semibold text-black transition-colors hover:bg-white/90"
                >
                  <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                  Watch
                </button>
                <button
                  type="button"
                  onClick={() => onToggleBookmark(item)}
                  aria-label={saved ? `Remove ${item.title} from list` : `Save ${item.title} to list`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/20 text-white transition-colors hover:bg-white hover:text-black"
                >
                  {saved ? (
                    <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

const FILTER_TABS: Array<{ id: HomeFilterTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'kdrama', label: 'K-Dramas' },
  { id: 'movie', label: 'Movies' },
  { id: 'short', label: 'Shorts' },
  { id: 'saved', label: 'Saved' },
];

export function CatalogHomeView({
  activeFilter,
  onFilterChange,
  searchQuery,
  catalogItems,
  serverVideos,
  publicUploads,
  myUploads,
  bookmarks,
  onWatchItem,
  onToggleBookmark,
  onOpenUpload,
  onOpenReels,
}: CatalogHomeViewProps) {
  const fallbackPoster = catalogItems[2]?.posterUrl || catalogItems[0]?.posterUrl || '';
  const visibleServerVideos =
    activeFilter === 'saved'
      ? serverVideos
      : serverVideos.filter((v) => v.visibility !== 'private');
  const serverUnified = visibleServerVideos.map((v) => toUnifiedFromServer(v, fallbackPoster));
  const allUnified: UnifiedVideoCard[] = [
    ...serverUnified,
    ...catalogItems.map(toUnifiedFromCatalog),
    ...publicUploads.map((rec) => toUnifiedFromFirebase(rec, fallbackPoster)),
  ];

  const seenIds = new Set(allUnified.map((i) => i.id));
  for (const mine of myUploads) {
    if (!seenIds.has(mine.id)) {
      allUnified.push(toUnifiedFromFirebase(mine, fallbackPoster));
      seenIds.add(mine.id);
    }
  }

  const trimmed = searchQuery.trim().toLowerCase();
  const filtered = allUnified.filter((item) => {
    if (activeFilter === 'kdrama' && item.category !== 'kdrama') return false;
    if (activeFilter === 'movie' && item.category !== 'movie') return false;
    if (activeFilter === 'short' && item.category !== 'short') return false;
    if (activeFilter === 'saved' && !item.isServer && !item.isFirebase) return false;
    if (!trimmed) return true;
    const hay = `${item.title} ${item.synopsis} ${item.sourceLanguage} ${item.category} ${
      item.catalogRef?.tags.join(' ') || ''
    } ${item.firebaseRef?.tags || ''} ${item.serverRef?.tags || ''}`.toLowerCase();
    return hay.includes(trimmed);
  });

  const spotlight =
    filtered.find((i) => i.catalogRef) || filtered[0] || allUnified.find((i) => i.catalogRef);
  const kdramas = filtered.filter((i) => i.category === 'kdrama' && !i.isServer);
  const movies = filtered.filter((i) => i.category === 'movie' && !i.isServer);
  const shorts = filtered.filter((i) => i.category === 'short' && !i.isServer);
  const savedOnServer = filtered.filter((i) => i.isServer);
  const cloudUploads = filtered.filter((i) => i.isFirebase);

  return (
    <main className="mx-auto w-full max-w-[1280px] space-y-6 bg-black px-4 pb-36 pt-3 sm:space-y-8 sm:px-6 sm:pt-4">
      {/* Native App Category Tabs */}
      <div
        role="tablist"
        aria-label="Browse categories"
        className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:gap-2"
      >
        {FILTER_TABS.map((tab) => {
          const isActive = activeFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onFilterChange(tab.id)}
              className={`h-8 shrink-0 rounded-full px-3 text-[11px] font-semibold transition-colors sm:h-9 sm:px-4 sm:text-xs ${
                isActive
                  ? 'bg-white text-black'
                  : 'border border-white/15 bg-[#0D0D0D] text-white/75 hover:border-white/35 hover:text-white'
              }`}
            >
              {tab.label}
              {tab.id === 'saved' && serverVideos.length > 0 && ` (${serverVideos.length})`}
            </button>
          );
        })}
      </div>

      {/* Hero Spotlight (compact & balanced on both mobile and desktop) */}
      {!trimmed && activeFilter === 'all' && spotlight && (
        <section className="relative min-h-[280px] overflow-hidden rounded-3xl border border-white/15 bg-[#0A0A0A] sm:min-h-[380px]">
          <img
            src={spotlight.posterUrl}
            alt={spotlight.title}
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover object-center opacity-75"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-black via-black/55 to-transparent sm:bg-gradient-to-r sm:from-black sm:via-black/75 sm:to-black/15"
          />

          <div className="relative z-10 flex min-h-[280px] max-w-xl flex-col justify-end p-5 sm:min-h-[380px] sm:p-9">
            <p className="text-xs font-medium text-white/75">
              {spotlight.category === 'kdrama' ? 'Korean Drama' : 'Featured Movie'} ·{' '}
              {spotlight.sourceLanguage}
            </p>
            <h1 className="mt-1.5 text-balance text-3xl font-bold tracking-tight text-white sm:text-5xl">
              {spotlight.title}
            </h1>
            <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-white/80 sm:text-sm">
              {spotlight.synopsis}
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-2.5 sm:mt-5">
              <button
                type="button"
                onClick={() => onWatchItem(spotlight, false)}
                className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-xl bg-white px-5 text-xs font-semibold text-black hover:bg-white/90 sm:h-11 sm:text-sm"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                Watch &amp; Dub
              </button>
              <button
                type="button"
                onClick={() => onOpenReels(spotlight.id)}
                className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-xl border border-white/30 bg-black/55 px-4 text-xs font-medium text-white backdrop-blur-xs hover:bg-white hover:text-black sm:h-11 sm:text-sm"
              >
                <Smartphone className="h-4 w-4" aria-hidden="true" />
                Reels
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Search Results */}
      {trimmed && (
        <section className="space-y-5">
          <div className="flex items-baseline justify-between border-b border-white/15 pb-3">
            <h1 className="text-lg font-bold text-white sm:text-xl">
              &ldquo;{searchQuery.trim()}&rdquo;
            </h1>
            <span className="font-mono text-xs tabular-nums text-white/55">
              {filtered.length} found
            </span>
          </div>
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-white/15 bg-[#080808] px-6 py-14 text-center">
              <p className="text-sm font-semibold text-white">No matching titles</p>
              <p className="mt-1 text-xs text-white/60">Try another keyword or upload a video.</p>
              <button
                type="button"
                onClick={onOpenUpload}
                className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl bg-white px-4 text-xs font-semibold text-black hover:bg-white/90"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Upload Video
              </button>
            </div>
          ) : (
            <PosterRow
              title="Matching Titles"
              items={filtered}
              bookmarks={bookmarks}
              onWatchItem={onWatchItem}
              onToggleBookmark={onToggleBookmark}
            />
          )}
        </section>
      )}

      {/* Saved filter empty state */}
      {!trimmed && activeFilter === 'saved' && savedOnServer.length === 0 && cloudUploads.length === 0 && (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/20 bg-[#080808] px-6 py-14 text-center">
          <HardDrive className="mb-2.5 h-7 w-7 text-white/40" aria-hidden="true" />
          <p className="text-sm font-semibold text-white">No saved uploads yet</p>
          <p className="mt-1 max-w-xs text-xs text-white/60">
            Videos you upload are saved on the app server so they always appear here.
          </p>
          <button
            type="button"
            onClick={onOpenUpload}
            className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl bg-white px-4 text-xs font-semibold text-black hover:bg-white/90"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Upload Video
          </button>
        </div>
      )}

      {/* Browse Rows */}
      {!trimmed && (
        <>
          {savedOnServer.length > 0 && (
            <PosterRow
              title="Your Uploaded Videos"
              items={savedOnServer}
              bookmarks={bookmarks}
              onWatchItem={onWatchItem}
              onToggleBookmark={onToggleBookmark}
            />
          )}
          <PosterRow
            title="Korean Dramas"
            items={kdramas}
            bookmarks={bookmarks}
            onWatchItem={onWatchItem}
            onToggleBookmark={onToggleBookmark}
          />
          <PosterRow
            title="Movies"
            items={movies}
            bookmarks={bookmarks}
            onWatchItem={onWatchItem}
            onToggleBookmark={onToggleBookmark}
          />
          <PosterRow
            title="9:16 Vertical Shorts"
            items={shorts}
            bookmarks={bookmarks}
            onWatchItem={onWatchItem}
            onToggleBookmark={onToggleBookmark}
          />
          {cloudUploads.length > 0 && (
            <PosterRow
              title="Cloud Uploads"
              items={cloudUploads}
              bookmarks={bookmarks}
              onWatchItem={onWatchItem}
              onToggleBookmark={onToggleBookmark}
            />
          )}
        </>
      )}
    </main>
  );
}

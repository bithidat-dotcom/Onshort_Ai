import { Bookmark, Cloud, Globe, HardDrive, Loader2, Lock, Play, Plus, RefreshCw, Smartphone, Trash2 } from 'lucide-react';
import type { UnifiedVideoCard } from './CatalogHomeView';
import { formatBytes, formatShortDuration, type ServerVideoRecord } from '../utils/libraryFormat';
import type { UploadJobRecord } from '../utils/uploadQueueLogic';

interface LibraryViewProps {
  serverVideos: ServerVideoRecord[];
  bookmarkedCards: UnifiedVideoCard[];
  pendingJobs?: UploadJobRecord[];
  vaultSupported?: boolean;
  firebaseSignedIn?: boolean;
  fallbackPoster: string;
  onWatchServerVideo: (video: ServerVideoRecord, preferVertical: boolean) => void;
  onToggleServerVisibility: (video: ServerVideoRecord) => void;
  onDeleteServerVideo: (id: string) => void;
  onWatchCard: (card: UnifiedVideoCard, preferVertical: boolean) => void;
  onOpenReels: (startId?: string) => void;
  onOpenUpload: () => void;
  onToggleBookmark: (card: UnifiedVideoCard) => void;
  onRetryJob?: (jobId: string) => void;
  onCancelJob?: (jobId: string) => void;
  onConnectGoogleCloud?: () => void;
}

export function LibraryView({
  serverVideos,
  bookmarkedCards,
  pendingJobs = [],
  vaultSupported = true,
  firebaseSignedIn = false,
  fallbackPoster,
  onWatchServerVideo,
  onToggleServerVisibility,
  onDeleteServerVideo,
  onWatchCard,
  onOpenReels,
  onOpenUpload,
  onToggleBookmark,
  onRetryJob,
  onCancelJob,
  onConnectGoogleCloud,
}: LibraryViewProps) {
  return (
    <main className="mx-auto w-full max-w-[1280px] space-y-8 bg-black px-4 pb-36 pt-5 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Your Library</h1>
          <p className="mt-1 text-xs text-white/60 sm:text-sm">
            Uploaded &amp; published videos saved permanently with protected streaming &amp; AI dubs
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenUpload}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-black hover:bg-white/90"
        >
          <Plus className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
          Upload Video
        </button>
      </div>

      {/* Cloud Connection Notice when hosted statically without Express media vault */}
      {!vaultSupported && !firebaseSignedIn && onConnectGoogleCloud && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/20 bg-[#0D0D0D] px-4 py-3 text-xs">
          <div className="flex items-center gap-2.5 text-white/85">
            <Cloud className="h-4 w-4 shrink-0 text-white" aria-hidden="true" />
            <span>
              Running without a connected media server. Connect Google Cloud Sync to save &amp; share uploads across all users.
            </span>
          </div>
          <button
            type="button"
            onClick={onConnectGoogleCloud}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-semibold text-black hover:bg-white/90"
          >
            Connect Cloud Sync
          </button>
        </div>
      )}

      {/* Active / Queued Background Uploads (persisted in IndexedDB across crashes & Back) */}
      {pendingJobs.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between border-b border-white/10 pb-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-white/80" aria-hidden="true" />
              Background Upload Queue
            </h2>
            <span className="font-mono text-xs text-white/55">{pendingJobs.length}</span>
          </div>
          <div className="space-y-2">
            {pendingJobs.map((job) => (
              <div
                key={job.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/15 bg-[#0A0A0A] px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-white">{job.title}</p>
                  <p className="mt-0.5 text-[11px] text-white/60">
                    {job.status === 'failed'
                      ? job.errorMessage || 'Upload paused — tap Retry'
                      : job.status === 'uploading'
                      ? `Uploading (${job.progressPercent}%)… continues in background`
                      : `Queued (${formatBytes(job.fileSizeBytes)})`}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {job.status === 'failed' && onRetryJob && (
                    <button
                      type="button"
                      onClick={() => onRetryJob(job.id)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-white px-2.5 text-[11px] font-semibold text-black hover:bg-white/90"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                      Retry
                    </button>
                  )}
                  {onCancelJob && (
                    <button
                      type="button"
                      onClick={() => onCancelJob(job.id)}
                      aria-label={`Remove queued upload ${job.title}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/20 text-white/70 hover:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Server Saved Videos */}
      <section className="space-y-4">
        <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <HardDrive className="h-4 w-4 text-white/75" aria-hidden="true" />
            Uploaded &amp; Published
          </h2>
          <span className="font-mono text-xs tabular-nums text-white/55">
            {serverVideos.length} {serverVideos.length === 1 ? 'video' : 'videos'}
          </span>
        </div>

        {serverVideos.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/20 bg-[#0A0A0A] px-6 py-12 text-center">
            <HardDrive className="mb-3 h-7 w-7 text-white/40" aria-hidden="true" />
            <p className="text-base font-semibold text-white">No uploaded videos yet</p>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-white/60">
              Tap Upload to add MP4, MKV, MOV, AVI, or WebM videos. They publish directly with protected streaming &amp; Auto-Dub.
            </p>
            <button
              type="button"
              onClick={onOpenUpload}
              className="mt-5 inline-flex h-11 items-center gap-2 rounded-xl bg-white px-5 text-sm font-semibold text-black hover:bg-white/90"
            >
              <Plus className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
              Upload First Video
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {serverVideos.map((vid) => {
              const isPublic = vid.visibility !== 'private';
              const dubCount = vid.dubLanguages?.length || 0;
              return (
                <article
                  key={vid.id}
                  className="flex flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0A0A0A]"
                >
                  <button
                    type="button"
                    onClick={() => onWatchServerVideo(vid, vid.aspectRatio === '9:16')}
                    className="relative aspect-video w-full overflow-hidden bg-[#111111] text-left"
                  >
                    {vid.posterUrl ? (
                      <img
                        src={vid.posterUrl}
                        alt={vid.title}
                        className="h-full w-full object-cover"
                      />
                    ) : fallbackPoster ? (
                      <img
                        src={fallbackPoster}
                        alt={vid.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover opacity-50"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-[#141414]">
                        <Play className="h-7 w-7 text-white/30" aria-hidden="true" />
                      </div>
                    )}
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent"
                    />
                    <span className="absolute bottom-2.5 right-2.5 rounded-md bg-black/80 px-2 py-0.5 font-mono text-[11px] font-medium text-white tabular-nums">
                      {formatShortDuration(vid.durationSec)}
                    </span>
                    <div className="absolute left-2.5 top-2.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                          isPublic ? 'bg-white text-black' : 'bg-black/80 text-white'
                        }`}
                      >
                        {isPublic ? (
                          <Globe className="h-2.5 w-2.5" aria-hidden="true" />
                        ) : (
                          <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                        )}
                        {isPublic ? 'Published' : 'Private'}
                      </span>
                      {dubCount > 0 && (
                        <span className="rounded-md bg-black/80 px-2 py-0.5 text-[10px] font-semibold text-white">
                          AI Dubbed ({vid.dubLanguages!.map((l) => l.toUpperCase()).join(', ')})
                        </span>
                      )}
                    </div>
                  </button>

                  <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
                    <div>
                      <h3 className="line-clamp-1 text-sm font-semibold text-white">{vid.title}</h3>
                      <p className="mt-1 text-xs text-white/55">
                        {vid.ownerName || 'Onshort Creator'} · {formatBytes(vid.sizeBytes)} · {vid.targetLanguage} dub
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onWatchServerVideo(vid, vid.aspectRatio === '9:16')}
                        className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-white px-3 text-xs font-semibold text-black hover:bg-white/90"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                        Watch &amp; Dub
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleServerVisibility(vid)}
                        aria-label={isPublic ? `Make ${vid.title} private` : `Publish ${vid.title}`}
                        title={isPublic ? 'Published (tap to make Private)' : 'Tap to Publish'}
                        className="flex h-9 items-center justify-center gap-1 rounded-xl border border-white/20 px-2.5 text-[11px] font-semibold text-white hover:bg-white hover:text-black"
                      >
                        {isPublic ? (
                          <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenReels(`srv-${vid.id}`)}
                        aria-label={`Play ${vid.title} in Reels`}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/20 text-white hover:bg-white hover:text-black"
                      >
                        <Smartphone className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteServerVideo(vid.id)}
                        aria-label={`Delete ${vid.title}`}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 text-white/65 hover:border-red-400/50 hover:text-red-300"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Bookmarked / My List */}
      <section className="space-y-4">
        <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <Bookmark className="h-4 w-4 text-white/75" aria-hidden="true" />
            My List
          </h2>
          <span className="font-mono text-xs tabular-nums text-white/55">
            {bookmarkedCards.length} saved
          </span>
        </div>

        {bookmarkedCards.length === 0 ? (
          <p className="rounded-2xl border border-white/10 bg-[#080808] px-5 py-6 text-center text-xs text-white/55">
            Tap the bookmark icon on any Short or Video to keep it in My List.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4">
            {bookmarkedCards.map((card) => (
              <article
                key={card.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0A0A0A]"
              >
                <button
                  type="button"
                  onClick={() => onWatchCard(card, card.aspectRatio === '9:16')}
                  className="relative aspect-[3/4] w-full overflow-hidden bg-[#111111] text-left"
                >
                  {card.posterUrl ? (
                    <img
                      src={card.posterUrl}
                      alt={card.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-[#141414]">
                      <Play className="h-7 w-7 text-white/30" aria-hidden="true" />
                    </div>
                  )}
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-t from-black/90 via-transparent to-transparent"
                  />
                  <h3 className="absolute inset-x-3 bottom-3 line-clamp-1 text-sm font-semibold text-white">
                    {card.title}
                  </h3>
                </button>
                <div className="flex items-center gap-1.5 p-2">
                  <button
                    type="button"
                    onClick={() => onWatchCard(card, false)}
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-white text-xs font-semibold text-black hover:bg-white/90"
                  >
                    <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                    Watch
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleBookmark(card)}
                    aria-label={`Remove ${card.title} from My List`}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/20 text-white hover:bg-white hover:text-black"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}

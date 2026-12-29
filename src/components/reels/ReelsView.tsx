import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Heart, MessageCircle, Volume2, VolumeX, Film, Share2, Bookmark, MoreHorizontal, Plus, ArrowLeft, Repeat2, Play, Pause, RotateCcw, RotateCw } from 'lucide-react';
import { useReelsPosts, useToggleLike, useToggleSave } from '../../hooks/useSupabase';
import { Avatar } from '../ui/Avatar';
import { BufferingOverlay, Spinner } from '../ui/Spinner';
import { PostActionsSheet } from '../feed/PostActionsSheet';
import { sharePost } from '../../lib/share';
import { useUIStore } from '../../stores/useUIStore';
import { PostWithAuthor } from '../../types';
import { timeAgo } from '../../lib/time';
import { videoPlaybackUrl, videoPosterUrl } from '../../lib/feedMedia';

const formatMediaTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

interface ReelsViewProps {
  onOpenComments: (postId: string) => void;
}

/**
 * Short reels: a full-height, snap-scrolling stream of video posts only.
 * One shared sound preference for the whole stream (remembered across reels
 * and visits). Only the reel actually on screen plays, so audio never
 * overlaps between items. Browsers require muted autoplay, so reels start
 * muted until the viewer taps for sound; after that gesture the preference
 * carries to every following reel. Real data only — no placeholder reels.
 */
export const ReelsView: React.FC<ReelsViewProps> = ({ onOpenComments }) => {
  // Followed people's reels first, then other public reels — never only the
  // small set of accounts the viewer follows.
  const { data: reels = [], isLoading } = useReelsPosts();
  const [soundOn, setSoundOn] = useState(() => {
    try { return localStorage.getItem('sanairo.reelsSound') === '1'; } catch { return false; }
  });
  const reelFocusPostId = useUIStore((s) => s.reelFocusPostId);
  const setReelFocusPostId = useUIStore((s) => s.setReelFocusPostId);
  const setComposerOpen = useUIStore((s) => s.setComposerOpen);
  const setActiveTab = useUIStore((s) => s.setActiveTab);
  const setPublicProfileUsername = useUIStore((s) => s.setPublicProfileUsername);

  // Tapping a video in the home feed lands here: scroll that reel into view.
  useEffect(() => {
    if (!reelFocusPostId || reels.length === 0) return;
    const el = document.querySelector(`section[data-post-id="${reelFocusPostId}"]`);
    if (el) {
      el.scrollIntoView();
      const t = window.setTimeout(() => setReelFocusPostId(null), 1200);
      return () => window.clearTimeout(t);
    }
  }, [reelFocusPostId, reels, setReelFocusPostId]);

  const toggleSound = useCallback(() => {
    setSoundOn((prev) => {
      const next = !prev;
      try { localStorage.setItem('sanairo.reelsSound', next ? '1' : '0'); } catch { /* private mode */ }
      return next;
    });
  }, []);

  if (isLoading && reels.length === 0) {
    return (
      <div
        className="flex h-[calc(100vh-4rem)] flex-col items-center justify-center gap-3 bg-[#0A0A0B] supports-[height:100dvh]:h-[calc(100dvh-4rem)]"
        aria-busy="true"
        aria-label="Loading reels"
      >
        <Spinner size={36} className="text-white/80" label="Loading reels" />
        <p className="text-xs font-medium tracking-wide text-white/55">Loading reels…</p>
      </div>
    );
  }

  if (reels.length === 0) {
    return (
      <div className="relative isolate flex h-[calc(100vh-4rem)] flex-col items-center justify-center gap-3 overflow-hidden bg-[#0A0A0B] px-8 text-center supports-[height:100dvh]:h-[calc(100dvh-4rem)]">
        <div className="relative mb-2 flex h-20 w-20 items-center justify-center">
          <span className="relative flex h-20 w-20 items-center justify-center rounded-2xl bg-[#0095F6] text-white">
            <Film className="h-9 w-9" />
          </span>
        </div>
        <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-[#0095F6]">Reels</p>
        <h2 className="font-display text-[22px] font-bold leading-tight text-white">Bring your ideas to life</h2>
        <p className="max-w-[280px] text-[13px] leading-relaxed text-white/60">
          Share a short video — a quick tip, a process, or something you just learned. Reels from people you follow and the wider community show up here.
        </p>
        <div className="mt-3 flex flex-col items-center gap-2 sm:flex-row">
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className="ripple-host inline-flex items-center gap-2 rounded-lg bg-[#0095F6] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0084DA] active:scale-[0.97]"
          >
            <Plus className="h-4 w-4 stroke-[2.6]" />
            Create a reel
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('feed')}
            className="ripple-host inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.05] px-5 py-2.5 text-sm font-semibold text-white/85 transition-colors hover:bg-white/[0.09]"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to feed
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="no-scrollbar h-[calc(100vh-4rem)] snap-y snap-mandatory overflow-y-auto bg-black supports-[height:100dvh]:h-[calc(100dvh-4rem)] lg:mx-auto lg:my-6 lg:h-[calc(100vh-3rem)] lg:max-w-[430px] lg:rounded-[28px] lg:shadow-[0_40px_100px_-40px_rgba(0,0,0,0.95)] lg:ring-1 lg:ring-white/10">
      {reels.map((post) => (
        <ReelItem
          key={post.id}
          post={post}
          onOpenComments={onOpenComments}
          muted={!soundOn}
          onToggleMute={toggleSound}
          onOpenProfile={setPublicProfileUsername}
        />
      ))}
    </div>
  );
};

const ReelItem: React.FC<{
  post: PostWithAuthor;
  onOpenComments: (postId: string) => void;
  muted: boolean;
  onToggleMute: () => void;
  onOpenProfile: (username: string) => void;
}> = ({ post, onOpenComments, muted, onToggleMute, onOpenProfile }) => {
  const like = useToggleLike();
  const toggleSave = useToggleSave();
  const { showToast } = useUIStore();
  const videoRef = useRef<HTMLVideoElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [showHeartPop, setShowHeartPop] = useState(false);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const lastTapRef = useRef(0);
  const tapTimerRef = useRef<number | undefined>(undefined);
  const heartTimerRef = useRef<number | undefined>(undefined);
  const hideControlsTimerRef = useRef<number | undefined>(undefined);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const isVideo = post.media_type === 'video';

  const seekTo = (time: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;
    const nextTime = Math.min(Math.max(time, 0), video.duration);
    video.currentTime = nextTime;
    setVideoCurrentTime(nextTime);
  };

  const syncVideoTime = (video: HTMLVideoElement) => {
    setVideoCurrentTime(video.currentTime || 0);
    if (Number.isFinite(video.duration)) setVideoDuration(video.duration);
  };

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    window.clearTimeout(hideControlsTimerRef.current);
    hideControlsTimerRef.current = window.setTimeout(() => setControlsVisible(false), 3200);
  }, []);

  const toggleReelPlayback = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => showToast('Could not play this reel'));
    } else {
      video.pause();
    }
  };

  const skipBy = (delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    seekTo((video.currentTime || 0) + delta);
    revealControls();
  };

  // Double tap on the reel likes it; a single tap toggles playback. The
  // speaker button controls sound separately. Handlers live
  // on the section itself (no overlay), so every button on the reel stays
  // clickable. Taps that start on a control are ignored here.
  const isInteractiveTarget = (target: EventTarget | null) =>
    target instanceof Element &&
    !!target.closest('button, a, input, textarea, select, [role="button"]');

  const handleReelPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (isInteractiveTarget(e.target)) {
      pointerDownRef.current = null;
      window.clearTimeout(tapTimerRef.current);
      lastTapRef.current = 0;
      return;
    }
    pointerDownRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleReelPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    const start = pointerDownRef.current;
    pointerDownRef.current = null;
    if (!start) return;
    if (isInteractiveTarget(e.target)) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 14) return;
    const now = Date.now();
    if (now - lastTapRef.current < 350) {
      window.clearTimeout(tapTimerRef.current);
      lastTapRef.current = 0;
      if (!post.is_liked_by_user) like.mutate({ postId: post.id, isLiked: false });
      setShowHeartPop(true);
      window.clearTimeout(heartTimerRef.current);
      heartTimerRef.current = window.setTimeout(() => setShowHeartPop(false), 800);
      return;
    }
    lastTapRef.current = now;
    window.clearTimeout(tapTimerRef.current);
    // Show the hidden playback controls on tap, and wait briefly for a
    // possible second tap before treating it as a single-tap play/pause.
    revealControls();
    tapTimerRef.current = window.setTimeout(toggleReelPlayback, 260);
  };

  useEffect(
    () => () => {
      window.clearTimeout(tapTimerRef.current);
      window.clearTimeout(heartTimerRef.current);
      window.clearTimeout(hideControlsTimerRef.current);
    },
    []
  );
  const authorUsername = post.author.username.trim();
  const openAuthorProfile = () => {
    if (authorUsername) onOpenProfile(authorUsername);
  };
  const poster = post.media_url ? videoPosterUrl(post.media_url) : null;

  // Keep the element's muted property in step with the shared preference.
  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted]);

  // Unmute directly inside the tap handler. Android WebView only allows a
  // video to gain sound during the user gesture; changing the property from a
  // later React effect can be ignored. The feed card uses the same approach.
  const handleMuteToggle = () => {
    const video = videoRef.current;
    const nextMuted = !muted;
    if (video) {
      video.muted = nextMuted;
      video.defaultMuted = nextMuted;
      if (nextMuted) video.setAttribute('muted', '');
      else video.removeAttribute('muted');
      video.volume = 1;
      if (!nextMuted) void video.play().catch(() => showToast('Could not play this reel'));
    }
    onToggleMute();
  };

  // Play only while this reel is actually on screen; pause the rest so
  // audio never overlaps and off-screen videos stop buffering/playing.
  useEffect(() => {
    const section = sectionRef.current;
    const video = videoRef.current;
    if (!section || !video) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.intersectionRatio >= 0.6) {
            video.play().catch(() => {});
          } else {
            video.pause();
            setControlsVisible(false);
          }
        }
      },
      { threshold: [0, 0.6, 1] }
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  if (!post) return null;

  return (
    <section
      ref={sectionRef}
      data-post-id={post.id}
      className="relative h-full w-full touch-pan-y snap-start overflow-hidden bg-[#05070B]"
      onPointerDown={handleReelPointerDown}
      onPointerUp={handleReelPointerUp}
      onPointerCancel={() => {
        pointerDownRef.current = null;
      }}
    >
      {isVideo ? (
        <>
          {poster && (
            <img
              src={poster}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
          )}
          <video
            ref={videoRef}
            src={post.media_url ? videoPlaybackUrl(post.media_url) : undefined}
            poster={poster || undefined}
            className="relative h-full w-full object-cover"
            loop
            muted={muted}
            playsInline
            onLoadedMetadata={(event) => syncVideoTime(event.currentTarget)}
            onDurationChange={(event) => syncVideoTime(event.currentTarget)}
            onTimeUpdate={(event) => syncVideoTime(event.currentTarget)}
            onSeeked={(event) => syncVideoTime(event.currentTarget)}
            onPlaying={() => {
              setBuffering(false);
              setIsPlaying(true);
            }}
            onPause={() => setIsPlaying(false)}
            onWaiting={() => setBuffering(true)}
            onCanPlay={() => setBuffering(false)}
            onError={() => setBuffering(false)}
          />
          <BufferingOverlay show={buffering} />
        </>
      ) : (
        <img
          src={post.media_url || undefined}
          alt={post.caption || 'Reel'}
          className="h-full w-full object-cover"
        />
      )}

      {showHeartPop && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
          <Heart className="h-28 w-28 animate-heart-pop fill-[#FF2E88] text-[#FF2E88] drop-shadow-[0_6px_18px_rgba(0,0,0,0.45)]" />
        </div>
      )}

      {/* Readability gradients */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/85" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/70 to-transparent" />

      {/* Top chrome */}
      <div className="absolute left-4 top-4 flex items-center gap-1.5 rounded-full bg-black/50 px-3 py-2 text-[11px] font-bold uppercase tracking-[0.16em] text-white/95">
        <Film className="h-3.5 w-3.5 text-[#0095F6]" />
        Reels
      </div>

      {isVideo && (
        <>
          <button
            type="button"
            onClick={handleMuteToggle}
            aria-label={muted ? 'Unmute reel' : 'Mute reel'}
            aria-pressed={!muted}
            className="ripple-host absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white transition-transform active:scale-90"
          >
            {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
          </button>
          {muted && (
            <div className="pointer-events-none absolute inset-x-0 bottom-[36%] flex justify-center">
              <button
                type="button"
                onClick={handleMuteToggle}
                aria-label="Turn sound on for this reel"
                className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-black/55 px-3.5 py-2 text-xs font-semibold text-white transition-transform active:scale-95"
              >
                <VolumeX className="h-4 w-4" />
                Tap to unmute
              </button>
            </div>
          )}
        </>
      )}

      {/* Playback controls stay hidden like Instagram. A tap on the reel
          shows them briefly, then they fade away again. */}
      {isVideo && controlsVisible && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 z-30 flex -translate-y-1/2 justify-center px-4">
          <div
            role="group"
            aria-label="Reel playback controls"
            className="pointer-events-auto flex w-full max-w-[320px] flex-col gap-2.5 rounded-2xl bg-black/65 px-4 py-3 text-white shadow-xl backdrop-blur-sm"
          >
            <div className="flex items-center justify-center gap-7">
              <button
                type="button"
                onClick={() => skipBy(-5)}
                aria-label="Skip back 5 seconds"
                className="relative flex h-11 w-11 items-center justify-center rounded-full text-white transition-transform active:scale-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              >
                <RotateCcw className="h-7 w-7 stroke-[1.8]" />
                <span className="absolute text-[9px] font-bold tabular-nums">5</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  toggleReelPlayback();
                  revealControls();
                }}
                aria-label={isPlaying ? 'Pause reel' : 'Play reel'}
                className="flex h-14 w-14 items-center justify-center rounded-full bg-white/15 text-white transition-transform active:scale-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              >
                {isPlaying ? <Pause className="h-7 w-7 fill-current" /> : <Play className="ml-0.5 h-7 w-7 fill-current" />}
              </button>
              <button
                type="button"
                onClick={() => skipBy(5)}
                aria-label="Skip forward 5 seconds"
                className="relative flex h-11 w-11 items-center justify-center rounded-full text-white transition-transform active:scale-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              >
                <RotateCw className="h-7 w-7 stroke-[1.8]" />
                <span className="absolute text-[9px] font-bold tabular-nums">5</span>
              </button>
            </div>
            <div className="flex items-center gap-2 text-[10px] font-medium tabular-nums">
              <span aria-hidden="true">{formatMediaTime(videoCurrentTime)}</span>
              <input
                type="range"
                min={0}
                max={videoDuration || 1}
                step={0.1}
                value={videoDuration > 0 ? Math.min(videoCurrentTime, videoDuration) : 0}
                disabled={videoDuration <= 0}
                aria-label="Seek reel"
                aria-valuetext={`${formatMediaTime(videoCurrentTime)} of ${formatMediaTime(videoDuration)}`}
                className="h-5 min-w-0 flex-1 cursor-pointer accent-white disabled:cursor-not-allowed disabled:opacity-50"
                onChange={(event) => {
                  seekTo(Number(event.currentTarget.value));
                  revealControls();
                }}
              />
              <span aria-hidden="true">{formatMediaTime(videoDuration)}</span>
            </div>
          </div>
        </div>
      )}

      {/* Author + caption */}
      <div className={`absolute inset-x-0 bottom-0 px-4 ${isVideo ? 'pb-14' : 'pb-7'} pr-20 text-white`}>
        {post.is_reposted_by_user && (
          <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-[10.5px] font-bold text-[#3DDC84]">
            <Repeat2 className="h-3.5 w-3.5" />
            Reposted by you
          </div>
        )}
        <div className="mb-2.5 flex items-center gap-2.5">
          <button
            type="button"
            aria-label={authorUsername ? `View ${authorUsername}'s profile` : 'Profile unavailable'}
            disabled={!authorUsername}
            onClick={openAuthorProfile}
            className="rounded-full transition-transform active:scale-95 disabled:cursor-default"
          >
            <span className="block rounded-full ring-1 ring-white/25">
              <Avatar src={post.author.avatar_url} alt={authorUsername || 'Member'} size="sm" />
            </span>
          </button>
          <button
            type="button"
            onClick={openAuthorProfile}
            disabled={!authorUsername}
            className="text-left text-[13.5px] font-bold tracking-[-0.01em] transition-opacity hover:opacity-80 active:opacity-70 disabled:cursor-default"
          >
            {authorUsername || 'Sanairo member'}
          </button>
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white/70">
            {timeAgo(post.created_at)}
          </span>
        </div>
        {post.caption &&
          (captionExpanded ? (
            <div className="no-scrollbar max-h-[42vh] overflow-y-auto pr-1">
              <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-white/95 [text-shadow:0_1px_6px_rgba(0,0,0,0.5)]">{post.caption}</p>
              <button
                type="button"
                onClick={() => setCaptionExpanded(false)}
                aria-expanded={true}
                aria-label="Show less"
                className="mt-1 text-[12px] font-semibold text-white/70"
              >
                less
              </button>
            </div>
          ) : (
            <p className="text-[13.5px] leading-relaxed text-white/95 [text-shadow:0_1px_6px_rgba(0,0,0,0.5)]">
              <span className="line-clamp-2">{post.caption}</span>
              {post.caption.length > 90 && (
                <button
                  type="button"
                  onClick={() => setCaptionExpanded(true)}
                  aria-expanded={false}
                  aria-label="Show full caption"
                  className="ml-1 font-semibold text-white/70"
                >
                  more
                </button>
              )}
            </p>
          ))}
        {post.content_tags?.length ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {post.content_tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold"
              >
                #{tag.replace(/^#/, '')}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {/* Actions — a compact stack in the bottom-right corner, like Instagram */}
      <div className="absolute bottom-5 right-3 z-20 flex flex-col items-center gap-1.5 text-white">
        <button
          type="button"
          onClick={() => like.mutate({ postId: post.id, isLiked: !!post.is_liked_by_user })}
          aria-label="Like reel"
          className="flex flex-col items-center"
        >
          <span className="flex h-10 w-10 items-center justify-center transition-transform active:scale-90">
            <Heart
              className={`h-[26px] w-[26px] drop-shadow-[0_1px_4px_rgba(0,0,0,0.6)] transition-transform ${
                post.is_liked_by_user ? 'scale-110 fill-[#FF2E88] stroke-[#FF2E88]' : 'fill-transparent stroke-white stroke-[1.9]'
              }`}
            />
          </span>
          <span className="text-[11px] font-bold leading-none [text-shadow:0_1px_4px_rgba(0,0,0,0.7)]">{post.like_count || 0}</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenComments(post.id)}
          aria-label="Comment on reel"
          className="flex flex-col items-center"
        >
          <span className="flex h-10 w-10 items-center justify-center transition-transform active:scale-90">
            <MessageCircle className="h-[25px] w-[25px] stroke-white stroke-[1.9] drop-shadow-[0_1px_4px_rgba(0,0,0,0.6)]" />
          </span>
          <span className="text-[11px] font-bold leading-none [text-shadow:0_1px_4px_rgba(0,0,0,0.7)]">{post.comment_count || 0}</span>
        </button>

        <button
          type="button"
          onClick={async () => {
            const outcome = await sharePost(post);
            if (outcome === 'copied') showToast('Link copied to clipboard');
            else if (outcome === 'failed') showToast('Could not share this reel');
          }}
          aria-label="Share reel"
          className="flex h-10 w-10 items-center justify-center transition-transform active:scale-90"
        >
          <Share2 className="h-[24px] w-[24px] stroke-white stroke-[1.9] drop-shadow-[0_1px_4px_rgba(0,0,0,0.6)]" />
        </button>

        <button
          type="button"
          onClick={() => {
            toggleSave.mutate({ postId: post.id, isSaved: !!post.is_saved_by_user });
            showToast(post.is_saved_by_user ? 'Removed from saved' : 'Saved');
          }}
          aria-label={post.is_saved_by_user ? 'Remove from saved' : 'Save reel'}
          aria-pressed={!!post.is_saved_by_user}
          className="flex h-10 w-10 items-center justify-center transition-transform active:scale-90"
        >
          <Bookmark
            className={`h-[24px] w-[24px] drop-shadow-[0_1px_4px_rgba(0,0,0,0.6)] ${
              post.is_saved_by_user ? 'fill-white stroke-white' : 'fill-transparent stroke-white stroke-[1.9]'
            }`}
          />
        </button>

        <button
          type="button"
          onClick={() => setActionsOpen(true)}
          aria-label="More reel options"
          className="flex h-10 w-10 items-center justify-center transition-transform active:scale-90"
        >
          <MoreHorizontal className="h-[24px] w-[24px] stroke-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.6)]" />
        </button>
      </div>

      <PostActionsSheet post={post} open={actionsOpen} onClose={() => setActionsOpen(false)} />
    </section>
  );
};

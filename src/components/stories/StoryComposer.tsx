import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Camera, Image as ImageIcon, Send, Sparkles, LayoutTemplate, LayoutGrid } from 'lucide-react';
import { useAuthStore } from '../../stores/useAuthStore';
import { useCreateStory } from '../../hooks/useSupabase';
import { uploadPostMedia } from '../../lib/storage';
import { capturePhoto } from '../../lib/camera';
import { useUIStore } from '../../stores/useUIStore';

interface StoryComposerProps {
  open: boolean;
  onClose: () => void;
}

interface MediaState {
  file: File;
  url: string;
  kind: 'image' | 'video';
}

/** CSS filters applied live to the preview and baked in on share. */
const EFFECTS = [
  { id: 'none', label: 'Normal', css: 'none' },
  { id: 'mono', label: 'Mono', css: 'grayscale(1) contrast(1.05)' },
  { id: 'warm', label: 'Warm', css: 'sepia(0.35) saturate(1.45) hue-rotate(-8deg)' },
  { id: 'cool', label: 'Cool', css: 'saturate(1.1) hue-rotate(14deg) brightness(1.03)' },
  { id: 'vivid', label: 'Vivid', css: 'saturate(1.6) contrast(1.12)' },
  { id: 'fade', label: 'Fade', css: 'brightness(1.08) contrast(0.9) saturate(0.85)' },
] as const;

/** Full-screen gradient backgrounds generated to a real image on selection. */
const TEMPLATES = [
  { id: 'sunset', label: 'Sunset', from: '#FF7E5F', to: '#FEB47B' },
  { id: 'ocean', label: 'Ocean', from: '#2193B0', to: '#6DD5ED' },
  { id: 'midnight', label: 'Midnight', from: '#0F2027', to: '#2C5364' },
  { id: 'peach', label: 'Peach', from: '#FF9A8B', to: '#FF6A88' },
  { id: 'mint', label: 'Mint', from: '#00B09B', to: '#96C93D' },
  { id: 'mono', label: 'Mono', from: '#232526', to: '#414345' },
] as const;

async function canvasToFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not prepare your image.');
  return new File([blob], name, { type: 'image/png' });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not read that image.'));
    img.src = src;
  });
}

/** Draw `img` covering the target box (center-crop, no distortion). */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

/**
 * Instagram-style story composer:
 *   - swipeable bottom tray: Templates · Photo · Camera · Effects · Collage
 *   - templates render to a real full-screen image, effects are baked in on share
 *   - a Done button (top right) and a Share button (bottom) both publish
 * Music is intentionally absent (no licensed catalog yet).
 */
export const StoryComposer: React.FC<StoryComposerProps> = ({ open, onClose }) => {
  const userId = useAuthStore((s) => s.user?.id);
  const setUploadNotice = useUIStore((s) => s.setUploadNotice);
  const createStory = useCreateStory();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const collageInputRef = useRef<HTMLInputElement>(null);

  const [media, setMedia] = useState<MediaState | null>(null);
  const [effect, setEffect] = useState<string>('none');
  const [panel, setPanel] = useState<'main' | 'templates' | 'effects'>('main');
  const [caption, setCaption] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  // Same synchronous guard as the post composer: rapid taps must not create
  // several identical stories.
  const shareLock = useRef(false);
  const overlayId = useId();
  const closeRef = useRef<() => void>(() => {});
  const registerOverlay = useUIStore((s) => s.registerOverlay);
  const unregisterOverlay = useUIStore((s) => s.unregisterOverlay);

  // Hardware back / Escape closes the composer. It is rendered in a portal at
  // document.body (see below), so it must register itself for back handling.
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    registerOverlay(overlayId, () => closeRef.current());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      unregisterOverlay(overlayId);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, overlayId, registerOverlay, unregisterOverlay]);

  if (!open) return null;

  const reset = () => {
    shareLock.current = false;
    setMedia(null);
    setEffect('none');
    setPanel('main');
    setCaption('');
    setError(null);
    setIsBusy(false);
    setUploadPercent(0);
    setUploadNotice(null);
  };

  const close = () => {
    reset();
    onClose();
  };
  closeRef.current = close;

  const applyFile = (next: File) => {
    setMedia({ file: next, url: URL.createObjectURL(next), kind: next.type.startsWith('video/') ? 'video' : 'image' });
    setEffect('none');
    setError(null);
  };

  const handlePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.files?.[0];
    if (next) applyFile(next);
    e.target.value = '';
  };

  const handleTakePhoto = async () => {
    setError(null);
    try {
      const photo = await capturePhoto();
      if (photo) applyFile(photo);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the camera.');
    }
  };

  const applyTemplate = async (template: (typeof TEMPLATES)[number]) => {
    setError(null);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not render that template.');
      const gradient = ctx.createLinearGradient(0, 0, 1080, 1920);
      gradient.addColorStop(0, template.from);
      gradient.addColorStop(1, template.to);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 1080, 1920);
      const file = await canvasToFile(canvas, `story-template-${template.id}.png`);
      applyFile(file);
      setPanel('main');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not apply that template.');
    }
  };

  const applyCollage = async (files: FileList) => {
    setError(null);
    try {
      const picked = Array.from(files).slice(0, 4).filter((f) => f.type.startsWith('image/'));
      if (picked.length === 0) throw new Error('Choose at least one photo for the collage.');
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not build that collage.');
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, 1080, 1920);

      const imgs = await Promise.all(picked.map((f) => loadImage(URL.createObjectURL(f))));
      const gap = 12;
      if (imgs.length === 1) {
        drawCover(ctx, imgs[0], 0, 0, 1080, 1920);
      } else if (imgs.length === 2) {
        const cellH = (1920 - gap) / 2;
        drawCover(ctx, imgs[0], 0, 0, 1080, cellH);
        drawCover(ctx, imgs[1], 0, cellH + gap, 1080, cellH);
      } else if (imgs.length === 3) {
        const topH = 960 - gap / 2;
        const botH = 960 - gap / 2;
        drawCover(ctx, imgs[0], 0, 0, 1080, topH);
        const cellW = (1080 - gap) / 2;
        drawCover(ctx, imgs[1], 0, topH + gap, cellW, botH);
        drawCover(ctx, imgs[2], cellW + gap, topH + gap, cellW, botH);
      } else {
        const cellW = (1080 - gap) / 2;
        const cellH = (1920 - gap) / 2;
        imgs.forEach((img, i) => {
          const col = i % 2;
          const row = Math.floor(i / 2);
          drawCover(ctx, img, col * (cellW + gap), row * (cellH + gap), cellW, cellH);
        });
      }

      const file = await canvasToFile(canvas, 'story-collage.png');
      applyFile(file);
      setPanel('main');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not build that collage.');
    }
  };

  /** Bake the selected effect into a new image file before upload. */
  const exportWithEffect = async (): Promise<File> => {
    if (!media) throw new Error('Add a photo to your story first.');
    if (media.kind !== 'image' || effect === 'none') return media.file;
    const preset = EFFECTS.find((e) => e.id === effect) || EFFECTS[0];
    const img = await loadImage(media.url);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return media.file;
    ctx.filter = preset.css;
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) return media.file;
    return new File([blob], 'story-effect.jpg', { type: 'image/jpeg' });
  };

  const handleShare = async () => {
    if (!media || !userId || shareLock.current) return;
    shareLock.current = true;
    setIsBusy(true);
    setError(null);
    const uploadLabel = media.kind === 'video' ? 'Uploading story video' : 'Uploading story photo';
    const reportProgress = (value: number) => {
      const percent = Math.max(0, Math.min(100, Math.round(value)));
      setUploadPercent(percent);
      setUploadNotice({ label: uploadLabel, percent });
    };
    reportProgress(0);
    try {
      const finalFile = await exportWithEffect();
      const mediaUrl = await uploadPostMedia(finalFile, userId, (percent) => reportProgress(percent * 0.95));
      reportProgress(98);
      await createStory.mutateAsync({
        mediaUrl,
        mediaType: finalFile.type.startsWith('video/') ? 'video' : 'image',
        caption: caption.trim() || undefined,
      });
      reportProgress(100);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not publish your story.');
      setIsBusy(false);
      shareLock.current = false;
      setUploadPercent(0);
      setUploadNotice(null);
    }
  };

  const isImage = media?.kind === 'image';
  const activeEffect = EFFECTS.find((e) => e.id === effect) || EFFECTS[0];

  const trayItems = [
    { id: 'templates', label: 'Templates', icon: LayoutTemplate, disabled: false, action: () => setPanel(panel === 'templates' ? 'main' : 'templates') },
    { id: 'photo', label: 'Photo', icon: ImageIcon, disabled: false, action: () => fileInputRef.current?.click() },
    { id: 'camera', label: 'Camera', icon: Camera, disabled: false, action: handleTakePhoto },
    { id: 'effects', label: 'Effects', icon: Sparkles, disabled: !isImage, action: () => setPanel(panel === 'effects' ? 'main' : 'effects') },
    { id: 'collage', label: 'Collage', icon: LayoutGrid, disabled: false, action: () => collageInputRef.current?.click() },
  ];

  // Portal to <body>: rendered inside the feed's animated <main>, a fixed
  // overlay is trapped in that stacking context and paints *behind* the app
  // header and bottom navigation (hiding the story tray).
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="New Story"
      className="fixed inset-0 z-[130] flex flex-col bg-[#0D0D0D] animate-fade-in lg:inset-y-6 lg:left-1/2 lg:right-auto lg:w-[440px] lg:-translate-x-1/2 lg:overflow-hidden lg:rounded-2xl lg:border lg:border-white/10 lg:shadow-2xl"
    >
      <input ref={fileInputRef} type="file" accept="image/*,video/*" onChange={handlePick} className="hidden" />
      <input
        ref={collageInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) void applyCollage(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Header — Done is always visible once media is selected */}
      <div className="flex shrink-0 items-center justify-between px-4 py-3">
        <button onClick={close} className="rounded-full bg-black/40 p-1.5 text-white" aria-label="Close">
          <X className="h-5 w-5" />
        </button>
        <h2 className="text-base font-bold text-[#F5F5F5]">New Story</h2>
        <button
          type="button"
          onClick={() => void handleShare()}
          disabled={!media || isBusy}
          aria-label="Done"
          className="ripple-host rounded-full bg-[#0095F6] px-4 py-1.5 text-sm font-bold text-white disabled:opacity-40"
        >
          {isBusy ? `${uploadPercent}%` : 'Done'}
        </button>
      </div>

      {error && (
        <div className="mx-4 mb-2 shrink-0 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-300">
          {error}
        </div>
      )}

      {/* Preview */}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
        {!media ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
            <LayoutTemplate className="h-8 w-8 text-white/40" />
            <p className="text-sm font-semibold text-white/80">Add a photo, video, or template</p>
            <p className="text-[11px] text-white/50">
              Swipe the tray below — templates, photos, camera, effects and collage. Stories disappear after 24 hours.
            </p>
          </div>
        ) : media.kind === 'video' ? (
          <video src={media.url} className="absolute inset-0 h-full w-full object-contain" controls playsInline />
        ) : (
          <img
            src={media.url}
            alt="Story preview"
            className="absolute inset-0 h-full w-full object-contain"
            style={{ filter: activeEffect.css === 'none' ? undefined : activeEffect.css }}
          />
        )}

        {media && (
          <button
            onClick={() => {
              setMedia(null);
              setEffect('none');
              setPanel('main');
            }}
            className="absolute right-3 top-3 rounded-full bg-black/60 p-1.5 text-white"
            aria-label="Remove media"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Caption */}
      <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-3">
        <input
          type="text"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          placeholder="Add a caption…"
          maxLength={140}
          aria-label="Story caption"
          className="min-w-0 flex-1 rounded-full border border-white/25 bg-white/10 px-4 py-2.5 text-sm text-[#F5F5F5] placeholder-[#9A9A9A] focus:border-[#0095F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0095F6]"
        />
        <button
          type="button"
          onClick={() => void handleShare()}
          disabled={!media || isBusy}
          aria-label="Share to Story"
          className="ripple-host flex shrink-0 items-center gap-1.5 rounded-full bg-[#0095F6] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
          {isBusy ? `Uploading ${uploadPercent}%…` : 'Share'}
        </button>
      </div>

      {/* Sub-strips: templates / effects (horizontally swipeable) */}
      {panel === 'templates' && (
        <div className="no-scrollbar flex shrink-0 gap-3 overflow-x-auto px-3 pb-2">
          {TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              onClick={() => void applyTemplate(template)}
              className="flex w-[64px] shrink-0 flex-col items-center gap-1"
            >
              <span
                className="h-[76px] w-[48px] rounded-lg border border-white/20"
                style={{ background: `linear-gradient(160deg, ${template.from}, ${template.to})` }}
              />
              <span className="text-[10px] text-white/70">{template.label}</span>
            </button>
          ))}
        </div>
      )}
      {panel === 'effects' && isImage && (
        <div className="no-scrollbar flex shrink-0 gap-3 overflow-x-auto px-3 pb-2">
          {EFFECTS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setEffect(preset.id)}
              className={`flex w-[64px] shrink-0 flex-col items-center gap-1 ${effect === preset.id ? 'opacity-100' : 'opacity-70'}`}
            >
              <span
                className={`h-[48px] w-[48px] rounded-full border-2 ${effect === preset.id ? 'border-[#0095F6]' : 'border-white/20'}`}
                style={{
                  background: 'linear-gradient(135deg, #F5C26B, #E06C75 45%, #61AFEF)',
                  filter: preset.css === 'none' ? undefined : preset.css,
                }}
              />
              <span className="text-[10px] text-white/70">{preset.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Main tray — glides sideways like Instagram's story picker */}
      <div
        className="no-scrollbar flex shrink-0 snap-x gap-2 overflow-x-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1"
        role="toolbar"
        aria-label="Story tools"
      >
        {trayItems.map((item) => {
          const Icon = item.icon;
          const active = (item.id === 'templates' && panel === 'templates') || (item.id === 'effects' && panel === 'effects');
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.action}
              disabled={item.disabled}
              aria-label={item.label}
              className={`ripple-host flex w-[68px] shrink-0 snap-start flex-col items-center gap-1 rounded-xl py-2 text-[10px] font-semibold transition-colors disabled:opacity-35 ${
                active ? 'bg-white/15 text-white' : 'text-white/70'
              }`}
            >
              <Icon className="h-5 w-5" />
              {item.label}
            </button>
          );
        })}
      </div>
    </div>,
    document.body
  );
};

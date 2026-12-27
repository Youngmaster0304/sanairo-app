import React from 'react';
import { UploadCloud } from 'lucide-react';
import { useUIStore } from '../../stores/useUIStore';

/**
 * Top-of-screen upload status. Mirrors the percentage shown inside the post
 * composer so the progress is visible even while the composer is scrolled or
 * covered, and on the home screen while a story uploads.
 */
export const UploadProgressBanner: React.FC = () => {
  const notice = useUIStore((s) => s.uploadNotice);
  const isDarkMode = useUIStore((s) => s.isDarkMode);
  if (!notice) return null;

  const percent = Math.max(0, Math.min(100, Math.round(notice.percent)));

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[210] flex justify-center px-3 pt-[max(0.5rem,env(safe-area-inset-top))]">
      <div
        role="status"
        aria-live="polite"
        className={`w-full max-w-sm rounded-2xl border px-4 py-3 shadow-lg ${
          isDarkMode ? 'border-white/10 bg-[#17171A] text-[#F5F5F5]' : 'border-black/10 bg-white text-[#111111]'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <UploadCloud className="h-4 w-4 shrink-0 text-[#0095F6]" />
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{notice.label}</span>
          <span className="shrink-0 text-[13px] font-bold tabular-nums text-[#0095F6]">{percent}%</span>
        </div>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label={notice.label}
          className={`mt-2 h-1.5 w-full overflow-hidden rounded-full ${isDarkMode ? 'bg-white/10' : 'bg-slate-200'}`}
        >
          <div
            className="h-full rounded-full bg-[#0095F6] transition-[width] duration-200"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>
    </div>
  );
};

import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { useUIStore } from '../../stores/useUIStore';
import { Button } from '../ui/Button';

/**
 * Shown when a post could not be checked automatically and is therefore hidden
 * until a human reviews it. Explains that nothing was published and no warning
 * was recorded.
 */
export const UnderReviewModal: React.FC = () => {
  const { reviewNotice, setReviewNotice, isDarkMode } = useUIStore();

  if (!reviewNotice) return null;

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/80 px-5 animate-fadeIn">
      <div className={`w-full max-w-sm rounded-2xl border p-6 shadow-2xl ${isDarkMode ? 'border-white/10 bg-[#161616]' : 'border-black/10 bg-white'}`}>
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-full bg-[#0095F6]/15 flex items-center justify-center">
            <ShieldCheck className="w-5 h-5 text-[#0095F6]" />
          </div>
          <h3 className={`font-display text-lg font-bold ${isDarkMode ? 'text-[#F5F5F5]' : 'text-slate-900'}`}>Under review</h3>
        </div>

        <p className={`text-sm leading-relaxed ${isDarkMode ? 'text-[#BDBDBD]' : 'text-slate-600'}`}>
          {reviewNotice || 'Your post is queued for a safety check.'}{' '}
          Nothing was deleted: the automatic safety reviewer did not finish, so
          the post is hidden from other people until a person reviews it.
        </p>
        <p className={`mt-3 text-xs ${isDarkMode ? 'text-white/40' : 'text-slate-500'}`}>
          You can see it marked “Under review” on your profile. No warning was
          added to your account, and we retry the automatic check when you reopen
          the app.
        </p>

        <div className="mt-5">
          <Button variant="gold" size="md" fullWidth onClick={() => setReviewNotice(null)}>
            Got it
          </Button>
        </div>
      </div>
    </div>
  );
};

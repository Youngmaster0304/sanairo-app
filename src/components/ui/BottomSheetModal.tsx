import React, { useEffect, useId, useRef } from 'react';
import { useUIStore } from '../../stores/useUIStore';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface BottomSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}

export const BottomSheetModal: React.FC<BottomSheetModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
}) => {
  const isDarkMode = useUIStore((s) => s.isDarkMode);
  const overlayId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const registerOverlay = useUIStore((s) => s.registerOverlay);
  const unregisterOverlay = useUIStore((s) => s.unregisterOverlay);

  useEffect(() => {
    if (!isOpen) return;
    registerOverlay(overlayId, () => onCloseRef.current());
    return () => unregisterOverlay(overlayId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, overlayId]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[140] flex items-end justify-center bg-black/60 transition-opacity duration-200 animate-fadeIn md:items-center md:p-6">
      <div
        className="fixed inset-0"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative z-10 max-h-[88vh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-2xl border-t p-5 no-scrollbar animate-slideUp md:rounded-2xl md:border ${isDarkMode ? 'border-white/[0.1] bg-[#121214]' : 'border-black/[0.1] bg-white'}`}
      >
        {/* Handle bar */}
        <div className={`relative mx-auto mb-4 h-1 w-10 rounded-full md:hidden ${isDarkMode ? 'bg-white/20' : 'bg-black/15'}`} />

        {title && (
          <div className={`relative mb-4 flex items-center justify-between border-b pb-3 ${isDarkMode ? 'border-white/[0.08]' : 'border-black/[0.08]'}`}>
            <h3 className={`text-[17px] font-bold ${isDarkMode ? 'text-[#F5F5F5]' : 'text-slate-900'}`}>{title}</h3>
            <button
              onClick={onClose}
              aria-label="Close"
              className={`ripple-host rounded-full p-1.5 transition-colors ${isDarkMode ? 'text-[#A8A8A8] hover:bg-white/[0.08] hover:text-white' : 'text-slate-500 hover:bg-black/[0.06] hover:text-black'}`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        )}

        <div className="relative">{children}</div>
      </div>
    </div>,
    document.body
  );
};

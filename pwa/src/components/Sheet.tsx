// 底部弹层原语（权限审批、各类选择器共用）
import { useEffect } from 'react';
import type { ReactNode } from 'react';

interface SheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

export default function Sheet({ open, title, onClose, children }: SheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative max-h-[70dvh] overflow-y-auto rounded-t-2xl bg-surface pb-safe">
        <div className="flex items-center justify-between px-5 pb-3 pt-4">
          <div className="absolute left-1/2 top-1.5 h-1 w-10 -translate-x-1/2 rounded-full bg-line" />
          <h2 className="text-base font-medium">{title}</h2>
          <button onClick={onClose} className="text-lg text-secondary" aria-label="关闭">
            ✕
          </button>
        </div>
        <div className="border-t border-line-light" />
        {children}
      </div>
    </div>
  );
}

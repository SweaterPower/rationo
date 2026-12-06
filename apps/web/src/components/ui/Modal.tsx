'use client';

import { useCallback, useEffect, useRef, type ReactNode } from 'react';

export interface ModalProps {
  /** Id of the element that names the dialog (usually its heading). */
  labelledBy: string;
  /** Called for Escape, the backdrop click and the close button. */
  onClose: () => void;
  /** `max-w-lg` and friends — the panel width. */
  panelClassName?: string;
  children: ReactNode;
  /** Bottom bar, e.g. Cancel / confirm buttons. */
  footer?: ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Small accessible dialog used by the recipe picker and the "move meal" sheet.
 *
 * What it adds over a bare fixed div: it is announced as a dialog, Escape and
 * the backdrop both close it, focus moves inside on open and returns to the
 * trigger on close, and Tab cannot walk out into the page behind it — the
 * previous markup was a clickable div, so a keyboard user could neither reach
 * the dialog deliberately nor leave it.
 *
 * The panel is capped at 85vh and its body always scrolls inside that cap.
 * Capping the panel while the body only scrolled behind an opt-in flag clipped
 * the tail of long lists and the footer bar past the panel edge — the page
 * behind does not scroll, so those controls could be tabbed to but never seen.
 */
export function Modal({
  labelledBy,
  onClose,
  panelClassName = 'max-w-lg',
  children,
  footer,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  const focusables = useCallback((): HTMLElement[] => {
    const panel = panelRef.current;
    if (!panel) return [];
    return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null || el === document.activeElement,
    );
  }, []);

  useEffect(() => {
    previouslyFocused.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    // Prefer the first control (search/list) over the close button.
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE) ?? panel;
    first?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const firstItem = items[0]!;
      const lastItem = items[items.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === firstItem || active === panel)) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && active === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      // The trigger often lives inside markup the dialog replaced (a recipe
      // row, a grid cell), so it can be detached by now; focusing a detached
      // node silently drops focus to <body>. Callers that replaced the trigger
      // focus the new grid cell themselves after their refresh.
      const previous = previouslyFocused.current;
      if (previous?.isConnected) previous.focus?.();
    };
  }, [focusables, onClose]);

  return (
    <div
      className="fixed inset-0 bg-black/30 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={`bg-white rounded-xl shadow-xl w-full max-h-[85vh] flex flex-col ${panelClassName}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex-1 min-h-0 overflow-y-auto">{children}</div>
        {footer && <div className="p-3 border-t border-[var(--border)]">{footer}</div>}
      </div>
    </div>
  );
}

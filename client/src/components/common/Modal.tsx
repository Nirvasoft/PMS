import React, { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export interface ModalProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  boxClassName?: string;
  maxWidth?: number | string;
  closeOnOverlayClick?: boolean;
  closeOnEscape?: boolean;
  usePortal?: boolean;
  closeDisabled?: boolean;
}

/**
 * Shared accessible modal dialog matching the standard `.ud-modal-*` design system.
 * Supports Escape-key dismissal, backdrop click dismissal, ARIA labelling, and optional portal rendering.
 */
export function Modal({
  title,
  subtitle,
  onClose,
  children,
  boxClassName,
  maxWidth,
  closeOnOverlayClick = true,
  closeOnEscape = true,
  usePortal = false,
  closeDisabled = false,
}: ModalProps) {
  const titleId = useId();

  useEffect(() => {
    if (!closeOnEscape || closeDisabled) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closeOnEscape, closeDisabled, onClose]);

  const handleOverlayClick = () => {
    if (closeOnOverlayClick && !closeDisabled) {
      onClose();
    }
  };

  const content = (
    <div className="ud-modal-overlay" onClick={handleOverlayClick}>
      <div
        className={boxClassName ? `ud-modal-box ${boxClassName}` : 'ud-modal-box'}
        style={maxWidth !== undefined ? { maxWidth } : undefined}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="ud-modal-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button
            type="button"
            className="ud-modal-close"
            onClick={() => { if (!closeDisabled) onClose(); }}
            disabled={closeDisabled}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );

  return usePortal && typeof document !== 'undefined'
    ? createPortal(content, document.body)
    : content;
}

import { X } from 'lucide-react';
import React from 'react';

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box ld-shared-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ud-modal-head">
          <h2>{title}</h2>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

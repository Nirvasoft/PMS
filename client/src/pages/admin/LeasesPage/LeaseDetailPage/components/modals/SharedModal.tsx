import React from 'react';
import { Modal as CommonModal } from '../../../../../../components/common/Modal';

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <CommonModal title={title} onClose={onClose} boxClassName="ld-shared-modal">
      {children}
    </CommonModal>
  );
}

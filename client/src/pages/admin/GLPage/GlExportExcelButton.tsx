import { useState } from 'react';
import toast from 'react-hot-toast';
import { useExportGlExcelMutation } from '../../../store/api/glApi';
import { triggerBlobDownload } from '../../../utils/downloadFile';

export interface GlExportExcelButtonProps {
  url: string;
  filename: string;
  errorMessage?: string;
}

export function GlExportExcelButton({
  url,
  filename,
  errorMessage = 'Failed to export Excel',
}: GlExportExcelButtonProps) {
  const [exportGlExcel] = useExportGlExcelMutation();
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    setExporting(true);
    try {
      const blob = await exportGlExcel(url).unwrap();
      triggerBlobDownload(blob, filename);
    } catch {
      toast.error(errorMessage);
    } finally {
      setExporting(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleExport}
      disabled={exporting}
      style={{
        padding: '6px 14px',
        borderRadius: 8,
        fontSize: 13,
        fontWeight: 600,
        background: 'var(--bg-tertiary)',
        color: 'var(--text-primary)',
        border: '1px solid var(--border-color)',
        cursor: exporting ? 'wait' : 'pointer',
        display: 'flex',
        alignItems: 'center',
        opacity: exporting ? 0.7 : 1,
      }}
    >
      {exporting ? 'Exporting…' : 'Export Excel'}
    </button>
  );
}

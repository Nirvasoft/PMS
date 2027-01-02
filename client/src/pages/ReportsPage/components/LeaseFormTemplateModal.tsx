import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileDown,
  RotateCcw,
  Save,
  X,
  Undo2,
  Redo2,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  List,
  ListOrdered,
  Indent,
  Outdent,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../components/DialogProvider';
import { triggerBlobDownload } from '../../../utils/downloadFile';
import {
  useGetLeaseFormPrintTemplateQuery,
  useSaveLeaseFormPrintTemplateMutation,
  useResetLeaseFormPrintTemplateMutation,
} from '../../../store/api/leasesApi';
import {
  getDefaultLeaseFormTemplateHtml,
  getLeaseFormPrintStyles,
  tokensToFieldChipsHtml,
  fieldChipsToTokensHtml,
  LEASE_FORM_TEMPLATE_PLACEHOLDERS,
} from '../../admin/LeasesPage/utils/leasePrintPreview';
import './LeaseFormTemplateModal.css';

interface LeaseFormTemplateModalProps {
  open: boolean;
  propertyId?: string | null;
  onClose: () => void;
}

export const LeaseFormTemplateModal: React.FC<LeaseFormTemplateModalProps> = ({
  open,
  propertyId,
  onClose,
}) => {
  const confirm = useConfirm();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [fontSizePx, setFontSizePx] = useState(12.5);
  const [editorReadyKey, setEditorReadyKey] = useState(0);

  const { data: templateResp, isFetching } = useGetLeaseFormPrintTemplateQuery(
    { propertyId: propertyId || null },
    { skip: !open },
  );
  const [saveTemplate, { isLoading: isSaving }] = useSaveLeaseFormPrintTemplateMutation();
  const [resetTemplate, { isLoading: isResetting }] = useResetLeaseFormPrintTemplateMutation();

  const savedHtml = templateResp?.data?.html || null;
  const isCustom = Boolean(templateResp?.data?.isCustom && savedHtml);

  const initialPagesHtml = useMemo(() => {
    if (!open) return '';
    return tokensToFieldChipsHtml(savedHtml || getDefaultLeaseFormTemplateHtml());
  }, [open, savedHtml, editorReadyKey]);

  const baseCss = useMemo(() => (open ? getLeaseFormPrintStyles() : ''), [open]);

  const iframeSrcDoc = useMemo(() => {
    if (!open) return '';
    return `<!doctype html>
<html lang="my">
<head>
  <meta charset="utf-8" />
  <style>
    ${baseCss}
    body { background: #525659; margin: 0; padding: 0; }
    .preview-container { padding: 24px 16px 48px; }
    .report-page {
      cursor: text;
      outline: 2px dashed rgba(37, 99, 235, 0.28);
      outline-offset: -8px;
    }
    .report-page:focus {
      outline: 2px solid rgba(37, 99, 235, 0.7);
      outline-offset: -8px;
    }
    .lf-field-chip {
      display: inline-block;
      background: #eff6ff;
      color: #1d4ed8;
      border: 1px solid #bfdbfe;
      border-radius: 4px;
      padding: 0 5px;
      margin: 0 1px;
      font-size: 0.92em;
      font-weight: 600;
      line-height: 1.45;
      vertical-align: baseline;
      user-select: all;
      cursor: default;
    }
  </style>
</head>
<body>
  <div class="preview-container" id="template-pages-root">
    ${initialPagesHtml}
  </div>
</body>
</html>`;
  }, [open, baseCss, initialPagesHtml]);

  const handleIframeLoad = () => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    const pages = doc.querySelectorAll('.report-page');
    pages.forEach((p) => {
      p.setAttribute('contenteditable', 'true');
      p.setAttribute('spellcheck', 'false');
    });
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const execCmd = (cmd: string, value?: string) => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    doc.execCommand(cmd, false, value);
  };

  const handleFontFamily = (font: string) => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc || !font) return;
    const sel = doc.getSelection();
    if (sel && !sel.isCollapsed) {
      doc.execCommand('fontName', false, font);
    } else {
      doc.querySelectorAll<HTMLElement>('.report-page').forEach((p) => {
        p.style.fontFamily = font;
      });
    }
  };

  const handleStepFontSize = (delta: number) => {
    const next = Math.max(9.5, Math.min(18, fontSizePx + delta));
    setFontSizePx(next);
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    doc.querySelectorAll<HTMLElement>('.report-page').forEach((p) => {
      p.style.fontSize = `${next}px`;
    });
  };

  const handleInsertField = (fieldKey: string) => {
    if (!fieldKey) return;
    const field = LEASE_FORM_TEMPLATE_PLACEHOLDERS.find((f) => f.key === fieldKey);
    const doc = iframeRef.current?.contentDocument;
    if (!doc || !field) return;
    const chipHtml = `<span class="lf-field-chip" data-field="${field.key}" contenteditable="false">${field.label}</span>&nbsp;`;
    doc.execCommand('insertHTML', false, chipHtml);
  };

  const getEditedPagesHtml = (): string => {
    const doc = iframeRef.current?.contentDocument;
    const root = doc?.getElementById('template-pages-root');
    if (!root) return '';
    return fieldChipsToTokensHtml(root);
  };

  const handleSave = async () => {
    const html = getEditedPagesHtml();
    if (!html) {
      toast.error('Template content is empty.');
      return;
    }
    try {
      await saveTemplate({ propertyId: propertyId || null, html }).unwrap();
      toast.success('Lease Form Template saved successfully.');
      onClose();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to save template.');
    }
  };

  const handleReset = async () => {
    const ok = await confirm({
      title: 'Reset Lease Form Template',
      message: 'Reset Lease Form Template back to the built-in default?',
      variant: 'danger',
      confirmLabel: 'Reset',
    });
    if (!ok) return;
    try {
      if (isCustom) {
        await resetTemplate({ propertyId: propertyId || null }).unwrap();
      }
      setFontSizePx(12.5);
      setEditorReadyKey((k) => k + 1);
      toast.success('Template reset to default.');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to reset template.');
    }
  };

  const handleDownloadWord = () => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    const pages = Array.from(doc.querySelectorAll('.report-page'));
    const pagesContent = pages
      .map((p, idx, arr) => {
        const clone = p.cloneNode(true) as HTMLElement;
        clone.removeAttribute('contenteditable');
        clone.removeAttribute('spellcheck');
        const pb = idx < arr.length - 1 ? '<br clear="all" style="page-break-before:always;" />' : '';
        return `<div class="report-page" style="box-shadow:none;margin:0 auto;width:210mm;">${clone.innerHTML}</div>${pb}`;
      })
      .join('\n');

    const wordHtml =
      '<html xmlns:o="urn:schemas-microsoft-com:office:office" ' +
      'xmlns:w="urn:schemas-microsoft-com:office:word" ' +
      'xmlns="http://www.w3.org/TR/REC-html40">' +
      '<head><meta charset="utf-8" /><title>Lease Form Template</title>' +
      `<style>${baseCss} body{background:#fff !important;} @page WordSection1{size:210mm 297mm;margin:14mm 16mm;} div.WordSection1{page:WordSection1;}</style>` +
      `</head><body><div class="WordSection1">${pagesContent}</div></body></html>`;

    const blob = new Blob(['\ufeff', wordHtml], { type: 'application/msword;charset=utf-8' });
    triggerBlobDownload(blob, 'Lease-Form-Template.doc', 3000);
  };

  return (
    <div className="lftm-overlay" role="dialog" aria-modal="true" aria-label="Lease Form Template Editor">
      <div className="lftm-shell">
        <div className="lftm-header">
          <div className="lftm-header-left">
            <h3 className="lftm-title">Lease Form Template Editor</h3>
            <span className={`lftm-badge ${isCustom ? '' : 'is-default'}`}>
              {isCustom ? 'Custom Template' : 'Default Template'}
            </span>
          </div>
          <div className="lftm-header-actions">
            <button type="button" className="lftm-hbtn lftm-hbtn-word" onClick={handleDownloadWord}>
              <FileDown size={14} /> Word (.doc)
            </button>
            <button
              type="button"
              className="lftm-hbtn lftm-hbtn-danger"
              onClick={handleReset}
              disabled={isResetting || isSaving}
            >
              <RotateCcw size={14} /> Reset Default
            </button>
            <button
              type="button"
              className="lftm-hbtn lftm-hbtn-primary"
              onClick={handleSave}
              disabled={isSaving || isFetching}
            >
              <Save size={14} /> {isSaving ? 'Saving…' : 'Save Template'}
            </button>
            <button type="button" className="lftm-hbtn" onClick={onClose}>
              <X size={14} /> Close
            </button>
          </div>
        </div>

        <div className="lftm-ribbon">
          <div className="lftm-group">
            <button type="button" className="lftm-btn" title="Undo" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('undo')}>
              <Undo2 size={14} />
            </button>
            <button type="button" className="lftm-btn" title="Redo" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('redo')}>
              <Redo2 size={14} />
            </button>
          </div>

          <div className="lftm-sep" />

          <div className="lftm-group">
            <select
              className="lftm-select"
              defaultValue=""
              title="Font Family"
              onChange={(e) => handleFontFamily(e.target.value)}
            >
              <option value="">Font Family</option>
              <option value="'Pyidaungsu', 'Noto Sans Myanmar', 'Myanmar Text', sans-serif">Pyidaungsu / Myanmar</option>
              <option value="'Myanmar Text', 'Noto Sans Myanmar', sans-serif">Myanmar Text</option>
              <option value="'Times New Roman', serif">Times New Roman</option>
              <option value="Arial, sans-serif">Arial</option>
              <option value="Calibri, sans-serif">Calibri</option>
            </select>
            <select
              className="lftm-select"
              value=""
              title="Selection Font Size"
              onChange={(e) => {
                if (e.target.value) execCmd('fontSize', e.target.value);
              }}
            >
              <option value="">Size</option>
              <option value="2">10pt</option>
              <option value="3">12pt</option>
              <option value="4">14pt</option>
              <option value="5">18pt</option>
              <option value="6">24pt</option>
            </select>
            <button type="button" className="lftm-btn" title="Decrease Document Font Size" onClick={() => handleStepFontSize(-0.5)}>
              A-
            </button>
            <button type="button" className="lftm-btn" title="Increase Document Font Size" onClick={() => handleStepFontSize(0.5)}>
              A+
            </button>
          </div>

          <div className="lftm-sep" />

          <div className="lftm-group">
            <button type="button" className="lftm-btn" title="Bold" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('bold')}>
              <strong>B</strong>
            </button>
            <button type="button" className="lftm-btn" title="Italic" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('italic')}>
              <em>I</em>
            </button>
            <button type="button" className="lftm-btn" title="Underline" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('underline')}>
              <u>U</u>
            </button>
            <button type="button" className="lftm-btn" title="Strikethrough" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('strikeThrough')}>
              <s>S</s>
            </button>
            <label className="lftm-color" title="Text Color">
              <span>A</span>
              <input type="color" defaultValue="#111111" onChange={(e) => execCmd('foreColor', e.target.value)} />
            </label>
            <label className="lftm-color" title="Highlight Color">
              <span style={{ background: '#fef08a', padding: '0 3px' }}>H</span>
              <input type="color" defaultValue="#fef08a" onChange={(e) => execCmd('hiliteColor', e.target.value)} />
            </label>
          </div>

          <div className="lftm-sep" />

          <div className="lftm-group">
            <button type="button" className="lftm-btn" title="Align Left" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('justifyLeft')}>
              <AlignLeft size={14} />
            </button>
            <button type="button" className="lftm-btn" title="Align Center" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('justifyCenter')}>
              <AlignCenter size={14} />
            </button>
            <button type="button" className="lftm-btn" title="Align Right" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('justifyRight')}>
              <AlignRight size={14} />
            </button>
            <button type="button" className="lftm-btn" title="Justify" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('justifyFull')}>
              <AlignJustify size={14} />
            </button>
          </div>

          <div className="lftm-sep" />

          <div className="lftm-group">
            <button type="button" className="lftm-btn" title="Bullet List" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('insertUnorderedList')}>
              <List size={14} />
            </button>
            <button type="button" className="lftm-btn" title="Numbered List" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('insertOrderedList')}>
              <ListOrdered size={14} />
            </button>
            <button type="button" className="lftm-btn" title="Decrease Indent" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('outdent')}>
              <Outdent size={14} />
            </button>
            <button type="button" className="lftm-btn" title="Increase Indent" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd('indent')}>
              <Indent size={14} />
            </button>
          </div>

          <div className="lftm-sep" />

          <div className="lftm-group">
            <select
              className="lftm-select"
              value=""
              title="Insert Dynamic Lease Field"
              onChange={(e) => {
                if (e.target.value) handleInsertField(e.target.value);
              }}
            >
              <option value="">+ Insert Field…</option>
              {LEASE_FORM_TEMPLATE_PLACEHOLDERS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="lftm-canvas-wrap">
          <iframe
            ref={iframeRef}
            className="lftm-iframe"
            title="Lease Form Template Canvas"
            srcDoc={iframeSrcDoc}
            onLoad={handleIframeLoad}
          />
          {isFetching && <div className="lftm-loading">Loading template…</div>}
        </div>
      </div>
    </div>
  );
};

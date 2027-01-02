import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import {
  useGetAiConfigQuery,
  useUpdateAiConfigMutation,
  useTestAiConfigMutation,
  type TestAiConfigResponse,
} from '../../store/api/aiApi';
import { useConfirm } from '../../components/DialogProvider';
import { PermissionGuard, usePermission } from '../../components/guards/PermissionGuard';
import {
  Sparkles,
  KeyRound,
  Eye,
  EyeOff,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Zap,
  Edit,
  Cpu,
  X,
  Trash2,
} from 'lucide-react';
import '../../styles/integrations.css';

const FALLBACK_GEMINI_MODELS = [
  { value: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite (Fast & Recommended)' },
  { value: 'gemini-flash-latest', label: 'Gemini Flash (Balanced)' },
  { value: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
] as const;

export default function AiAssistantConfigCard({
  openExternal,
  onExternalClose,
  onDeleted,
}: {
  openExternal?: boolean;
  onExternalClose?: () => void;
  onDeleted?: () => void;
} = {}) {
  const canManage = usePermission('company.manage');
  const confirm = useConfirm();
  const { data: configRes, isLoading: loadingConfig } = useGetAiConfigQuery();
  const [updateAiConfig, { isLoading: saving }] = useUpdateAiConfigMutation();
  const [testAiConfig, { isLoading: testing }] = useTestAiConfigMutation();

  const aiConfig = configRes?.data;

  const [showModal, setShowModal] = useState(false);

  useEffect(() => {
    if (openExternal) {
      setTestResult(null);
      setShowModal(true);
    }
  }, [openExternal]);

  const closeModal = () => {
    setShowModal(false);
    onExternalClose?.();
  };
  const [enabled, setEnabled] = useState(false);
  const [model, setModel] = useState('gemini-flash-lite-latest');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [testResult, setTestResult] = useState<TestAiConfigResponse | null>(null);

  useEffect(() => {
    if (!aiConfig) return;
    setEnabled(aiConfig.enabled);
    setModel(aiConfig.model || 'gemini-flash-lite-latest');
  }, [aiConfig]);

  const hasAnyKey = Boolean(aiConfig?.hasDbApiKey || aiConfig?.hasEnvFallback || apiKeyInput.trim());
  const hasUnsavedChanges = Boolean(
    aiConfig && (
      enabled !== aiConfig.enabled
      || model !== aiConfig.model
      || apiKeyInput.trim().length > 0
    ),
  );

  const handleToggleEnabled = () => {
    if (!canManage || saving) return;
    setEnabled((prev) => !prev);
    setTestResult(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    try {
      const payload: { enabled: boolean; model: string; geminiApiKey?: string } = {
        enabled,
        model,
      };
      if (apiKeyInput.trim()) {
        payload.geminiApiKey = apiKeyInput.trim();
      }
      const res = await updateAiConfig(payload).unwrap();
      setApiKeyInput('');
      setShowKey(false);
      if (res.data.isUsable) {
        toast.success('AI Assistant settings saved and active');
      } else if (res.data.enabled && !res.data.isUsable) {
        toast('Settings saved. Add a Gemini API key to activate Ask AI in the top bar.', { icon: '⚠️' });
      } else {
        toast.success('AI Assistant settings saved (currently OFF)');
      }
      closeModal();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to save AI settings');
    }
  };

  const handleClearKey = async () => {
    if (!canManage || !aiConfig?.hasDbApiKey) return;
    const ok = await confirm({
      title: 'Remove Saved Gemini API Key',
      message: aiConfig.hasEnvFallback
        ? 'Remove the company-specific Gemini API key? The system will fall back to the server environment key if available.'
        : 'Remove the saved Gemini API key? Ask AI will be hidden from the top bar until a new key is configured.',
      variant: 'danger',
      confirmLabel: 'Remove Key',
    });
    if (!ok) return;
    try {
      await updateAiConfig({ clearApiKey: true }).unwrap();
      setApiKeyInput('');
      setTestResult(null);
      toast.success('Saved Gemini API key removed');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to remove API key');
    }
  };

  const handleDeleteIntegration = async () => {
    if (!canManage || saving) return;
    const ok = await confirm({
      title: 'Delete AI Assistant Integration',
      message: 'Disable AI Assistant (Gemini AI) and remove any saved company Gemini API key? You can add it again anytime from "+ New → Gemini AI".',
      variant: 'danger',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    try {
      await updateAiConfig({ enabled: false, clearApiKey: true }).unwrap();
      setEnabled(false);
      setApiKeyInput('');
      setTestResult(null);
      toast.success('AI Assistant integration removed');
      onDeleted?.();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to remove AI Assistant');
    }
  };

  const handleTestConnection = async () => {
    if (!canManage) return;
    setTestResult(null);
    try {
      const res = await testAiConfig({
        geminiApiKey: apiKeyInput.trim() || undefined,
        model,
      }).unwrap();
      setTestResult(res.data);
      if (res.data.ok) {
        toast.success(`Gemini connected (${res.data.latencyMs}ms)`);
      } else {
        toast.error(res.data.message);
      }
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      const msg = _errObj.data?.errors?.[0]?.message || 'Failed to test Gemini connection';
      setTestResult({ ok: false, model, latencyMs: 0, source: 'none', message: msg });
      toast.error(msg);
    }
  };

  const statusStyle = loadingConfig || !aiConfig
    ? { bg: 'var(--accent-subtle)', color: 'var(--text-muted)', label: 'Loading…' }
    : aiConfig.isUsable
      ? { bg: 'var(--success-bg)', color: 'var(--success)', label: 'Active' }
      : aiConfig.enabled
        ? { bg: 'var(--warning-bg)', color: 'var(--warning)', label: 'Missing Key' }
        : { bg: 'var(--accent-subtle)', color: 'var(--text-muted)', label: 'Disabled' };

  const keySourceLabel = aiConfig?.effectiveSource === 'company'
    ? 'Company Key'
    : aiConfig?.effectiveSource === 'env'
      ? 'Server .env'
      : 'No Key';

  const modelOptions = aiConfig?.availableModels?.length ? aiConfig.availableModels : FALLBACK_GEMINI_MODELS;

  return (
    <>
      {/* Exact same .intg-card ratio & layout as V6 ERP / Stripe / etc. */}
      <div className="intg-card">
        <div className="intg-card-header">
          <div
            className="intg-card-icon"
            style={{ background: 'rgba(16, 185, 129, 0.14)', color: '#10b981', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <Sparkles size={22} />
          </div>
          <div className="intg-card-info">
            <h3>AI Assistant</h3>
            <span className="intg-card-type">AI • Gemini AI</span>
          </div>
          <span className="intg-status-badge" style={{ background: statusStyle.bg, color: statusStyle.color }}>
            {statusStyle.label}
          </span>
        </div>

        <div className="intg-card-meta">
          <div className="intg-meta-item">
            <Cpu size={13} />
            <span>{aiConfig?.model || 'gemini-flash-lite-latest'}</span>
          </div>
          <div className="intg-meta-item">
            <KeyRound size={13} />
            <span>{keySourceLabel}</span>
          </div>
        </div>

        {testResult && !showModal && (
          <div
            className="intg-test-result"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 12px',
              borderRadius: 8,
              fontSize: 12,
              marginBottom: 12,
              background: testResult.ok ? 'rgba(34, 197, 94, 0.12)' : 'rgba(239, 68, 68, 0.12)',
              border: `1px solid ${testResult.ok ? 'rgba(34, 197, 94, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
              color: testResult.ok ? '#16a34a' : '#dc2626',
            }}
          >
            {testResult.ok ? (
              <>
                <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
                <span><strong>Connected</strong> ({testResult.latencyMs}ms) — {testResult.model}</span>
              </>
            ) : (
              <>
                <AlertCircle size={15} style={{ flexShrink: 0 }} />
                <span style={{ wordBreak: 'break-word' }}><strong>Connection Failed:</strong> {testResult.message}</span>
              </>
            )}
          </div>
        )}

        <div className="intg-card-actions">
          <button
            type="button"
            className="intg-action-btn"
            onClick={handleTestConnection}
            title="Test Gemini Connection"
            disabled={!canManage || testing || saving || !hasAnyKey}
          >
            {testing ? (
              <><Loader2 size={14} className="spin" /> Testing...</>
            ) : (
              <><Zap size={14} /> Test</>
            )}
          </button>
          <PermissionGuard permission="company.manage">
            <button
              type="button"
              className="intg-action-btn"
              onClick={() => {
                setTestResult(null);
                setShowModal(true);
              }}
              title="Configure AI Assistant"
            >
              <Edit size={14} /> Edit
            </button>
            <button
              type="button"
              className="intg-action-btn danger"
              onClick={handleDeleteIntegration}
              disabled={saving}
              title="Delete AI Assistant"
            >
              <Trash2 size={14} />
            </button>
          </PermissionGuard>
        </div>
      </div>

      {/* Configure Modal — Clean Padded PMS Standard Design */}
      {showModal &&
        createPortal(
          <div className="modal-overlay" onClick={closeModal}>
            <div
              className="modal-box"
              style={{
                maxWidth: 520,
                width: '100%',
                padding: 0,
                overflow: 'hidden',
                borderRadius: 16,
                border: '1px solid rgba(143, 181, 162, 0.28)',
              }}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="Configure AI Assistant"
            >
              {/* Header */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '18px 22px',
                  borderBottom: '1px solid rgba(143, 181, 162, 0.16)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 10,
                      background: 'rgba(16, 185, 129, 0.14)',
                      border: '1px solid rgba(16, 185, 129, 0.32)',
                      color: '#10b981',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Sparkles size={18} />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.02rem', fontWeight: 700 }}>
                      AI Assistant (Gemini AI)
                    </h3>
                    <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                      Configure Gemini API key and default model for Ask AI
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeModal}
                  aria-label="Close"
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    border: '1px solid rgba(143, 181, 162, 0.2)',
                    background: 'transparent',
                    color: 'var(--text-secondary)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <X size={15} />
                </button>
              </div>

              <form onSubmit={handleSave}>
                {/* Body */}
                <div style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {/* Enable Toggle Card */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 14,
                      padding: '12px 14px',
                      borderRadius: 12,
                      background: 'rgba(255, 255, 255, 0.03)',
                      border: '1px solid rgba(143, 181, 162, 0.18)',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                        Enable AI Assistant
                      </div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: 2 }}>
                        Show <strong>Ask AI</strong> in the top bar for permitted roles.
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`toggle-switch ${enabled ? 'on' : ''}`}
                      onClick={handleToggleEnabled}
                      disabled={saving || loadingConfig}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </div>

                  {/* API Key Field */}
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        marginBottom: 6,
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <KeyRound size={13} />
                        Gemini API Key
                      </span>
                      {canManage && aiConfig?.hasDbApiKey && (
                        <button
                          type="button"
                          onClick={handleClearKey}
                          disabled={saving}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#ef4444',
                            fontSize: '0.76rem',
                            fontWeight: 600,
                            cursor: 'pointer',
                            padding: 0,
                          }}
                        >
                          Remove Saved Key
                        </button>
                      )}
                    </label>
                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                      <input
                        type={showKey ? 'text' : 'password'}
                        className="input-full"
                        style={{ paddingRight: 38 }}
                        placeholder={
                          aiConfig?.hasDbApiKey
                            ? `Saved (${aiConfig.maskedDbApiKey}) — enter new key to replace`
                            : aiConfig?.hasEnvFallback
                              ? `Using server .env fallback (${aiConfig.maskedEnvApiKey}) — enter key to override`
                              : 'Enter Gemini API key (e.g. AIza... or AQ...)'
                        }
                        value={apiKeyInput}
                        onChange={(e) => {
                          setApiKeyInput(e.target.value);
                          setTestResult(null);
                        }}
                        disabled={!canManage || saving}
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey((v) => !v)}
                        title={showKey ? 'Hide key' : 'Show key'}
                        style={{
                          position: 'absolute',
                          right: 8,
                          background: 'none',
                          border: 'none',
                          color: 'var(--text-secondary)',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          padding: 4,
                        }}
                      >
                        {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                    <div className="text-muted text-small" style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <ShieldCheck size={13} style={{ flexShrink: 0, color: '#10b981' }} />
                      <span>
                        {aiConfig?.hasDbApiKey
                          ? `Encrypted with AES-256-GCM (${aiConfig.maskedDbApiKey}).`
                          : aiConfig?.hasEnvFallback
                            ? `Server .env fallback active (${aiConfig.maskedEnvApiKey}).`
                            : 'Stored with AES-256-GCM encryption.'}
                      </span>
                    </div>
                  </div>

                  {/* Model Field */}
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label style={{ marginBottom: 6, display: 'block' }}>Gemini Model</label>
                    <select
                      className="input-full"
                      value={model}
                      onChange={(e) => {
                        setModel(e.target.value);
                        setTestResult(null);
                      }}
                      disabled={!canManage || saving}
                    >
                      {modelOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {testResult && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 8,
                        padding: '10px 12px',
                        borderRadius: 10,
                        fontSize: '0.8rem',
                        background: testResult.ok ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.12)',
                        border: `1px solid ${testResult.ok ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.35)'}`,
                        color: testResult.ok ? '#10b981' : '#f87171',
                      }}
                    >
                      {testResult.ok ? (
                        <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                      ) : (
                        <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                      )}
                      <div>
                        <div style={{ fontWeight: 600 }}>
                          {testResult.ok
                            ? `Connection Successful (${testResult.latencyMs} ms)`
                            : 'Connection Failed'}
                        </div>
                        <div style={{ opacity: 0.9 }}>{testResult.message}</div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Footer */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '14px 22px',
                    background: 'rgba(0, 0, 0, 0.16)',
                    borderTop: '1px solid rgba(143, 181, 162, 0.16)',
                    flexWrap: 'wrap',
                  }}
                >
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--outline"
                    onClick={handleTestConnection}
                    disabled={testing || saving || !hasAnyKey}
                  >
                    {testing ? <Loader2 size={13} className="spin" /> : <Zap size={13} />}
                    <span>{testing ? 'Testing…' : 'Test Connection'}</span>
                  </button>

                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="pms-act-btn pms-act-btn--outline"
                      onClick={closeModal}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="pms-act-btn pms-act-btn--primary"
                      disabled={saving || loadingConfig || (!hasUnsavedChanges && Boolean(aiConfig))}
                    >
                      {saving && <Loader2 size={13} className="spin" />}
                      <span>{saving ? 'Saving…' : 'Save'}</span>
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

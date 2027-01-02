import { useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import {
  useGetApiKeysQuery, useGetApiKeyScopesQuery,
  useCreateApiKeyMutation, useDeleteApiKeyMutation, useRevokeApiKeyMutation,
} from '../../store/api/integrationsApi';
import {
  Plus,
  Key,
  Trash2,
  Copy,
  ShieldOff,
  Loader2,
} from 'lucide-react';
import { useConfirm } from '../../components/DialogProvider';
import { PermissionGuard } from '../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../components/TableScrollWrapper';
import '../../styles/integrations.css';

export default function ApiKeysPage() {
  const { data: res, isLoading } = useGetApiKeysQuery();
  const { data: scopesRes } = useGetApiKeyScopesQuery();
  const [createApiKey, { isLoading: isCreating }] = useCreateApiKeyMutation();
  const [deleteApiKey] = useDeleteApiKeyMutation();
  const [revokeApiKey] = useRevokeApiKeyMutation();
  const confirmDialog = useConfirm();

  const [showCreate, setShowCreate] = useState(false);
  const [createSubmitted, setCreateSubmitted] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [createForm, setCreateForm] = useState({ name: '', scopes: [] as string[], rateLimitRpm: 100, expiresAt: '' });

  const apiKeys = res?.data || [];
  const allScopes = scopesRes?.data || [];

  const toggleScope = (scope: string) => {
    setCreateForm(f => ({
      ...f,
      scopes: f.scopes.includes(scope) ? f.scopes.filter(s => s !== scope) : [...f.scopes, scope],
    }));
  };

  const handleCreate = async () => {
    setCreateSubmitted(true);
    const trimmedName = createForm.name.trim();
    if (!trimmedName || createForm.scopes.length === 0) {
      return;
    }

    try {
      const result = await createApiKey({
        name: trimmedName,
        scopes: createForm.scopes,
        rateLimitRpm: Number(createForm.rateLimitRpm) || 100,
        expiresAt: createForm.expiresAt || null,
      }).unwrap();

      const generatedKey = result?.data?.key || result?.key;
      setNewKey(generatedKey);
      setShowCreate(false);
      setCreateSubmitted(false);
      setCreateForm({ name: '', scopes: [], rateLimitRpm: 100, expiresAt: '' });
      toast.success('API key generated successfully');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> }; message?: string };
      toast.error(_errObj.data?.message || _errObj.message || 'Failed to create API key');
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast.success('API key copied to clipboard');
  };

  return (
    <div className="page-content">
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Key size={22} />
          </div>
          <div>
            <h1>API Keys</h1>
            <p>{apiKeys.length} total</p>
          </div>
        </div>
        <PermissionGuard permission="developer-api-keys.write">
          <button className="btn btn-primary" onClick={() => { setShowCreate(true); setCreateSubmitted(false); }}><Plus size={14} /> New</button>
        </PermissionGuard>
      </div>

      {isLoading ? (
        <div className="module-skeleton-grid">
          {[1,2,3].map(i => <div key={i} className="skeleton-card" style={{height:80}} />)}
        </div>
      ) : apiKeys.length === 0 ? (
        <div className="mall-empty-state">
          <Key size={48} strokeWidth={1} />
          <h3>No API Keys</h3>
          <p>Create an API key for programmatic access to the PMS API</p>
        </div>
      ) : (
        <div className="intg-table-wrap">
          <TableScrollWrapper>
            <table className="intg-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Key Prefix</th>
                  <th>Scopes</th>
                  <th>Rate Limit</th>
                  <th>Status</th>
                  <th>Last Used</th>
                  <th>Created</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {apiKeys.map((ak: any) => (
                  <tr key={ak.id} className={!ak.isActive ? 'intg-row-revoked' : ''}>
                    <td><strong>{ak.name}</strong></td>
                    <td><code className="intg-key-prefix">{ak.keyPrefix}•••</code></td>
                    <td>
                      <div className="intg-events-wrap">
                        {ak.scopes.slice(0, 2).map((s: string) => (
                          <span key={s} className="intg-event-badge">{s}</span>
                        ))}
                        {ak.scopes.length > 2 && <span className="intg-event-badge more">+{ak.scopes.length - 2}</span>}
                      </div>
                    </td>
                    <td>{ak.rateLimitRpm} rpm</td>
                    <td>
                      {ak.isActive ? (
                        <span className="intg-wh-status active">● Active</span>
                      ) : (
                        <span className="intg-wh-status inactive">○ Revoked</span>
                      )}
                    </td>
                    <td className="intg-date-cell">{ak.lastUsedAt ? new Date(ak.lastUsedAt).toLocaleDateString() : '—'}</td>
                    <td className="intg-date-cell">{new Date(ak.createdAt).toLocaleDateString()}</td>
                    <td>
                      <PermissionGuard permission="developer-api-keys.write">
                        <div className="intg-row-actions">
                          {ak.isActive && (
                            <button
                              className="intg-action-btn-sm"
                              onClick={async () => {
                                if (await confirmDialog('Revoke this key? It will immediately stop working.', { danger: true, confirmText: 'Revoke' })) {
                                  try {
                                    await revokeApiKey(ak.id).unwrap();
                                    toast.success('API key revoked');
                                  } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> }; message?: string };
                                    toast.error(_errObj.data?.message || _errObj.message || 'Failed to revoke API key');
                                  }
                                }
                              }}
                              title="Revoke"
                            >
                              <ShieldOff size={13} />
                            </button>
                          )}
                          <button
                            className="intg-action-btn-sm danger"
                            onClick={async () => {
                              if (await confirmDialog('Delete this key permanently?', { danger: true, confirmText: 'Delete' })) {
                                try {
                                  await deleteApiKey(ak.id).unwrap();
                                  toast.success('API key deleted');
                                } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> }; message?: string };
                                  toast.error(_errObj.data?.message || _errObj.message || 'Failed to delete API key');
                                }
                              }
                            }}
                            title="Delete"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </PermissionGuard>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScrollWrapper>
        </div>
      )}

      {/* Create Modal */}
      {showCreate && createPortal(
        <div className="mall-modal-overlay">
          <div className="mall-modal" onClick={e => e.stopPropagation()}>
            <div className="mall-modal-header">
              <h3>Create API Key</h3>
              <button className="mall-modal-close" onClick={() => { if (!isCreating) { setShowCreate(false); setCreateSubmitted(false); } }}>✕</button>
            </div>
            <div className="mall-modal-body">
              <div className="mall-form-grid">
                <label style={{ gridColumn: '1 / -1' }}>
                  <span>Key Name *</span>
                  <input
                    value={createForm.name}
                    className={createSubmitted && !createForm.name.trim() ? 'mall-input-error' : ''}
                    onChange={e => setCreateForm({ ...createForm, name: e.target.value })}
                    placeholder="e.g. My Integration Key"
                    disabled={isCreating}
                  />
                  {createSubmitted && !createForm.name.trim() && <span className="mall-error-text">Key name is required</span>}
                </label>
                <label>
                  <span>Rate Limit (rpm)</span>
                  <input
                    type="number"
                    value={createForm.rateLimitRpm}
                    onChange={e => setCreateForm({ ...createForm, rateLimitRpm: Number(e.target.value) })}
                    disabled={isCreating}
                  />
                </label>
                <label>
                  <span>Expires At (optional)</span>
                  <input
                    type="date"
                    value={createForm.expiresAt}
                    onChange={e => setCreateForm({ ...createForm, expiresAt: e.target.value })}
                    disabled={isCreating}
                  />
                </label>
              </div>
              <div className="intg-events-section">
                <h4 style={{ fontSize: '0.85rem', fontWeight: 600, margin: '16px 0 10px', color: 'var(--text-primary)' }}>
                  Scopes * ({createForm.scopes.length} selected)
                </h4>
                <div className={`intg-scopes-grid ${createSubmitted && createForm.scopes.length === 0 ? 'mall-input-error' : ''}`} style={{ borderRadius: 8 }}>
                  {allScopes.map((scope: string) => (
                    <label key={scope} className="intg-event-check">
                      <input
                        type="checkbox"
                        checked={createForm.scopes.includes(scope)}
                        onChange={() => toggleScope(scope)}
                        disabled={isCreating}
                      />
                      <span className="intg-scope-name">{scope}</span>
                    </label>
                  ))}
                </div>
                {createSubmitted && createForm.scopes.length === 0 && <span className="mall-error-text">Select at least one scope</span>}
              </div>
            </div>
            <div className="mall-modal-footer">
              <button className="btn btn-ghost" onClick={() => { setShowCreate(false); setCreateSubmitted(false); }} disabled={isCreating}>Cancel</button>
              <button
                className="btn btn-primary"
                onClick={handleCreate}
                disabled={isCreating}
                style={{ display: 'flex', alignItems: 'center', gap: 6 }}
              >
                {isCreating ? <Loader2 size={14} className="spin" /> : <Key size={14} />}
                <span>{isCreating ? 'Generating Key...' : 'Generate Key'}</span>
              </button>
            </div>
          </div>
        </div>
      , document.body)}

      {/* Key Reveal Modal */}
      {newKey && createPortal(
        <div className="mall-modal-overlay">
          <div className="mall-modal mall-modal-sm" onClick={e => e.stopPropagation()}>
            <div className="mall-modal-header">
              <h3>Your API Key</h3>
              <button className="mall-modal-close" onClick={() => setNewKey(null)}>✕</button>
            </div>
            <div className="mall-modal-body">
              <div className="intg-secret-reveal">
                <p style={{ color: 'var(--warning)', fontWeight: 600, marginBottom: 12 }}>
                  ⚠️ This key will only be shown once. Store it securely.
                </p>
                <div className="intg-secret-box">
                  <code style={{ fontSize: '0.72rem', wordBreak: 'break-all' }}>{newKey}</code>
                  <button onClick={() => copyToClipboard(newKey)} className="intg-copy-btn"><Copy size={14} /> Copy</button>
                </div>
              </div>
            </div>
            <div className="mall-modal-footer">
              <button className="btn btn-primary" onClick={() => setNewKey(null)}>Done</button>
            </div>
          </div>
        </div>
      , document.body)}
    </div>
  );
}

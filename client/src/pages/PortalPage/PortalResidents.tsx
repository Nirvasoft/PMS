import { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import {
  useGetPortalResidentsQuery,
  useAddPortalResidentMutation,
  useUpdatePortalResidentMutation,
  useRemovePortalResidentMutation,
  useInviteResidentToPortalMutation,
  useGetPortalDashboardQuery,
} from '../../store/api/portalApi';
import type { PortalResidentFull } from '../../store/api/portalApi';
import { TableSkeletonRows } from '../../components/common/SkeletonLoaders';
import { SearchInput } from '../../components/common/SearchInput';
import { TableScrollWrapper } from '../admin/BillingPage/components/TableScrollWrapper';
import toast from 'react-hot-toast';
import { useConfirm } from '../../components/DialogProvider';
import { Users, X, Edit2, Trash2, Send } from 'lucide-react';
import '../admin/BillingPage/BillingPage.css';

const TYPE_LABELS: Record<string, string> = {
  primary_tenant: 'Primary Tenant',
  family_member: 'Family Member',
  occupant: 'Occupant',
  domestic_helper: 'Domestic Helper',
};

const REL_LABELS: Record<string, string> = {
  spouse: 'Spouse',
  child: 'Child',
  parent: 'Parent',
  sibling: 'Sibling',
  employee: 'Employee',
};

function formatName(firstName?: string | null, lastName?: string | null): string {
  const f = (firstName || '').trim();
  const l = (lastName || '').trim();
  if (f && l && /^\d+$/.test(f)) return l;
  return [f, l].filter(Boolean).join(' ') || 'Resident';
}

export default function PortalResidents() {
  const navigate = useNavigate();
  const { data: residents, isFetching } = useGetPortalResidentsQuery();
  const { data: dashboard } = useGetPortalDashboardQuery();
  const [addResident, { isLoading: adding }] = useAddPortalResidentMutation();
  const [updateResident] = useUpdatePortalResidentMutation();
  const [removeResident] = useRemovePortalResidentMutation();
  const [inviteResident, { isLoading: inviting }] = useInviteResidentToPortalMutation();
  const confirmDialog = useConfirm();

  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [inviteTarget, setInviteTarget] = useState<{ id: string; name: string; email: string } | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    residentType: 'family_member',
    relationship: '',
    mobile: '',
    email: '',
    vehiclePlate: '',
    dateOfBirth: '',
    moveInDate: '',
    notes: '',
  });

  const isPrimaryTenant = dashboard?.resident?.residentType === 'primary_tenant';

  const filteredResidents = useMemo(() => {
    const raw = residents ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((r) => {
      const hay = `${r.firstName} ${r.lastName} ${r.email || ''} ${r.mobile || ''} ${r.residentType} ${r.vehiclePlate || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [residents, search]);

  const resetForm = () => {
    setForm({
      firstName: '',
      lastName: '',
      residentType: 'family_member',
      relationship: '',
      mobile: '',
      email: '',
      vehiclePlate: '',
      dateOfBirth: '',
      moveInDate: '',
      notes: '',
    });
    setEditingId(null);
    setSubmitted(false);
    setShowForm(false);
  };

  const handleEdit = (r: PortalResidentFull) => {
    setForm({
      firstName: r.firstName,
      lastName: r.lastName,
      residentType: r.residentType,
      relationship: r.relationship || '',
      mobile: r.mobile || '',
      email: r.email || '',
      vehiclePlate: r.vehiclePlate || '',
      dateOfBirth: r.dateOfBirth?.split('T')[0] || '',
      moveInDate: r.moveInDate?.split('T')[0] || '',
      notes: r.notes || '',
    });
    setEditingId(r.id);
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!form.firstName.trim() || !form.lastName.trim()) return;
    const payload = {
      ...form,
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      relationship: form.relationship || undefined,
      mobile: form.mobile || undefined,
      email: form.email || undefined,
      vehiclePlate: form.vehiclePlate || undefined,
      dateOfBirth: form.dateOfBirth || undefined,
      moveInDate: form.moveInDate || undefined,
      notes: form.notes || undefined,
    };

    try {
      if (editingId) {
        await updateResident({ id: editingId, ...payload }).unwrap();
        toast.success('Resident updated');
      } else {
        await addResident(payload).unwrap();
        toast.success('Resident added');
      }
      resetForm();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to save resident');
    }
  };

  const handleRemove = async (id: string, name: string) => {
    if (!(await confirmDialog(`Remove ${name} from your unit?`, { danger: true, confirmText: 'Remove' }))) return;
    try {
      await removeResident(id).unwrap();
      toast.success('Resident removed');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to remove resident');
    }
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteTarget || !inviteTarget.email.trim()) return;
    try {
      const result = await inviteResident({
        residentId: inviteTarget.id,
        email: inviteTarget.email.trim(),
      }).unwrap();
      toast.success(`Invitation sent to ${result.email} (expires in 72h)`);
      setInviteTarget(null);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to send invitation');
    }
  };

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Users size={22} />
          </div>
          <div>
            <h1>Residents</h1>
            <p>{filteredResidents.length} total</p>
          </div>
        </div>
        <div className="pms-action-bar">
          {isPrimaryTenant && (
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={() => setShowForm(true)}
              id="portal-add-resident-btn"
            >
              New
            </button>
          )}
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/portal')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="billing-filters">
        <div className="billing-filters-left">
          <SearchInput
            id="portal-residents-search"
            value={search}
            onChange={setSearch}
          />
        </div>
      </div>

      {/* Standard PMS Table */}
      <div className="billing-table-wrap" id="portal-resident-list">
        <TableScrollWrapper>
          <table className="billing-table portal-mobile-cards">
            <thead>
              <tr>
                <th style={{ minWidth: 180 }}>Name</th>
                <th style={{ width: 145 }}>Type</th>
                <th style={{ width: 120 }}>Relationship</th>
                <th style={{ width: 140 }}>Mobile</th>
                <th style={{ minWidth: 180 }}>Email</th>
                <th style={{ width: 115 }}>Move-In</th>
                <th className="text-center" style={{ width: 110 }}>Portal</th>
                <th className="text-right" style={{ width: 165 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {isFetching && filteredResidents.length === 0 ? (
                <TableSkeletonRows columns={8} />
              ) : filteredResidents.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <div className="billing-empty">No residents registered.</div>
                  </td>
                </tr>
              ) : (
                filteredResidents.map((r) => {
                  const fullName = formatName(r.firstName, r.lastName);
                  return (
                    <tr key={r.id}>
                      <td className="pmc-primary">
                        <div className="cell-primary">{fullName}</div>
                        {r.vehiclePlate && (
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Plate: {r.vehiclePlate}</div>
                        )}
                      </td>
                      <td data-label="Type">{TYPE_LABELS[r.residentType] || r.residentType}</td>
                      <td data-label="Relationship">{r.relationship ? (REL_LABELS[r.relationship] || r.relationship) : <span className="text-muted">—</span>}</td>
                      <td data-label="Mobile">{r.mobile || <span className="text-muted">—</span>}</td>
                      <td data-label="Email">{r.email || <span className="text-muted">—</span>}</td>
                      <td data-label="Move-In">
                        <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                          {r.moveInDate ? format(new Date(r.moveInDate), 'dd MMM yyyy') : '—'}
                        </div>
                      </td>
                      <td className="text-center pmc-status">
                        <span className={`inv-status inv-status--${r.hasPortalAccess ? 'paid' : 'draft'}`}>
                          {r.hasPortalAccess ? 'Active' : 'None'}
                        </span>
                      </td>
                      <td className="text-right pmc-actions">
                        {isPrimaryTenant && r.residentType !== 'primary_tenant' ? (
                          <div className="portal-row-actions">
                            {!r.hasPortalAccess && (
                              <button
                                type="button"
                                className="pms-act-btn pms-act-btn--primary"
                                style={{ height: 26, padding: '0 8px', fontSize: '0.74rem' }}
                                onClick={() => setInviteTarget({ id: r.id, name: fullName, email: r.email || '' })}
                                disabled={inviting}
                                id={`invite-resident-${r.id}`}
                              >
                                <Send size={11} /> Invite
                              </button>
                            )}
                            <button
                              type="button"
                              className="pms-act-btn pms-act-btn--outline"
                              style={{ height: 26, padding: '0 8px', fontSize: '0.74rem' }}
                              onClick={() => handleEdit(r)}
                              title="Edit"
                            >
                              <Edit2 size={12} />
                            </button>
                            <button
                              type="button"
                              className="pms-act-btn pms-act-btn--danger"
                              style={{ height: 26, padding: '0 8px', fontSize: '0.74rem' }}
                              onClick={() => handleRemove(r.id, fullName)}
                              title="Remove"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>

      {/* Add / Edit Resident Modal */}
      {showForm && createPortal(
        <div className="portal-inv-overlay" onClick={resetForm}>
          <div
            className="portal-inv-modal"
            id="portal-resident-form"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <Users size={18} />
                </div>
                <div>
                  <div className="portal-inv-modal-title-row">
                    <h2>{editingId ? 'Edit Resident' : 'Add Resident'}</h2>
                  </div>
                  <p className="portal-inv-modal-sub">Manage household members registered to your unit</p>
                </div>
              </div>
              <button type="button" className="portal-inv-modal-close" onClick={resetForm} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSubmit} noValidate>
              <div className="portal-inv-modal-body">
                <div className="portal-modal-row">
                  <div className="portal-modal-field">
                    <label>First Name <span style={{ color: '#ef4444' }}>*</span></label>
                    <input
                      value={form.firstName}
                      onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                      autoFocus
                    />
                    {submitted && !form.firstName.trim() && (
                      <span style={{ fontSize: '0.74rem', color: '#f87171' }}>First name is required</span>
                    )}
                  </div>
                  <div className="portal-modal-field">
                    <label>Last Name <span style={{ color: '#ef4444' }}>*</span></label>
                    <input
                      value={form.lastName}
                      onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                    />
                    {submitted && !form.lastName.trim() && (
                      <span style={{ fontSize: '0.74rem', color: '#f87171' }}>Last name is required</span>
                    )}
                  </div>
                </div>

                <div className="portal-modal-row">
                  <div className="portal-modal-field">
                    <label>Type</label>
                    <select
                      value={form.residentType}
                      onChange={(e) => setForm({ ...form, residentType: e.target.value })}
                    >
                      <option value="family_member">Family Member</option>
                      <option value="occupant">Occupant</option>
                      <option value="domestic_helper">Domestic Helper</option>
                    </select>
                  </div>
                  <div className="portal-modal-field">
                    <label>Relationship</label>
                    <select
                      value={form.relationship}
                      onChange={(e) => setForm({ ...form, relationship: e.target.value })}
                    >
                      <option value="">— Select —</option>
                      <option value="spouse">Spouse</option>
                      <option value="child">Child</option>
                      <option value="parent">Parent</option>
                      <option value="sibling">Sibling</option>
                      <option value="employee">Employee</option>
                    </select>
                  </div>
                </div>

                <div className="portal-modal-row">
                  <div className="portal-modal-field">
                    <label>Mobile</label>
                    <input
                      value={form.mobile}
                      onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                      placeholder="Phone number"
                    />
                  </div>
                  <div className="portal-modal-field">
                    <label>Email</label>
                    <input
                      type="email"
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      placeholder="email@example.com"
                    />
                  </div>
                </div>

                <div className="portal-modal-row">
                  <div className="portal-modal-field">
                    <label>Date of Birth</label>
                    <input
                      type="date"
                      value={form.dateOfBirth}
                      onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                    />
                  </div>
                  <div className="portal-modal-field">
                    <label>Vehicle Plate</label>
                    <input
                      value={form.vehiclePlate}
                      onChange={(e) => setForm({ ...form, vehiclePlate: e.target.value })}
                      placeholder="Optional"
                    />
                  </div>
                </div>

                <div className="portal-modal-field">
                  <label>Notes</label>
                  <textarea
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    rows={2}
                  />
                </div>
              </div>

              <div className="portal-inv-modal-foot">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={resetForm}>
                  Cancel
                </button>
                <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={adding}>
                  {adding ? 'Saving…' : editingId ? 'Save Changes' : 'Add Resident'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body,
      )}

      {/* Invite to Portal Modal (replaces window.prompt) */}
      {inviteTarget && createPortal(
        <div className="portal-inv-overlay" onClick={() => setInviteTarget(null)}>
          <div className="portal-inv-modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <Send size={18} />
                </div>
                <div>
                  <div className="portal-inv-modal-title-row">
                    <h2>Invite to Portal</h2>
                  </div>
                  <p className="portal-inv-modal-sub">{inviteTarget.name}</p>
                </div>
              </div>
              <button type="button" className="portal-inv-modal-close" onClick={() => setInviteTarget(null)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSendInvite}>
              <div className="portal-inv-modal-body">
                <div className="portal-modal-field">
                  <label>Email Address <span style={{ color: '#ef4444' }}>*</span></label>
                  <input
                    type="email"
                    required
                    value={inviteTarget.email}
                    onChange={(e) => setInviteTarget({ ...inviteTarget, email: e.target.value })}
                    placeholder="resident@example.com"
                    autoFocus
                  />
                </div>
              </div>
              <div className="portal-inv-modal-foot">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setInviteTarget(null)}>
                  Cancel
                </button>
                <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={inviting || !inviteTarget.email.trim()}>
                  {inviting ? 'Sending…' : 'Send Invitation'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

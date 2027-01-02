import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCreateLeadMutation } from '../../../store/api/crmApi';
import { useGetUsersQuery } from '../../../store/api/usersApi';
import { useGetUnitTypesQuery } from '../../../store/api/unitsApi';
import { Target } from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { format } from 'date-fns';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import './CRMPage.css';
import './CreateLeadPage.css';

export default function CreateLeadPage() {
  const navigate = useNavigate();
  const selectedPropertyId = useSelectedPropertyId();
  const [createLead, { isLoading }] = useCreateLeadMutation();
  const { data: usersData } = useGetUsersQuery({ page: '1', limit: '200' });
  const users = usersData?.data || [];
  const { data: unitTypesData } = useGetUnitTypesQuery();
  const unitTypes = unitTypesData?.data || [];

  const [form, setForm] = useState({
    lastName: '', email: '', phone: '',
    source: 'website', priority: 'medium', assignedTo: '',
    budgetMin: '', budgetMax: '', unitTypePreference: '', leaseTermMonths: '',
  });

  const [loi, setLoi] = useState({
    // Applicant Information
    applicantDate: format(new Date(), 'yyyy-MM-dd'), shopName: '', address: '',
    businessType: '', doorType: '', productPlan: '',
  });

  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const isNameMissing = hasAttemptedSubmit && !form.lastName.trim();

  const set = (key: string, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
  };
  const setLoiField = (key: string, value: string) => {
    setLoi((l) => ({ ...l, [key]: value }));
  };

  const handleSubmit = async () => {
    setHasAttemptedSubmit(true);
    if (!form.lastName.trim()) { toast.error('Please fill in all required fields'); return; }
    if ((form.budgetMin && Number(form.budgetMin) < 0) || (form.budgetMax && Number(form.budgetMax) < 0)) {
      toast.error('Budget cannot be negative');
      return;
    }
    const MAX_BUDGET = 9999999999999.99;
    if ((form.budgetMin && Number(form.budgetMin) > MAX_BUDGET) || (form.budgetMax && Number(form.budgetMax) > MAX_BUDGET)) {
      toast.error('Budget exceeds maximum allowed value');
      return;
    }
    if (form.budgetMin && form.budgetMax && Number(form.budgetMin) > Number(form.budgetMax)) {
      toast.error('Budget Min cannot be greater than Budget Max');
      return;
    }
    try {
      const body: Record<string, unknown> = {
        propertyId: selectedPropertyId || undefined,
        lastName: form.lastName,
        email: form.email ? form.email.trim().toLowerCase() : undefined,
        phone: form.phone || undefined,
        source: form.source || undefined,
        priority: form.priority,
        assignedTo: form.assignedTo || undefined,
        unitTypePreference: form.unitTypePreference || undefined,
        budgetMin: form.budgetMin ? Number(form.budgetMin) : undefined,
        budgetMax: form.budgetMax ? Number(form.budgetMax) : undefined,
        leaseTermMonths: form.leaseTermMonths ? Number(form.leaseTermMonths) : undefined,
        address: loi.address.trim() || undefined,
        applicantDate: loi.applicantDate || undefined,
        shopName: loi.shopName.trim() || undefined,
        businessType: loi.businessType || undefined,
        doorType: loi.doorType || undefined,
        productPlan: loi.productPlan || undefined,
      };
      const result = await createLead(body).unwrap();
      toast.success('Lead created');
      navigate(`/admin/crm/leads/${result.data.id}`);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to create lead');
    }
  };

  return (
    <div className="create-lead-page">
      {/* Top Action Bar — exact List⇄New alignment with LeadPipelinePage */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Target size={22} />
          </div>
          <div>
            <h1>New Lead</h1>
            <p>Create a new lead in the pipeline</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="crm-leads.write">
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleSubmit} disabled={isLoading}>
              {isLoading ? 'Saving…' : 'Save'}
            </button>
          </PermissionGuard>
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/admin/crm/leads')}>
            Close
          </button>
        </div>
      </div>

      {/* Framed Body Card */}
      <div className="ud-body cl-body-card">
        <div className="cl-top-grid">
          <div className="ud-card cl-card">
            <h4>Contact Information</h4>
            <div className="ud-edit-grid">
              <Field
                label="Name *"
                value={form.lastName}
                onChange={(v) => set('lastName', v)}
                placeholder="Full name"
                error={isNameMissing ? 'Name is required' : undefined}
              />
              <Field label="Email" value={form.email} onChange={(v) => set('email', v.toLowerCase())} type="email" placeholder="name@email.com" />
              <Field label="Phone" value={form.phone} onChange={(v) => set('phone', v.replace(/\D/g, ''))} type="tel" placeholder="09xxxxxxxxx" />
              <Field label="Address" value={loi.address} onChange={(v) => setLoiField('address', v)} placeholder="Street address" />
            </div>
          </div>

          <div className="ud-card cl-card">
            <h4>Pipeline Details</h4>
            <div className="ud-edit-grid">
              <SelectField label="Source" value={form.source} onChange={(v) => set('source', v)}
                options={[['website', 'Website'], ['walk_in', 'Walk-in'], ['referral', 'Referral'], ['agent', 'Agent'], ['portal', 'Portal']]} />
              <SelectField label="Priority" value={form.priority} onChange={(v) => set('priority', v)}
                options={[['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]} />
              <SelectField label="Assign To" span={2} value={form.assignedTo} onChange={(v) => set('assignedTo', v)}
                options={[['', 'Unassigned'], ...users.map((u: any) => [u.id, u.email] as [string, string])]} />
            </div>
          </div>
        </div>

        <div className="ud-card cl-card">
          <h4>Requirements</h4>
          <div className="cl-grid-3">
            <SelectField label="Unit Type Preference" value={form.unitTypePreference} onChange={(v) => set('unitTypePreference', v)}
              options={[['', 'Select…'], ...[...unitTypes].sort((a, b) => a.name.localeCompare(b.name)).map((t) => [t.code, t.name] as [string, string])]} />
            <Field label="Lease Term (Months)" value={form.leaseTermMonths} onChange={(v) => set('leaseTermMonths', v)} type="number" min={0} placeholder="12" />
            <Field label="Applicant Date" value={loi.applicantDate} onChange={(v) => setLoiField('applicantDate', v)} type="date" />

            <Field label="Budget Min" value={form.budgetMin} onChange={(v) => set('budgetMin', v)} type="number" min={0} placeholder="0" />
            <Field label="Budget Max" value={form.budgetMax} onChange={(v) => set('budgetMax', v)} type="number" min={0} placeholder="5000" />
            <Field label="Shop Name" value={loi.shopName} onChange={(v) => setLoiField('shopName', v)} placeholder="Shop or brand name" />

            <SelectField label="Business Type" value={loi.businessType} onChange={(v) => setLoiField('businessType', v)}
              options={[
                ['', 'Select…'],
                ['fashion', 'Fashion'],
                ['shoes', 'Shoes'],
                ['bags', 'Bags'],
                ['cosmetics', 'Cosmetics'],
                ['accessories', 'Accessories'],
                ['jewellery', 'Jewellery'],
                ['inner_wear', 'Inner Wear'],
                ['specility', 'Specility'],
                ['kids', 'Kids'],
                ['sport', 'Sport'],
                ['it_mobile_electronics', 'IT/Mobile/Electronics'],
                ['life_style', 'Life Style'],
                ['furniture_home_decoration', 'Furniture and Home Decoration'],
                ['food', 'Food'],
                ['edutainment', 'Edutainment'],
                ['health_and_wellness', 'Health and Wellness'],
                ['services', 'Services'],
              ]} />
            <SelectField label="Door Type" value={loi.doorType} onChange={(v) => setLoiField('doorType', v)}
              options={[['', 'Select…'], ['glass_door', 'Glass Door'], ['other', 'Other'], ['roller_shutter', 'Roller Shutter']]} />
            <SelectField label="Product Plan" value={loi.productPlan} onChange={(v) => setLoiField('productPlan', v)}
              options={[['', 'Select…'], ['100_300', '100-300 Sq.ft'], ['300_500', '300-500 Sq.ft'], ['500_700', '500-700 Sq.ft'], ['700_above', '700 Sq.ft & Above']]} />
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({ label, value, onChange, type = 'text', span, placeholder, min, error }: {
  label: string; value: string; onChange: (v: string) => void;
  type?: string; span?: number; placeholder?: string; min?: number; error?: string;
}) {
  return (
    <div className="ud-ov-field" style={{ gridColumn: span ? `span ${span}` : undefined }}>
      <label>{label}</label>
      <input
        type={type}
        value={value}
        min={min}
        onChange={(e) => {
          const v = e.target.value;
          if (min !== undefined && v !== '' && Number(v) < min) return;
          onChange(v);
        }}
        placeholder={placeholder}
        autoCapitalize={type === 'email' ? 'none' : undefined}
        autoCorrect={type === 'email' ? 'off' : undefined}
        spellCheck={type === 'email' ? false : undefined}
        style={type === 'email' ? { textTransform: 'lowercase' } : undefined}
        className={`ud-ov-input${error ? ' cl-input-error' : ''}`}
      />
      {error && <span className="cl-error-text">{error}</span>}
    </div>
  );
}

function SelectField({ label, value, onChange, options, span, disabled, error }: {
  label: string; value: string; onChange: (v: string) => void;
  options: [string, string][]; span?: number; disabled?: boolean; error?: string;
}) {
  return (
    <div className="ud-ov-field" style={{ gridColumn: span ? `span ${span}` : undefined }}>
      <label>{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className={`ud-ov-input${error ? ' cl-input-error' : ''}`}
      >
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {error && <span className="cl-error-text">{error}</span>}
    </div>
  );
}

import { useNavigate } from 'react-router-dom';
import { useGetPenaltyConfigsQuery, useGetTaxConfigsQuery, useGetChargeTypesQuery } from '../../../store/api/billingApi';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import { Settings, ArrowRight } from 'lucide-react';
import './BillingPage.css';

export default function BillingSettingsPage() {
  const navigate = useNavigate();
  const selectedPropertyId = useSelectedPropertyId();
  const { data: penaltyData } = useGetPenaltyConfigsQuery(
    selectedPropertyId ? { propertyId: selectedPropertyId } : undefined,
    { skip: !selectedPropertyId },
  );
  const { data: taxData } = useGetTaxConfigsQuery();
  const { data: chargeTypesData } = useGetChargeTypesQuery(
    selectedPropertyId ? { propertyId: selectedPropertyId } : undefined,
  );

  const penaltyCount = penaltyData?.data?.length || 0;
  const taxCount = taxData?.data?.length || 0;
  const chargeTypeCount = chargeTypesData?.data?.length || 0;

  const sections = [
    {
      title: 'Penalty Configuration',
      description: 'Set up late payment penalties including grace periods, fixed or percentage-based fees, and compound interest options.',
      path: '/admin/billing/penalty-configs',
      count: penaltyCount,
      countLabel: penaltyCount === 1 ? 'active config' : 'active configs',
    },
    {
      title: 'Tax Configuration',
      description: 'Manage GST, VAT, and other tax rates. Assign rates to specific charge types with effective date ranges.',
      path: '/admin/billing/tax-configs',
      count: taxCount,
      countLabel: taxCount === 1 ? 'tax rule' : 'tax rules',
    },
    {
      title: 'Charge Types',
      description: 'Define and manage charge type categories used across billing, invoicing, and lease schedules.',
      path: '/admin/billing/charge-types',
      count: chargeTypeCount,
      countLabel: chargeTypeCount === 1 ? 'charge type' : 'charge types',
    },
  ];

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Settings size={22} />
          </div>
          <div>
            <h1>Billing Settings</h1>
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/dashboard')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Full-Height Standard Frame */}
      <section className="bs-settings-frame">
        <div className="billing-settings-grid">
          {sections.map(section => (
            <div
              key={section.path}
              className="billing-setting-card"
              onClick={() => navigate(section.path)}
            >
              <div className="bsc-card-body">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <h3 className="bsc-card-title" style={{ margin: 0 }}>{section.title}</h3>
                  {section.count > 0 && (
                    <span className="bsc-card-count-pill">
                      {section.count} {section.countLabel}
                    </span>
                  )}
                </div>
                <p className="bsc-card-desc">{section.description}</p>
              </div>

              <div className="bsc-card-footer">
                <span>Configure</span>
                <ArrowRight size={15} className="bsc-card-arrow" />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

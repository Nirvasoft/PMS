import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  useGetLeadsQuery,
  type LeadListItem,
} from '../../../store/api/crmApi';
import { Plus, Target, ShieldOff, ChevronLeft, ChevronRight } from 'lucide-react';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import './CRMPage.css';

const STAGE_META: Record<string, { label: string; color: string }> = {
  new:                { label: 'New',               color: '#3b82f6' },
  contacted:          { label: 'Contacted',         color: '#8b5cf6' },
  viewing_scheduled:  { label: 'Viewing Scheduled', color: '#f59e0b' },
  viewed:             { label: 'Viewed',            color: '#06b6d4' },
  offer_sent:         { label: 'Offer Sent',        color: '#ec4899' },
  negotiating:        { label: 'Negotiating',       color: '#f97316' },
  lease_signed:       { label: 'Lease Signed',      color: '#10b981' },
};

const LEAD_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'stage',
    label: 'Stage',
    options: Object.entries(STAGE_META).map(([value, m]) => ({ value, label: m.label })),
  },
  {
    key: 'priority',
    label: 'Priority',
    options: [
      { value: 'high', label: 'High' },
      { value: 'medium', label: 'Medium' },
      { value: 'low', label: 'Low' },
    ],
  },
];

const leadDisplayName = (lead: LeadListItem) =>
  [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim() || lead.companyName || 'Unknown';

export default function LeadPipelinePage() {
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [sortState, setSortState] = useState<SortState<'leadNumber' | 'leaseNumber' | 'name' | 'createdAt'> | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const debouncedSearch = useDebouncedValue(search, 300);

  const handleToggleSort = (field: 'leadNumber' | 'leaseNumber' | 'name' | 'createdAt') => {
    setSortState((prev) => cycleSortState(prev, field));
    setPage(1);
  };

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, stageFilter, priorityFilter]);

  const selectedPropertyId = useSelectedPropertyId();
  const { data: leadsData, isFetching } = useGetLeadsQuery(
    {
      propertyId: selectedPropertyId,
      search: debouncedSearch || undefined,
      stage: stageFilter || undefined,
      priority: priorityFilter || undefined,
      page,
      limit: pageSize,
      ...(sortState ? { sort: sortState.field, order: sortState.order } : {}),
    },
    { skip: !selectedPropertyId },
  );

  const leads = leadsData?.data || [];
  const meta = leadsData?.meta;
  const hasFilters = !!search || !!stageFilter || !!priorityFilter;

  return (
    <div className="crm-pipeline-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div
            className="page-icon-lg"
            style={{
              width: 46,
              height: 46,
              borderRadius: 12,
              background: 'rgba(16, 185, 129, 0.15)',
              color: 'var(--accent)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Target size={22} />
          </div>
          <div>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Lead Pipeline</h1>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '2px 0 0' }}>
              {meta ? `${meta.total} total` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}
            </p>
          </div>
        </div>
        <PermissionGuard permission="crm-leads.write">
          <button className="btn-primary" onClick={() => navigate('/admin/crm/leads/new')}><Plus size={14} /> New</button>
        </PermissionGuard>
      </div>

      {/* Search & Filters */}
      <div className="pipeline-toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
        />
        <AddFilterBar
          fields={LEAD_FILTER_FIELDS}
          values={{
            stage: stageFilter,
            priority: priorityFilter,
          }}
          onChange={(key, value) => {
            if (key === 'stage') setStageFilter(value);
            else if (key === 'priority') setPriorityFilter(value);
          }}
          onClearAll={() => {
            setStageFilter('');
            setPriorityFilter('');
          }}
        />
      </div>

      {/* Table */}
      <div className="lead-table-wrap">
        <TableScrollWrapper className="tenant-table-scroll">
          <div className="lead-table-inner">
            <div className="lead-table-header">
              <span aria-sort={getAriaSort(sortState?.field === 'leadNumber' ? sortState.order : null)}>
                <SortHeaderButton
                  label="Lead Number"
                  order={sortState?.field === 'leadNumber' ? sortState.order : null}
                  onClick={() => handleToggleSort('leadNumber')}
                />
              </span>
              <span aria-sort={getAriaSort(sortState?.field === 'leaseNumber' ? sortState.order : null)}>
                <SortHeaderButton
                  label="Lease Number"
                  order={sortState?.field === 'leaseNumber' ? sortState.order : null}
                  onClick={() => handleToggleSort('leaseNumber')}
                />
              </span>
              <span aria-sort={getAriaSort(sortState?.field === 'name' ? sortState.order : null)}>
                <SortHeaderButton
                  label="Name"
                  order={sortState?.field === 'name' ? sortState.order : null}
                  onClick={() => handleToggleSort('name')}
                />
              </span>
              <span aria-sort={getAriaSort(sortState?.field === 'createdAt' ? sortState.order : null)}>
                <SortHeaderButton
                  label="Date"
                  order={sortState?.field === 'createdAt' ? sortState.order : null}
                  onClick={() => handleToggleSort('createdAt')}
                  kind="date"
                />
              </span>
              <span>Stage</span>
              <span>Priority</span>
            </div>

            {isFetching && leads.length === 0 ? (
              <TableSkeleton columns={6} rows={6} showHeader={false} style={{ border: 'none', borderRadius: 0 }} />
            ) : leads.length === 0 ? (
              <div className="table-empty">
                <Target size={40} />
                <p>No leads found{hasFilters ? ' — try clearing filters' : ''}</p>
              </div>
            ) : (
              leads.map((lead) => {
                const stageMeta = STAGE_META[lead.stage];
                return (
                  <div key={lead.id} className="lead-row">
                    <span>
                      {lead.leadNumber ? (
                        <Link to={`/admin/crm/leads/${lead.id}`} className="user-name-link">
                          {lead.leadNumber}
                        </Link>
                      ) : (
                        '–'
                      )}
                    </span>
                    <span>
                      {lead.convertedLease?.leaseNumber || '–'}
                    </span>
                    <span className="lc-name">
                      {leadDisplayName(lead)}
                      {lead.isBlacklisted && <span className="blacklist-chip"><ShieldOff size={9} /> Blacklisted</span>}
                    </span>
                    <span>{new Date(lead.createdAt).toLocaleDateString()}</span>
                    <span>
                      <span className="stage-chip" style={{ background: `${stageMeta?.color || '#666'}18`, color: stageMeta?.color || '#666' }}>
                        {stageMeta?.label || lead.stage}
                      </span>
                    </span>
                    <span><span className={`priority-chip ${lead.priority}`}>{lead.priority}</span></span>
                  </div>
                );
              })
            )}
          </div>
        </TableScrollWrapper>

        {meta && meta.total > 25 && (
          <div className="lead-pagination billing-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, meta.total)} of {meta.total}</span>
            </div>

            <div className="page-btns">
              <button
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
                title="Previous page"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="page-num-display">
                Page {meta.page} of {Math.max(meta.totalPages, 1)}
              </span>
              <button
                disabled={page >= meta.totalPages}
                onClick={() => setPage((p) => p + 1)}
                title="Next page"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


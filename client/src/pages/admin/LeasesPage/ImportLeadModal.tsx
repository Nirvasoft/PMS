import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useGetLeadsQuery, type LeadListItem } from '../../../store/api/crmApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { Search, ChevronLeft, ChevronRight, X } from 'lucide-react';

// Exclude early, closed, lost, duplicate, and blacklisted leads (matches server leadsService.convert)
const EXCLUDED_STAGES = new Set(['new', 'contacted', 'lease_signed', 'lost', 'duplicate']);

const STAGE_META: Record<string, { label: string; color: string }> = {
  viewing_scheduled: { label: 'Viewing Scheduled', color: '#f59e0b' },
  viewed:            { label: 'Viewed',            color: '#06b6d4' },
  offer_sent:        { label: 'Offer Sent',        color: '#ec4899' },
  negotiating:       { label: 'Negotiating',       color: '#f97316' },
};

const PRIORITY_COLOR: Record<string, string> = {
  high:   '#ef4444',
  medium: '#f59e0b',
  low:    '#10b981',
};

const leadName = (lead: LeadListItem) =>
  [lead.firstName, lead.lastName].filter(Boolean).join(' ') ||
  lead.companyName ||
  '—';

const LEADS_PER_PAGE = 10;

interface Props {
  onClose: () => void;
}

export default function ImportLeadModal({ onClose }: Props) {
  const navigate = useNavigate();
  const activePropertyFilter = useSelectedPropertyFilter();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  // Reset page when search or active property changes
  useEffect(() => { setPage(1); }, [debouncedSearch, activePropertyFilter]);

  const { data, isLoading, isFetching } = useGetLeadsQuery({
    propertyId: activePropertyFilter || undefined,
    search: debouncedSearch || undefined,
    page: 1,
    limit: 100,
  });

  const allLeads = data?.data || [];
  const eligible = allLeads.filter(l => !EXCLUDED_STAGES.has(l.stage) && !l.isBlacklisted);
  const totalPages = Math.max(1, Math.ceil(eligible.length / LEADS_PER_PAGE));
  const paginatedLeads = eligible.slice((page - 1) * LEADS_PER_PAGE, page * LEADS_PER_PAGE);

  const handleSelect = (lead: LeadListItem) => {
    const params = new URLSearchParams();
    params.set('leadId', lead.id);
    const targetPropertyId = activePropertyFilter || lead.property?.id;
    if (targetPropertyId) {
      params.set('propertyId', targetPropertyId);
    }
    navigate(`/admin/leases/new?${params.toString()}`);
    onClose();
  };

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box il-modal-box" onClick={e => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>Import Lead</h2>
            <p>Select an eligible lead from the pipeline to prefill the new lease</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        {/* Search */}
        <div className="il-search-wrap">
          <Search size={14} className="il-search-icon" />
          <input
            className="il-search-input"
            type="text"
            placeholder="Search by name, email or lead number…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            autoFocus
          />
          {search && (
            <button type="button" className="il-search-clear" onClick={() => setSearch('')} aria-label="Clear search">
              <X size={13} />
            </button>
          )}
        </div>

        {/* Table */}
        <div className="il-table-wrap">
          <div className="il-table-head">
            <span>Date</span>
            <span>Lead No.</span>
            <span>Name</span>
            <span>Stage</span>
            <span>Priority</span>
          </div>

          <div className={`il-table-body ${isFetching && !isLoading ? 'il-fetching' : ''}`}>
            {isLoading ? (
              <div className="il-state">
                <div className="il-lp" /><div className="il-lp" /><div className="il-lp" />
              </div>
            ) : paginatedLeads.length === 0 ? (
              <div className="il-state il-empty">
                No eligible leads found
                {search && <span> — try clearing your search</span>}
              </div>
            ) : paginatedLeads.map(lead => {
              const stageMeta = STAGE_META[lead.stage];
              return (
                <div key={lead.id} className="il-row" onClick={() => handleSelect(lead)}>
                  <span className="il-cell il-date">
                    {new Date(lead.createdAt).toLocaleDateString()}
                  </span>
                  <span className="il-cell il-mono">{lead.leadNumber || '—'}</span>
                  <span className="il-cell il-name">{leadName(lead)}</span>
                  <span className="il-cell">
                    {stageMeta ? (
                      <span
                        className="il-stage-chip"
                        style={{
                          background: `${stageMeta.color}1a`,
                          color: stageMeta.color,
                          borderColor: `${stageMeta.color}40`,
                        }}
                      >
                        {stageMeta.label}
                      </span>
                    ) : (
                      <span className="il-dim">{lead.stage}</span>
                    )}
                  </span>
                  <span className="il-cell">
                    <span
                      className="il-priority-chip"
                      style={{ color: PRIORITY_COLOR[lead.priority] || '#94a3b8' }}
                    >
                      {lead.priority}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="ud-modal-footer il-footer">
          <div className="il-footer-right">
            {totalPages > 1 && (
              <div className="il-pagination">
                <button type="button" disabled={page === 1} onClick={() => setPage(p => p - 1)}>
                  <ChevronLeft size={14} />
                </button>
                <span>{page} / {totalPages}</span>
                <button type="button" disabled={page === totalPages} onClick={() => setPage(p => p + 1)}>
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
            <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

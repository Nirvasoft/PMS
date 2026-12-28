import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  X,
  LayoutDashboard,
  Receipt,
  Wrench,
  FileText,
  Store,
  UserPlus,
  CalendarDays,
  Megaphone,
  Truck,
  Users,
  User,
  FileCheck,
  ArrowRight,
} from 'lucide-react';
import {
  useGetPortalDashboardQuery,
  useGetPortalInvoicesQuery,
  useGetPortalMaintenanceTicketsQuery,
  useGetPortalLeaseQuery,
} from '../../store/api/portalApi';

type SearchFilter = 'all' | 'pages' | 'invoices' | 'maintenance' | 'lease';

interface SearchResultItem {
  id: string;
  category: Exclude<SearchFilter, 'all'>;
  title: string;
  subtitle: string;
  badge?: string;
  to: string;
  icon: React.ReactNode;
}

const PORTAL_PAGES: Array<{
  title: string;
  subtitle: string;
  to: string;
  keywords: string;
  icon: React.ReactNode;
  featureFlag?: 'showMaintenance' | 'showShop' | 'showVisitors' | 'showBookings' | 'showCommunity' | 'showMoveRequests' | 'showResidents' | 'showKyc';
}> = [
  { title: 'Dashboard', subtitle: 'Overview, balance & lease summary', to: '/portal', keywords: 'home overview summary balance', icon: <LayoutDashboard size={15} /> },
  { title: 'Invoices & Payments', subtitle: 'View invoices, PDFs & payment history', to: '/portal/invoices', keywords: 'bill billing receipt pay pdf due', icon: <Receipt size={15} /> },
  { title: 'Maintenance', subtitle: 'Submit & track maintenance requests', to: '/portal/maintenance', keywords: 'repair ticket issue fix support', icon: <Wrench size={15} />, featureFlag: 'showMaintenance' },
  { title: 'My Lease', subtitle: 'Lease contract, terms & documents', to: '/portal/lease', keywords: 'contract rent deposit unit agreement', icon: <FileText size={15} /> },
  { title: 'My Shop', subtitle: 'Shopping directory profile & QR code', to: '/portal/shop', keywords: 'shop store brand directory qr map', icon: <Store size={15} />, featureFlag: 'showShop' },
  { title: 'Visitors', subtitle: 'Pre-register guests & visitor passes', to: '/portal/visitors', keywords: 'guest pass qr entry', icon: <UserPlus size={15} />, featureFlag: 'showVisitors' },
  { title: 'Facility Bookings', subtitle: 'Reserve amenities & common areas', to: '/portal/bookings', keywords: 'amenity gym pool room reserve', icon: <CalendarDays size={15} />, featureFlag: 'showBookings' },
  { title: 'Community', subtitle: 'Announcements, notices & events', to: '/portal/community', keywords: 'news notice announcement board', icon: <Megaphone size={15} />, featureFlag: 'showCommunity' },
  { title: 'Move Requests', subtitle: 'Move-in / move-out schedules', to: '/portal/move-requests', keywords: 'moving elevator lorry', icon: <Truck size={15} />, featureFlag: 'showMoveRequests' },
  { title: 'Residents', subtitle: 'Household members & co-residents', to: '/portal/residents', keywords: 'family member occupant', icon: <Users size={15} />, featureFlag: 'showResidents' },
  { title: 'My Profile', subtitle: 'Contact info & phone notifications', to: '/portal/profile', keywords: 'account phone push notification settings', icon: <User size={15} /> },
  { title: 'KYC Documents', subtitle: 'ID & verification documents', to: '/portal/kyc', keywords: 'nrc passport id verification', icon: <FileCheck size={15} />, featureFlag: 'showKyc' },
];

const FILTER_OPTIONS: Array<{ key: SearchFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'pages', label: 'Pages' },
  { key: 'invoices', label: 'Invoices' },
  { key: 'maintenance', label: 'Maintenance' },
  { key: 'lease', label: 'Lease' },
];

export default function PortalSearchModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SearchFilter>('all');

  const { data: dashboard } = useGetPortalDashboardQuery(undefined, { skip: !open });
  const branding = dashboard?.branding;
  const showMaintenance = branding?.showMaintenance !== false;

  const { data: invoicesRes, isFetching: loadingInvoices } = useGetPortalInvoicesQuery(
    { limit: 50 },
    { skip: !open },
  );
  const { data: tickets = [], isFetching: loadingTickets } = useGetPortalMaintenanceTicketsQuery(
    undefined,
    { skip: !open || !showMaintenance },
  );
  const { data: lease } = useGetPortalLeaseQuery(undefined, { skip: !open });

  useEffect(() => {
    if (open) {
      setQuery('');
      setFilter('all');
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const results = useMemo<SearchResultItem[]>(() => {
    const q = query.trim().toLowerCase();
    const items: SearchResultItem[] = [];

    if (filter === 'all' || filter === 'pages') {
      for (const p of PORTAL_PAGES) {
        if (p.featureFlag && branding && branding[p.featureFlag] === false) continue;
        const hay = `${p.title} ${p.subtitle} ${p.keywords}`.toLowerCase();
        if (!q || hay.includes(q)) {
          items.push({
            id: `page-${p.to}`,
            category: 'pages',
            title: p.title,
            subtitle: p.subtitle,
            badge: 'Page',
            to: p.to,
            icon: p.icon,
          });
        }
      }
    }

    if (filter === 'all' || filter === 'invoices') {
      const invList = invoicesRes?.data ?? [];
      for (const inv of invList) {
        const hay = `${inv.invoiceNumber || ''} ${inv.status || ''} ${inv.currency || ''} ${inv.totalAmount ?? ''} ${inv.dueDate || ''}`.toLowerCase();
        if (!q || hay.includes(q)) {
          const amt = Number(inv.totalAmount ?? 0).toLocaleString();
          items.push({
            id: `inv-${inv.id}`,
            category: 'invoices',
            title: inv.invoiceNumber || 'Invoice',
            subtitle: `${inv.currency || 'MMK'} ${amt}${inv.dueDate ? ` · Due ${String(inv.dueDate).slice(0, 10)}` : ''}`,
            badge: inv.status || 'Invoice',
            to: '/portal/invoices',
            icon: <Receipt size={15} />,
          });
        }
      }
    }

    if (showMaintenance && (filter === 'all' || filter === 'maintenance')) {
      for (const t of tickets) {
        const hay = `${t.ticketNumber || ''} ${t.title || ''} ${t.status || ''} ${t.priority || ''} ${t.category?.name || ''}`.toLowerCase();
        if (!q || hay.includes(q)) {
          items.push({
            id: `mnt-${t.id}`,
            category: 'maintenance',
            title: t.title || t.ticketNumber || 'Maintenance Request',
            subtitle: `${t.ticketNumber || ''}${t.priority ? ` · ${t.priority}` : ''}`,
            badge: t.status || 'Ticket',
            to: '/portal/maintenance',
            icon: <Wrench size={15} />,
          });
        }
      }
    }

    if ((filter === 'all' || filter === 'lease') && lease) {
      const hay = `${lease.leaseNumber || ''} ${lease.unit?.unitNumber || ''} ${lease.property?.name || ''} ${lease.status || ''}`.toLowerCase();
      if (!q || hay.includes(q)) {
        items.push({
          id: `lease-${lease.id}`,
          category: 'lease',
          title: lease.leaseNumber || 'My Lease',
          subtitle: `${lease.property?.name || ''}${lease.unit?.unitNumber ? ` · Unit ${lease.unit.unitNumber}` : ''}`,
          badge: lease.status || 'Active',
          to: '/portal/lease',
          icon: <FileText size={15} />,
        });
      }
    }

    return items.slice(0, 30);
  }, [query, filter, invoicesRes, tickets, lease, branding, showMaintenance]);

  if (!open) return null;

  const handleSelect = (item: SearchResultItem) => {
    onClose();
    navigate(item.to);
  };

  return (
    <div
      className="portal-search-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Search Tenant Portal"
      onClick={onClose}
    >
      <div className="portal-search-modal" onClick={(e) => e.stopPropagation()}>
        {/* Search Input Header */}
        <div className="portal-search-head">
          <Search size={17} className="portal-search-head-icon" />
          <input
            ref={inputRef}
            type="text"
            className="portal-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search pages, invoices, maintenance, lease..."
          />
          {query && (
            <button
              type="button"
              className="portal-search-clear"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
          <button
            type="button"
            className="portal-search-close"
            onClick={onClose}
            aria-label="Close search"
          >
            <X size={16} />
          </button>
        </div>

        {/* Filter Chips */}
        <div className="portal-search-filters">
          <div className="portal-search-chips">
            {FILTER_OPTIONS.filter((opt) => opt.key !== 'maintenance' || showMaintenance).map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={`portal-search-chip${filter === opt.key ? ' active' : ''}`}
                onClick={() => setFilter(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Results List */}
        <div className="portal-search-body">
          {results.length === 0 ? (
            <div className="portal-search-empty">
              {loadingInvoices || loadingTickets ? 'Loading…' : 'No matching results found.'}
            </div>
          ) : (
            results.map((item) => (
              <button
                key={item.id}
                type="button"
                className="portal-search-item"
                onClick={() => handleSelect(item)}
              >
                <span className="portal-search-item-icon">{item.icon}</span>
                <span className="portal-search-item-text">
                  <span className="portal-search-item-title">{item.title}</span>
                  {item.subtitle && (
                    <span className="portal-search-item-sub">{item.subtitle}</span>
                  )}
                </span>
                {item.badge && (
                  <span className="portal-search-item-badge">{item.badge}</span>
                )}
                <ArrowRight size={14} className="portal-search-item-arrow" />
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

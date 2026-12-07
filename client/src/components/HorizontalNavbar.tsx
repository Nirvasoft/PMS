import { useState, useRef, useEffect, useMemo, type ReactNode } from 'react';
import { NavLink, useLocation, Link } from 'react-router-dom';
import { Building2, Home, ChevronDown, ChevronRight, Menu, X } from 'lucide-react';
import { ALL_PROPERTIES } from '../hooks/useSelectedPropertyId';
import { useVisibleNavGroups, isNavItemActive, hubPath } from './navConfig';
import './HorizontalNavbar.css';

interface PropertyOption {
  id: string;
  name: string;
}

interface HorizontalNavbarProps {
  properties: PropertyOption[];
  currentPropertyValue: string;
  currentPropertyLabel: string;
  hideAllPropertiesOption: boolean;
  onSelectProperty: (value: string) => void;
  rightSlot: ReactNode;
}

export default function HorizontalNavbar({
  properties,
  currentPropertyValue,
  currentPropertyLabel,
  hideAllPropertiesOption,
  onSelectProperty,
  rightSlot,
}: HorizontalNavbarProps) {
  const location = useLocation();
  const visibleGroups = useVisibleNavGroups();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileExpandedGroup, setMobileExpandedGroup] = useState<string | null>(null);
  const [mobileExpandedSub, setMobileExpandedSub] = useState<string | null>(null);
  const navRef = useRef<HTMLElement>(null);

  // Which top group / sub-group owns the current page (hub page itself or any of its screens)
  const { activeGroupId, activeSubGroupId } = useMemo(() => {
    for (const group of visibleGroups) {
      if (group.to) {
        if (location.pathname === group.to) return { activeGroupId: group.id, activeSubGroupId: null };
        continue;
      }
      if (location.pathname === hubPath(group.id)) return { activeGroupId: group.id, activeSubGroupId: null };
      for (const sg of group.subGroups ?? []) {
        if (sg.items.some((item) => isNavItemActive(item, location.pathname))) {
          return { activeGroupId: group.id, activeSubGroupId: sg.id };
        }
      }
    }
    return { activeGroupId: null, activeSubGroupId: null };
  }, [visibleGroups, location.pathname]);

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  // Close mobile drawer on outside click or Escape
  useEffect(() => {
    if (!mobileOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setMobileOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [mobileOpen]);

  const hasMultipleProperties = properties.length > 1;

  return (
    <header ref={navRef} className="hnav-header">
      {/* Row 1: Top Utility Bar (Brand + Property on Left | Search, AI, Bell, Avatar on Right) */}
      <div className="hnav-topbar">
        <div className="hnav-left">
          <Link to="/dashboard" className="hnav-brand" title="PMS">
            <Building2 size={21} className="hnav-brand-icon" />
            <span className="hnav-brand-text">PMS</span>
          </Link>

          {properties.length > 0 && (
            <div className="hnav-prop-wrap">
              {hasMultipleProperties ? (
                <select
                  aria-label="Active Property"
                  title={currentPropertyLabel}
                  value={currentPropertyValue}
                  onChange={(e) => onSelectProperty(e.target.value)}
                  className="hnav-prop-select"
                >
                  {!hideAllPropertiesOption && <option value={ALL_PROPERTIES}>All Properties</option>}
                  {properties.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              ) : (
                <div className="hnav-prop-static" title={currentPropertyLabel}>
                  <Home size={14} />
                  <span>{currentPropertyLabel}</span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="hnav-right">
          {rightSlot}
          <button
            type="button"
            className="hnav-mobile-toggle"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((prev) => !prev)}
          >
            {mobileOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
        </div>
      </div>

      {/* Row 2: Menu Bar — each item opens its Hub page (section titles + tile cards) */}
      <div className="hnav-menubar">
        <nav className="hnav-links" aria-label="Main navigation">
          {visibleGroups.map((group) => (
            <NavLink
              key={group.id}
              to={group.to ?? hubPath(group.id)}
              end
              className={`hnav-trigger${activeGroupId === group.id ? ' active' : ''}`}
            >
              <span>{group.label}</span>
            </NavLink>
          ))}
        </nav>
      </div>

      {/* Mobile / Tablet Slide-Down Accordion Drawer (Text-Only) */}
      {mobileOpen && (
        <div className="hnav-mobile-drawer" role="menu">
          {visibleGroups.map((group) => {
            if (group.to) {
              return (
                <NavLink
                  key={group.id}
                  to={group.to}
                  end
                  className={({ isActive }) => `hnav-mobile-link${isActive ? ' active' : ''}`}
                  onClick={() => setMobileOpen(false)}
                >
                  <span>{group.label}</span>
                </NavLink>
              );
            }
            const expanded = mobileExpandedGroup === group.id;
            return (
              <div key={group.id} className="hnav-mobile-group">
                <button
                  type="button"
                  className={`hnav-mobile-group-btn${activeGroupId === group.id ? ' active' : ''}`}
                  onClick={() => {
                    setMobileExpandedGroup((prev) => (prev === group.id ? null : group.id));
                    setMobileExpandedSub(null);
                  }}
                >
                  <span>{group.label}</span>
                  <ChevronDown size={15} className={`hnav-chevron${expanded ? ' open' : ''}`} />
                </button>
                {expanded && (
                  <div className="hnav-mobile-subgroups">
                    {(group.subGroups ?? []).map((sg) => {
                      const subExpanded = mobileExpandedSub === sg.id;
                      return (
                        <div key={sg.id} className="hnav-mobile-subgroup">
                          <button
                            type="button"
                            className={`hnav-mobile-subgroup-btn${activeSubGroupId === sg.id ? ' active' : ''}`}
                            onClick={() => setMobileExpandedSub((prev) => (prev === sg.id ? null : sg.id))}
                          >
                            <span>{sg.title}</span>
                            <ChevronRight size={14} className={`hnav-chevron${subExpanded ? ' open' : ''}`} />
                          </button>
                          {subExpanded && (
                            <div className="hnav-mobile-subitems">
                              {sg.items.map((item) => (
                                <NavLink
                                  key={item.to}
                                  to={item.to}
                                  end={item.end}
                                  className={`hnav-mobile-subitem${isNavItemActive(item, location.pathname) ? ' active' : ''}`}
                                  onClick={() => setMobileOpen(false)}
                                >
                                  {item.label}
                                </NavLink>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </header>
  );
}

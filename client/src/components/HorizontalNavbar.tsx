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

  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileExpandedGroup, setMobileExpandedGroup] = useState<string | null>(null);
  const [mobileExpandedSub, setMobileExpandedSub] = useState<string | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const openDropdown = (groupId: string) => {
    clearCloseTimer();
    setOpenGroupId(groupId);
  };

  const scheduleCloseDropdown = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpenGroupId(null);
      closeTimerRef.current = null;
    }, 120);
  };

  const toggleDropdown = (groupId: string) => {
    clearCloseTimer();
    setOpenGroupId((prev) => (prev === groupId ? null : groupId));
  };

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

  // Close dropdown & mobile drawer on route change
  useEffect(() => {
    clearCloseTimer();
    setOpenGroupId(null);
    setMobileOpen(false);
  }, [location.pathname]);

  // Cleanup hover close timer on unmount
  useEffect(() => () => clearCloseTimer(), []);

  // Close dropdown & mobile drawer on outside click or Escape
  useEffect(() => {
    if (!mobileOpen && !openGroupId) return;
    const handleOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setMobileOpen(false);
        setOpenGroupId(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
        setOpenGroupId(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [mobileOpen, openGroupId]);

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

      {/* Row 2: Menu Bar — Compact Grouped Dropdowns (Hover + Click) */}
      <div className="hnav-menubar">
        <nav className="hnav-links" aria-label="Main navigation">
          {visibleGroups.map((group, idx) => {
            if (group.to) {
              return (
                <NavLink
                  key={group.id}
                  to={group.to}
                  end
                  className={`hnav-trigger${activeGroupId === group.id ? ' active' : ''}`}
                  onMouseEnter={() => {
                    clearCloseTimer();
                    setOpenGroupId(null);
                  }}
                >
                  <span>{group.label}</span>
                </NavLink>
              );
            }

            const subGroups = group.subGroups ?? [];
            const isOpen = openGroupId === group.id;
            const colCount = Math.min(Math.max(subGroups.length, 1), 3);
            const alignRight = idx >= visibleGroups.length - 2 && colCount >= 2;

            return (
              <div
                key={group.id}
                className="hnav-dropdown-wrap"
                onMouseEnter={() => openDropdown(group.id)}
                onMouseLeave={scheduleCloseDropdown}
              >
                <button
                  type="button"
                  className={`hnav-trigger${activeGroupId === group.id ? ' active' : ''}${isOpen ? ' is-open' : ''}`}
                  aria-haspopup="true"
                  aria-expanded={isOpen}
                  onClick={() => toggleDropdown(group.id)}
                >
                  <span>{group.label}</span>
                  <ChevronDown size={13} className={`hnav-chevron${isOpen ? ' open' : ''}`} />
                </button>

                {isOpen && subGroups.length > 0 && (
                  <div
                    className={`hnav-dropdown-panel hnav-dd-cols-${colCount}${alignRight ? ' align-right' : ''}`}
                    role="menu"
                    onMouseEnter={clearCloseTimer}
                  >
                    {subGroups.map((sg) => {
                      const showSectionTitle = subGroups.length > 1 || sg.title.toLowerCase() !== group.label.toLowerCase();
                      return (
                        <div key={sg.id} className="hnav-dd-section">
                          {showSectionTitle && (
                            <div className="hnav-dd-section-title">{sg.title}</div>
                          )}
                          <div className="hnav-dd-items">
                            {sg.items.map((item) => (
                              <NavLink
                                key={item.to}
                                to={item.to}
                                end={item.end}
                                role="menuitem"
                                className={`hnav-dd-item${isNavItemActive(item, location.pathname) ? ' active' : ''}`}
                                onClick={() => setOpenGroupId(null)}
                              >
                                {item.label}
                              </NavLink>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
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

import { useState } from 'react';
import { Building2, ChevronRight, Plus, Pencil, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { Tower } from '../../../store/api/unitsApi';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';

interface TowerSidebarProps {
  propertyId: string;
  towers: Tower[];
  selectedTowerId: string | null;
  onSelect: (id: string | null) => void;
  onAddTower: () => void;
  onEditTower: (tower: Tower) => void;
}

const STORAGE_KEY = 'pms_tower_sidebar_collapsed';

const STATUS_COLORS: Record<string, string> = {
  available: '#2ecc71', occupied: '#2196F3', reserved: '#FF9800',
  maintenance: '#F44336', not_for_rent: '#9E9E9E',
};

export function TowerSidebar({
  towers, selectedTowerId, onSelect, onAddTower, onEditTower,
}: TowerSidebarProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggleCollapsed = () => {
    setCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
      } catch { /* ignore */ }
      return next;
    });
  };

  return (
    <div className={`tower-sidebar ${collapsed ? 'collapsed' : ''}`}>
      <div className="tower-sidebar-header">
        {!collapsed && <span className="tower-sidebar-title">Towers / Blocks</span>}
        <div className="tower-sidebar-actions">
          {!collapsed && (
            <PermissionGuard permission="unit.create">
              <button className="tower-add-btn" onClick={onAddTower} title="Add tower">
                <Plus size={12} />
              </button>
            </PermissionGuard>
          )}
          <button
            type="button"
            className="tower-add-btn"
            onClick={toggleCollapsed}
            title={collapsed ? 'Expand Towers / Blocks' : 'Collapse Towers / Blocks'}
            aria-label={collapsed ? 'Expand Towers / Blocks' : 'Collapse Towers / Blocks'}
          >
            {collapsed ? <PanelLeftOpen size={13} /> : <PanelLeftClose size={13} />}
          </button>
        </div>
      </div>

      <div className="tower-list">
        <button
          className={`tower-item ${!selectedTowerId ? 'active' : ''}`}
          onClick={() => onSelect(null)}
          title="All Towers / Blocks"
        >
          <Building2 size={14} />
          {!collapsed && <span>All</span>}
        </button>

        {towers.map((tower) => {
          const stats = tower.unitStats;
          const isSelected = selectedTowerId === tower.id;
          return (
            <div key={tower.id}>
              <div className="tower-item-wrap">
                <button
                  className={`tower-item ${isSelected ? 'active' : ''}`}
                  onClick={() => onSelect(tower.id)}
                  title={tower.code ? `${tower.name} (${tower.code})` : tower.name}
                >
                  {collapsed ? (
                    <span className="tower-collapsed-badge">
                      {(tower.code || tower.name).slice(0, 2).toUpperCase()}
                    </span>
                  ) : (
                    <>
                      <Building2 size={14} />
                      <div className="tower-item-info">
                        <span className="tower-item-name">{tower.name}</span>
                        {tower.code && <span className="tower-item-code">{tower.code}</span>}
                      </div>
                      {stats && (
                        <div className="tower-mini-bar">
                          {stats.available > 0 && <div style={{ flex: stats.available, background: STATUS_COLORS.available }} />}
                          {stats.occupied > 0 && <div style={{ flex: stats.occupied, background: STATUS_COLORS.occupied }} />}
                          {stats.reserved > 0 && <div style={{ flex: stats.reserved, background: STATUS_COLORS.reserved }} />}
                          {stats.maintenance > 0 && <div style={{ flex: stats.maintenance, background: STATUS_COLORS.maintenance }} />}
                        </div>
                      )}
                    </>
                  )}
                </button>
                {!collapsed && (
                  <PermissionGuard permission="unit.update">
                    <button
                      className="tower-edit-btn"
                      onClick={(e) => { e.stopPropagation(); onEditTower(tower); }}
                      title={`Edit ${tower.name}`}
                    >
                      <Pencil size={11} />
                    </button>
                  </PermissionGuard>
                )}
              </div>
              {!collapsed && isSelected && tower.sections.length > 0 && (
                <div className="tower-sections">
                  {tower.sections.map((s) => (
                    <div key={s.id} className="section-item"><ChevronRight size={10} />{s.name}</div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

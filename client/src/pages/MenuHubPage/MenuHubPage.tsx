import { Link, Navigate, useParams } from 'react-router-dom';
import { LayoutGrid } from 'lucide-react';
import { useVisibleNavGroups, useNavFlagsReady } from '../../components/navConfig';
import './MenuHubPage.css';

function HubSkeleton() {
  return (
    <div className="hub-page" aria-busy="true" aria-label="Loading menu">
      {[4, 6].map((count, s) => (
        <section key={s} className="hub-section">
          <span className="pms-skeleton-line hub-skel-title" />
          <div className="hub-tiles">
            {Array.from({ length: count }).map((_, i) => (
              <div key={i} className="hub-tile hub-tile--skeleton">
                <span className="pms-skeleton-line" style={{ width: '70%', height: 13 }} />
                <span className="pms-skeleton-line" style={{ width: 22, height: 22, borderRadius: 6 }} />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/**
 * Menu Hub — opened from a Horizontal Menu top item (e.g. /hub/billing-ar).
 * Shows each section of that group as a title + row of tile cards.
 * Only screens the user has permission for (and whose feature flag is on) are shown.
 */
export default function MenuHubPage() {
  const { groupId } = useParams<{ groupId: string }>();
  const groups = useVisibleNavGroups();
  const flagsReady = useNavFlagsReady();

  // Wait for company feature flags so disabled modules never flash in and out
  if (!flagsReady) return <HubSkeleton />;

  const group = groups.find((g) => g.id === groupId && !g.to);
  if (!group) return <Navigate to="/dashboard" replace />;

  return (
    <div className="hub-page">
      {(group.subGroups ?? []).map((sg) => (
        <section key={sg.id} className="hub-section" aria-labelledby={`hub-${sg.id}`}>
          <h2 id={`hub-${sg.id}`} className="hub-section-title">{sg.title}</h2>
          <div className="hub-tiles">
            {sg.items.map((item) => {
              const Icon = item.icon ?? LayoutGrid;
              return (
                <Link key={item.to} to={item.to} className="hub-tile">
                  <div className="hub-tile-text">
                    <span className="hub-tile-title">{item.label}</span>
                    {item.description && <span className="hub-tile-desc">{item.description}</span>}
                  </div>
                  <Icon size={22} strokeWidth={1.6} className="hub-tile-icon" aria-hidden="true" />
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

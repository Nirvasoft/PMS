import { useEffect } from 'react';
import { useLocation, matchPath } from 'react-router-dom';
import { useAppSelector, useAppDispatch } from '../store';
import { setSelectedProperty } from '../store/slices/propertiesSlice';
import { useGetMyPropertyScopeQuery } from '../store/api/propertiesApi';

/** Sentinel stored in Redux when the user explicitly picks "All Properties" in the sidebar. */
export const ALL_PROPERTIES = '__all__';

/**
 * Returns the currently selected propertyId.
 * Auto-selects the first property if none is selected.
 *
 * Uses the scope-only /properties/my-scope endpoint (not gated by properties.read) so this
 * stays correct for property-scoped users who lack admin access to the Properties module.
 *
 * Treats an explicit "All Properties" choice the same as unset (falls back to the first
 * property) — pages that need to support "All" as a real, unfiltered state should use
 * useSelectedPropertyFilter() instead.
 */
export function useSelectedPropertyId(): string {
  const dispatch = useAppDispatch();
  const userId = useAppSelector((s) => s.auth.user?.id ?? null);
  const rawSelected = useAppSelector((s) => s.properties.selectedPropertyId);
  const selectedPropertyId = rawSelected === ALL_PROPERTIES ? null : rawSelected;
  const { data: propertiesRes } = useGetMyPropertyScopeQuery(undefined, { skip: !userId });
  const properties = propertiesRes?.data || [];
  const hasValidSelected = Boolean(
    selectedPropertyId && properties.some((p) => p.id === selectedPropertyId),
  );

  useEffect(() => {
    if (properties.length === 0) return;
    // Auto-select the first accessible property when nothing is chosen yet, when a single-property
    // user still holds ALL_PROPERTIES, or when the stored ID is no longer in the user's scope
    // (e.g. after switching accounts or having a property removed/revoked).
    if (
      rawSelected === null ||
      (rawSelected === ALL_PROPERTIES && properties.length === 1) ||
      (rawSelected !== ALL_PROPERTIES && !hasValidSelected)
    ) {
      dispatch(setSelectedProperty(properties[0].id));
    }
  }, [rawSelected, hasValidSelected, properties, dispatch]);

  if (properties.length > 0) {
    return hasValidSelected ? selectedPropertyId! : properties[0].id;
  }
  return selectedPropertyId || '';
}

/**
 * Like useSelectedPropertyId(), but returns '' when the user is on the Dashboard (/dashboard)
 * or Properties list (/admin/properties) and has explicitly picked "All Properties" in the sidebar.
 * On all other pages, "All Properties" is hidden from the Active Property dropdown and falls back
 * to the first property.
 */
export function useSelectedPropertyFilter(): string {
  const location = useLocation();
  const supportsAllProperties =
    !!matchPath('/dashboard', location.pathname) ||
    !!matchPath('/admin/properties', location.pathname);
  const rawSelected = useAppSelector((s) => s.properties.selectedPropertyId);
  const fallbackId = useSelectedPropertyId();
  return supportsAllProperties && rawSelected === ALL_PROPERTIES ? '' : fallbackId;
}

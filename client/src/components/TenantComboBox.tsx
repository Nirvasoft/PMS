import { TenantBrowser } from './common/TenantBrowser';

interface Props {
  id?: string;
  value: string;
  selectedLabel: string;
  onChange: (id: string, label: string) => void;
  /** Limit the list to tenants of this property. */
  propertyId?: string;
  /** Hide this tenant from the list (e.g. the other side of a merge). */
  excludeId?: string;
  placeholder?: string;
  /** Highlights the control in red (validation error). */
  invalid?: boolean;
}

/**
 * Tenant selector with GL Account Search style trigger and searchable Browse Modal
 * (Columns: Tenant ID, Name, Mobile, ID Number).
 */
export default function TenantComboBox({
  id,
  value,
  selectedLabel,
  onChange,
  propertyId,
  excludeId,
  placeholder = 'Select tenant…',
  invalid = false,
}: Props) {
  return (
    <TenantBrowser
      id={id}
      value={value}
      selectedLabel={selectedLabel}
      propertyId={propertyId}
      excludeId={excludeId}
      placeholder={placeholder}
      error={invalid}
      clearable
      emptyMessage={propertyId ? 'No tenants found for this property' : 'No tenants found'}
      onChange={(nextId, item) => {
        onChange(nextId, item?.name || '');
      }}
    />
  );
}

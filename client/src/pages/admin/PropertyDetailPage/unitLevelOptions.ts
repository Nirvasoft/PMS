/* ── P-Unit Level & C-Method options ────────────────────── */
export const UNIT_LEVEL_OPTIONS = ['Level A', 'Level B', 'Level C'] as const;

export const C_METHOD_OPTIONS = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'per_sqft', label: 'Per SqFt' },
] as const;

export function formatCMethod(value?: string | null): string {
  return value === 'per_sqft' ? 'Per SqFt' : 'Fixed';
}

export function formatUnitLevel(value?: string | null): string {
  const trimmed = (value ?? '').trim();
  return trimmed && trimmed !== '-' ? trimmed : '-';
}

import type { UnknownAction } from '@reduxjs/toolkit';

type TagInvalidator = (tags: readonly string[]) => UnknownAction;

const registry = new Map<string, TagInvalidator>();

/**
 * Register an RTK Query slice's `util.invalidateTags` action creator once during store setup.
 */
export function registerApiInvalidator(
  reducerPath: string,
  invalidateTags: TagInvalidator,
): void {
  registry.set(reducerPath, invalidateTags);
}

/**
 * Invalidate cache tags on another RTK Query slice by `reducerPath`, avoiding circular
 * ESM imports and Vite `INEFFECTIVE_DYNAMIC_IMPORT` bundle warnings.
 */
export function invalidateApiTags(
  dispatch: (action: UnknownAction) => unknown,
  reducerPath: string,
  tags: readonly string[],
): void {
  const creator = registry.get(reducerPath);
  if (creator) {
    dispatch(creator(tags));
  }
}

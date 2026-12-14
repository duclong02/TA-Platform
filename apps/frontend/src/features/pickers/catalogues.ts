'use client';
// The app-session caches behind the pickers (T-031):
// - INT-010.0 `listValueLists` + `listProvinces` (the step's `extraOperationIds`), loaded together
//   when a talent or application form opens;
// - INT-010.1 `listPositions`, loaded when a position picker opens.
// `listUsers` (the owner picker, INT-004.5) is NOT cached or preloaded here: it stays lazy, called
// only when the owner picker is opened (TC-133, TC-134 f).
import type { components } from '@tahub/contracts';
import { apiClient } from '@/shell/api/client';
import type { Sleep } from '@/shell/api/useApiQuery';
import { createSessionCache, useSessionCache } from './session-cache';

export type ValueLists = { status: ValueList; channel: ValueList };
export type ValueList = components['schemas']['ValueList'];
export type ValueListItem = components['schemas']['ValueListItem'];
export type Province = components['schemas']['Province'];
export type Position = components['schemas']['Position'];
export type PositionCatalogue = {
  items: Position[];
  levels: components['schemas']['CodeMeaning'][];
  departments: components['schemas']['CodeMeaning'][];
};

/** The contract's maximum page size: the seeded catalogue fits in one page. */
export const POSITIONS_PAGE_SIZE = 500;

export const valueListsCache = createSessionCache<ValueLists>(() =>
  apiClient().GET('/value-lists'),
);

export const provincesCache = createSessionCache<Province[]>(async () => {
  const { data, error, response } = await apiClient().GET('/provinces');
  return { data: data?.items, error, response };
});

export const positionsCache = createSessionCache<PositionCatalogue>(async () => {
  const first = await apiClient().GET('/positions', {
    params: { query: { page: 1, pageSize: POSITIONS_PAGE_SIZE } },
  });
  if (!first.data) return { error: first.error, response: first.response };
  const catalogue: PositionCatalogue = {
    items: [...first.data.items],
    levels: first.data.levels,
    departments: first.data.departments,
  };
  // More than one page only if the catalogue outgrows the maximum page size.
  for (let page = 2; catalogue.items.length < first.data.total; page++) {
    const next = await apiClient().GET('/positions', {
      params: { query: { page, pageSize: POSITIONS_PAGE_SIZE } },
    });
    if (!next.data) return { error: next.error, response: next.response };
    if (next.data.items.length === 0) break;
    catalogue.items.push(...next.data.items);
  }
  return { data: catalogue, response: first.response };
});

export const useValueLists = () => useSessionCache(valueListsCache);
export const useProvinces = () => useSessionCache(provincesCache);
export const usePositions = () => useSessionCache(positionsCache);

/** INT-010.0 as one step: a form that opens loads both of its operations. */
export function useFormCatalogues() {
  const valueLists = useValueLists();
  const provinces = useProvinces();
  return { valueLists, provinces };
}

/** Tests only: a fresh app session. */
export function resetCatalogues(options: { sleep?: Sleep } = {}) {
  valueListsCache.reset(options);
  provincesCache.reset(options);
  positionsCache.reset(options);
}

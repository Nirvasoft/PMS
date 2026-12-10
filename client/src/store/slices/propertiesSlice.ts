import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { clearAuth } from './authSlice';

interface PropertiesState {
  selectedPropertyId: string | null;
  activeTab: 'overview' | 'units' | 'leases' | 'finance' | 'documents' | 'settings';
  listView: 'grid' | 'list';
  listFilters: {
    search: string;
    status: string | null;
    propertyType: string | null;
    regionId: string | null;
  };
}

const SELECTED_PROPERTY_STORAGE_KEY = 'pms-selected-property';

function readStoredSelectedProperty(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(SELECTED_PROPERTY_STORAGE_KEY);
    return stored && stored.trim() ? stored : null;
  } catch {
    return null;
  }
}

function writeStoredSelectedProperty(propertyId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (propertyId) {
      window.localStorage.setItem(SELECTED_PROPERTY_STORAGE_KEY, propertyId);
    } else {
      window.localStorage.removeItem(SELECTED_PROPERTY_STORAGE_KEY);
    }
  } catch {
    /* ignore storage quota / privacy mode errors */
  }
}

const defaultListFilters: PropertiesState['listFilters'] = {
  search: '',
  status: null,
  propertyType: null,
  regionId: null,
};

const initialState: PropertiesState = {
  selectedPropertyId: readStoredSelectedProperty(),
  activeTab: 'overview',
  listView: 'grid',
  listFilters: defaultListFilters,
};

export const propertiesSlice = createSlice({
  name: 'properties',
  initialState,
  reducers: {
    setSelectedProperty: (state, action: PayloadAction<string | null>) => {
      state.selectedPropertyId = action.payload;
      writeStoredSelectedProperty(action.payload);
    },
    setActiveTab: (state, action: PayloadAction<PropertiesState['activeTab']>) => {
      state.activeTab = action.payload;
    },
    setListView: (state, action: PayloadAction<'grid' | 'list'>) => {
      state.listView = action.payload;
    },
    setListFilter: (state, action: PayloadAction<Partial<PropertiesState['listFilters']>>) => {
      state.listFilters = { ...state.listFilters, ...action.payload };
    },
    resetFilters: (state) => {
      state.listFilters = defaultListFilters;
    },
    resetPropertiesState: () => {
      writeStoredSelectedProperty(null);
      return {
        selectedPropertyId: null,
        activeTab: 'overview',
        listView: 'grid',
        listFilters: defaultListFilters,
      };
    },
  },
  extraReducers: (builder) => {
    builder.addCase(clearAuth, () => {
      writeStoredSelectedProperty(null);
      return {
        selectedPropertyId: null,
        activeTab: 'overview',
        listView: 'grid',
        listFilters: defaultListFilters,
      };
    });
  },
});

export const {
  setSelectedProperty,
  setActiveTab,
  setListView,
  setListFilter,
  resetFilters,
  resetPropertiesState,
} = propertiesSlice.actions;
export default propertiesSlice.reducer;

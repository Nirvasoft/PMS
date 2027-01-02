import { configureStore, type Middleware } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import { useDispatch, useSelector } from 'react-redux';
import type { TypedUseSelectorHook } from 'react-redux';
import authReducer, { clearAuth, setCredentials } from './slices/authSlice';
import themeReducer from './slices/themeSlice';
import dashboardReducer from './slices/dashboardSlice';
import propertiesReducer, { resetPropertiesState } from './slices/propertiesSlice';
import unitsReducer, { resetUnitsState } from './slices/unitsSlice';
import maintenanceReducer, { resetMaintenanceState } from './slices/maintenanceSlice';
import { authApi } from './api/authApi';
import { usersApi } from './api/usersApi';
import { organizationApi } from './api/organizationApi';
import { workflowApi } from './api/workflowApi';
import { notificationsApi } from './api/notificationsApi';
import { documentsApi } from './api/documentsApi';
import { dashboardApi } from './api/dashboardApi';
import { propertiesApi } from './api/propertiesApi';
import { unitsApi } from './api/unitsApi';
import { tenantsApi } from './api/tenantsApi';
import { leasesApi } from './api/leasesApi';
import { crmApi } from './api/crmApi';
import { parkingApi } from './api/parkingApi';
import { billingApi } from './api/billingApi';
import { arApi } from './api/arApi';
import { apApi } from './api/apApi';
import { glApi } from './api/glApi';
import { assetsApi } from './api/assetsApi';
import { bankingApi } from './api/bankingApi';
import { maintenanceApi } from './api/maintenanceApi';
import { pmApi } from './api/pmApi';
import { facilityApi } from './api/facilityApi';
import { inventoryApi } from './api/inventoryApi';
import { housekeepingApi } from './api/housekeepingApi';
import { securityApi } from './api/securityApi';
import { portalApi } from './api/portalApi';
import { visitorsApi } from './api/visitorsApi';
import { bookingsApi } from './api/bookingsApi';
import { communityApi } from './api/communityApi';
import { mallApi } from './api/mallApi';
import { condoApi } from './api/condoApi';
import { biApi } from './api/biApi';
import { integrationsApi } from './api/integrationsApi';
import { meterRecordsApi } from './api/meterRecordsApi';
import { generalImportApi } from './api/generalImportApi';
import { sequenceApi } from './api/sequenceApi';
import { aiApi } from './api/aiApi';
import { registerApiInvalidator } from './api/apiTagBridge';

// Every RTK Query slice, so its cache can be wiped on logout — otherwise a second user
// signing in on the same tab (no full page reload) sees the previous user's cached data,
// e.g. a property-scoped user briefly seeing an unscoped admin's cached property list.
export const apiSlices = [
  authApi, usersApi, organizationApi, workflowApi, notificationsApi, documentsApi,
  dashboardApi, propertiesApi, unitsApi, tenantsApi, leasesApi, crmApi, parkingApi,
  billingApi, arApi, apApi, glApi, assetsApi, bankingApi, maintenanceApi, pmApi,
  facilityApi, inventoryApi, housekeepingApi, securityApi, portalApi, visitorsApi,
  bookingsApi, communityApi, mallApi, condoApi, biApi, integrationsApi, meterRecordsApi, generalImportApi,
  sequenceApi, aiApi,
];

for (const slice of apiSlices) {
  registerApiInvalidator(slice.reducerPath, (tags) =>
    slice.util.invalidateTags(tags as never),
  );
}

const resetApiCachesOnLogout: Middleware = (storeApi) => (next) => (action) => {
  const prevUserId = (storeApi.getState() as { auth?: { user?: { id?: string } | null } })
    .auth?.user?.id ?? null;
  const result = next(action);
  if (clearAuth.match(action)) {
    for (const api of apiSlices) storeApi.dispatch(api.util.resetApiState());
  } else if (setCredentials.match(action)) {
    const nextUserId = action.payload.user?.id ?? null;
    if (prevUserId && nextUserId && prevUserId !== nextUserId) {
      storeApi.dispatch(resetPropertiesState());
      storeApi.dispatch(resetUnitsState());
      storeApi.dispatch(resetMaintenanceState());
      for (const api of apiSlices) storeApi.dispatch(api.util.resetApiState());
    }
  }
  return result;
};

export const store = configureStore({
  reducer: {
    auth: authReducer,
    theme: themeReducer,
    dashboard: dashboardReducer,
    properties: propertiesReducer,
    units: unitsReducer,
    maintenance: maintenanceReducer,
    [authApi.reducerPath]: authApi.reducer,
    [usersApi.reducerPath]: usersApi.reducer,
    [organizationApi.reducerPath]: organizationApi.reducer,
    [workflowApi.reducerPath]: workflowApi.reducer,
    [notificationsApi.reducerPath]: notificationsApi.reducer,
    [documentsApi.reducerPath]: documentsApi.reducer,
    [dashboardApi.reducerPath]: dashboardApi.reducer,
    [propertiesApi.reducerPath]: propertiesApi.reducer,
    [unitsApi.reducerPath]: unitsApi.reducer,
    [tenantsApi.reducerPath]: tenantsApi.reducer,
    [leasesApi.reducerPath]:  leasesApi.reducer,
    [crmApi.reducerPath]:     crmApi.reducer,
    [parkingApi.reducerPath]: parkingApi.reducer,
    [billingApi.reducerPath]: billingApi.reducer,
    [arApi.reducerPath]: arApi.reducer,
    [apApi.reducerPath]: apApi.reducer,
    [glApi.reducerPath]: glApi.reducer,
    [assetsApi.reducerPath]: assetsApi.reducer,
    [bankingApi.reducerPath]: bankingApi.reducer,
    [maintenanceApi.reducerPath]: maintenanceApi.reducer,
    [pmApi.reducerPath]: pmApi.reducer,
    [facilityApi.reducerPath]: facilityApi.reducer,
    [inventoryApi.reducerPath]: inventoryApi.reducer,
    [housekeepingApi.reducerPath]: housekeepingApi.reducer,
    [securityApi.reducerPath]: securityApi.reducer,
    [portalApi.reducerPath]: portalApi.reducer,
    [visitorsApi.reducerPath]: visitorsApi.reducer,
    [bookingsApi.reducerPath]: bookingsApi.reducer,
    [communityApi.reducerPath]: communityApi.reducer,
    [mallApi.reducerPath]: mallApi.reducer,
    [condoApi.reducerPath]: condoApi.reducer,
    [biApi.reducerPath]: biApi.reducer,
    [integrationsApi.reducerPath]: integrationsApi.reducer,
    [meterRecordsApi.reducerPath]: meterRecordsApi.reducer,
    [generalImportApi.reducerPath]: generalImportApi.reducer,
    [sequenceApi.reducerPath]: sequenceApi.reducer,
    [aiApi.reducerPath]: aiApi.reducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware().concat(
      authApi.middleware, usersApi.middleware, organizationApi.middleware,
      workflowApi.middleware, notificationsApi.middleware, documentsApi.middleware,
      dashboardApi.middleware, propertiesApi.middleware, unitsApi.middleware, tenantsApi.middleware, leasesApi.middleware,
      crmApi.middleware,
      parkingApi.middleware,
      billingApi.middleware,
      arApi.middleware,
      apApi.middleware,
      glApi.middleware,
      assetsApi.middleware,
      bankingApi.middleware,
      maintenanceApi.middleware,
      pmApi.middleware,
      facilityApi.middleware,
      inventoryApi.middleware,
      housekeepingApi.middleware,
      securityApi.middleware,
      portalApi.middleware,
      visitorsApi.middleware,
      bookingsApi.middleware,
      communityApi.middleware,
      mallApi.middleware,
      condoApi.middleware,
      biApi.middleware,
      integrationsApi.middleware,
      meterRecordsApi.middleware,
      generalImportApi.middleware,
      sequenceApi.middleware,
      aiApi.middleware,
      resetApiCachesOnLogout,
    ),
});

// Enables refetchOnFocus / refetchOnReconnect for any query hook that opts in.
setupListeners(store.dispatch);

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

export const useAppDispatch: () => AppDispatch = useDispatch;
export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector;

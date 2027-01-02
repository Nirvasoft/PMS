import { useState, useEffect, useRef, useCallback, type ReactNode } from 'react';
import { useAppDispatch } from '../../../store';
import { closeDrawer } from '../../../store/slices/unitsSlice';
import {
  useGetUnitQuery, useUpdateUnitMutation, useUpdateUnitStatusMutation,
  useAddMeterMutation, useDeleteMeterMutation, useUpdateMeterMutation,
  useSetAmenitiesMutation, useUploadFloorPlanMutation, useDeleteFloorPlanMutation, useGetUnitTypesQuery,
  useGetUnitChargesQuery, useAddUnitChargeMutation, useUpdateUnitChargeMutation, useDeleteUnitChargeMutation,
} from '../../../store/api/unitsApi';
import { useGetMeterSetupsQuery, useGetChargeTypesQuery, useGetBillingSchedulesQuery, useGetCurrencyRatesQuery } from '../../../store/api/billingApi';
import { useGetFloorSetupsQuery, useGetPropertyQuery, useGetRentalRateSetupsQuery } from '../../../store/api/propertiesApi';
import { useGetLeaseQuery } from '../../../store/api/leasesApi';
import { mallApi } from '../../../store/api/mallApi';
import { CATEGORIES as METER_CATEGORIES, METER_TYPES } from '../BillingPage/MeterSetupPage';
import { ZONE_OPTIONS } from './zoneOptions';
import { UNIT_LEVEL_OPTIONS, formatUnitLevel, formatCMethod } from './unitLevelOptions';
import {
  X,
  Zap,
  Droplets,
  Wind,
  Activity,
  Thermometer,
  Plus,
  Trash2,
  Pencil,
  Upload,
  FileImage,
  ExternalLink,
  CalendarDays,
  AlertCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import {
  evictUnitPhotoCache,
  isUnitPhotoImage,
  preloadUnitPhoto,
  resolveUnitAssetHref,
  syncUploadedUnitPhotoCache,
  validateUnitPhotoFile,
} from '../../../utils/unitPhotoCache';
import { CachedUnitPhoto } from '../../../components/common/CachedUnitPhoto';
import { ChargeTypeBrowser } from '../../../components/common/ChargeTypeBrowser';
import { formatCompactAmount } from '../../../utils/formatCurrency';
import './UnitDetailDrawer.css';
import { formatLocalIsoDate } from '../../../utils/formatDate';

const STATUS_COLORS: Record<string, string> = {
  available: '#2ecc71', occupied: '#2196F3', reserved: '#FF9800',
  maintenance: '#F44336', not_for_rent: '#9E9E9E',
};

const STATUS_TRANSITIONS: Record<string, string[]> = {
  available:    ['reserved', 'maintenance', 'not_for_rent'],
  reserved:     ['available', 'occupied'],
  occupied:     ['available', 'maintenance'],
  maintenance:  ['available', 'not_for_rent'],
  not_for_rent: ['available', 'maintenance'],
};

const METER_ICONS: Record<string, ReactNode> = {
  electricity: <Zap size={14} />,
  water:       <Droplets size={14} />,
  gas:         <Wind size={14} />,
  chilled_water: <Thermometer size={14} />,
};

const AMENITY_OPTIONS = [
  'balcony', 'bathtub', 'built_in_wardrobe', 'storage_room', 'private_garden',
  'study_room', 'maid_room', 'utility_room', 'jacuzzi', 'private_pool',
];

const SQM_TO_SQFT = 10.7639;
const DIRECTION_OPTIONS = ['north', 'south', 'east', 'west', 'northeast', 'northwest', 'southeast', 'southwest', 'corner'];
const FURNISHING_OPTIONS = ['unfurnished', 'partially_furnished', 'fully_furnished'];
const OWNERSHIP_OPTIONS = ['leasehold', 'freehold', 'strata', 'company', 'individual'];

type DrawerTab = 'info' | 'meters' | 'charges' | 'floor_plan' | 'leases' | 'history';

export function UnitDetailDrawer({ propertyId, unitId }: { propertyId: string; unitId: string }) {
  const dispatch = useAppDispatch();
  const [activeTab, setActiveTab] = useState<DrawerTab>('info');
  const [historyFilter, setHistoryFilter] = useState<'status' | 'meter' | 'charge' | 'new_meter'>('status');
  const [historyFromDate, setHistoryFromDate] = useState('');
  const [historyToDate, setHistoryToDate] = useState('');
  const [historyMeterCategory, setHistoryMeterCategory] = useState('all');
  const [editing, setEditing] = useState(false);
  const [statusModal, setStatusModal] = useState(false);
  const [newStatus, setNewStatus] = useState('');
  const [statusReason, setStatusReason] = useState('');
  const [estimatedCompletion, setEstimatedCompletion] = useState('');
  const [confirmLeaseTermination, setConfirmLeaseTermination] = useState(false);
  const [addingMeter, setAddingMeter] = useState(false);
  const [meterForm, setMeterForm] = useState({
    meterType: '', meterSerialNo: '', meterProvider: '',
    isSmartMeter: false, location: '', installedAt: '', smartMeterId: '',
  });
  const [meterFormErrors, setMeterFormErrors] = useState<Record<string, string>>({});
  const [editingMeterId, setEditingMeterId] = useState<string | null>(null);
  const [meterEditForm, setMeterEditForm] = useState<Record<string, any>>({});
  const [meterEditFormErrors, setMeterEditFormErrors] = useState<Record<string, string>>({});
  const [readingMeterId, setReadingMeterId] = useState<string | null>(null);
  const [readingValue, setReadingValue] = useState('');
  const [readingStartDate, setReadingStartDate] = useState('');
  const [readingEndDate, setReadingEndDate] = useState(formatLocalIsoDate());
  const [readingFormErrors, setReadingFormErrors] = useState<Record<string, string>>({});
  const [addingCharge, setAddingCharge] = useState(false);
  const [chargeForm, setChargeForm] = useState<{
    chargeTypeId: string;
    calculationType: 'fixed' | 'per_sqft';
    rate: string;
    amount: string;
    startDate: string;
  }>({ chargeTypeId: '', calculationType: 'fixed', rate: '', amount: '', startDate: '' });
  const [chargeFormErrors, setChargeFormErrors] = useState<Record<string, string>>({});
  const [savingCharge, setSavingCharge] = useState(false);
  const [editingChargeId, setEditingChargeId] = useState<string | null>(null);
  const [chargeEditForm, setChargeEditForm] = useState<{
    chargeTypeId: string;
    calculationType: 'fixed' | 'per_sqft';
    rate: string;
    amount: string;
  }>({ chargeTypeId: '', calculationType: 'fixed', rate: '', amount: '' });
  const [chargeEditFormErrors, setChargeEditFormErrors] = useState<Record<string, string>>({});
  const [savingChargeEdit, setSavingChargeEdit] = useState(false);

  // Billing-schedule sync confirm modal
  const [syncConfirmPending, setSyncConfirmPending] = useState<{
    chargeId: string;
    chargeTypeId: string;
    calculationType: 'fixed' | 'per_sqft';
    rate: number | null;
    amount: number;
    oldAmount: number;
    chargeName: string;
  } | null>(null);

  const { data, isLoading, isError, error } = useGetUnitQuery({ propertyId, unitId });
  const unit = data?.data;

  // Fallback to the unit's active/latest lease's shopName (resolved from Rental Agreement or Lead)
  const activeUnitLease = unit?.status === 'occupied'
    ? unit.leases?.find((l) => l.status === 'active') ?? null
    : null;
  const activeLeaseMinDate = activeUnitLease?.startDate ? String(activeUnitLease.startDate).slice(0, 10) : '';
  const activeLeaseMaxDate = activeUnitLease?.endDate ? String(activeUnitLease.endDate).slice(0, 10) : '';

  const latestUnitLease = unit?.leases?.find((l) => l.status !== 'cancelled') || unit?.leases?.[0];
  const { data: latestLeaseDetail } = useGetLeaseQuery(latestUnitLease?.id ?? '', {
    skip: !latestUnitLease?.id || !!unit?.shopProfile?.brandName,
  });
  const effectiveShopName =
    unit?.shopProfile?.brandName ||
    latestLeaseDetail?.data?.shopName ||
    '';

  const [updateUnit, { isLoading: saving }] = useUpdateUnitMutation();
  const [updateStatus] = useUpdateUnitStatusMutation();
  const [addMeter] = useAddMeterMutation();
  const [deleteMeter] = useDeleteMeterMutation();
  const [updateMeter] = useUpdateMeterMutation();
  const [setAmenities] = useSetAmenitiesMutation();
  const [uploadFloorPlan, { isLoading: uploading }] = useUploadFloorPlanMutation();
  const [deleteFloorPlan, { isLoading: deletingPhoto }] = useDeleteFloorPlanMutation();
  const { data: typesData } = useGetUnitTypesQuery();
  const unitTypes = typesData?.data || [];
  const { data: rentalRatesData } = useGetRentalRateSetupsQuery({ propertyId });
  const rentalRates = rentalRatesData?.data || [];

  const { data: meterSetupsData } = useGetMeterSetupsQuery({ propertyId });
  const isUnmeteredLightingSerial = (meterType: string, serial?: string | null) =>
    meterType === 'lighting' && (!serial?.trim() || serial.startsWith('LIGHTING-'));

  const extractDisplayMeterNo = (meterType: string, serial?: string | null) => {
    const clean = String(serial ?? '').trim();
    if (!clean || (meterType === 'lighting' && clean.startsWith('LIGHTING-'))) return '';
    const sepIdx = clean.indexOf('::');
    return sepIdx >= 0 ? clean.slice(0, sepIdx).trim() : clean;
  };

  const formatMeterOptionLabel = (m: any) => {
    if (m.meterType === 'lighting') {
      const watt = m.maintenanceFee != null && m.maintenanceFee !== '' ? `${Number(m.maintenanceFee).toLocaleString()} W` : '';
      const rate = m.rate != null && m.rate !== '' ? Number(m.rate).toLocaleString() : '';
      const detail = watt && rate ? ` (${watt} × ${rate})` : watt ? ` (${watt})` : '';
      return `${m.meterNo} — Lighting${detail}`;
    }
    return m.meterNo;
  };

  const floorMeterOptions = (meterSetupsData?.data || []).filter(
    (m) => m.category === meterForm.meterType && (m.floor?.floorNumber === unit?.floorNumber || (m.meterType === 'lighting' && !m.floorId))
  );
  const floorMeteredOptions = floorMeterOptions.filter((m) => m.meterNo.trim() !== '');
  const hasUnmeteredLightingSetup = floorMeterOptions.some((m) => m.meterType === 'lighting' && !m.meterNo.trim());
  const isAddUnmeteredLighting = meterForm.meterType === 'lighting' && floorMeteredOptions.length === 0 && hasUnmeteredLightingSetup;

  const floorMeterEditOptions = (meterSetupsData?.data || []).filter(
    (m) => m.category === meterEditForm.meterCategory && (m.floor?.floorNumber === unit?.floorNumber || (m.meterType === 'lighting' && !m.floorId))
  );
  const floorMeteredEditOptions = floorMeterEditOptions.filter((m) => m.meterNo.trim() !== '');
  const hasUnmeteredEditLightingSetup = floorMeterEditOptions.some((m) => m.meterType === 'lighting' && !m.meterNo.trim());
  const isEditUnmeteredLighting = meterEditForm.meterCategory === 'lighting' && floorMeteredEditOptions.length === 0 && hasUnmeteredEditLightingSetup;

  const { data: floorSetupsData } = useGetFloorSetupsQuery({ propertyId });
  const floorSetups = [...(floorSetupsData?.data || [])].sort((a, b) => a.floorNumber - b.floorNumber);

  const { data: propertyData } = useGetPropertyQuery(propertyId);
  const totalFloors = propertyData?.data?.totalFloors ?? 0;
  // All floor numbers 1..totalFloors regardless of floor setup configuration
  const allFloorNumbers = totalFloors > 0
    ? Array.from({ length: totalFloors }, (_, i) => i + 1)
    : [];

  const { data: chargeTypesData } = useGetChargeTypesQuery(
    propertyId ? { propertyId } : undefined,
  );
  const chargeTypes = (chargeTypesData?.data || []).filter((ct) => ct.isActive);

  const { data: currencyRatesData } = useGetCurrencyRatesQuery({ propertyId });
  const currencyOptions = currencyRatesData?.data || [];

  const { data: unitChargesData } = useGetUnitChargesQuery({ propertyId, unitId });
  const unitCharges = unitChargesData?.data || [];
  const [addUnitCharge] = useAddUnitChargeMutation();
  const [updateUnitCharge] = useUpdateUnitChargeMutation();
  const [deleteUnitCharge] = useDeleteUnitChargeMutation();

  // Fetch billing schedules for this unit so we can detect which ones would be affected
  const { data: billingSchedulesData } = useGetBillingSchedulesQuery(
    { unitId, propertyId, limit: 100 },
    { skip: !unitId },
  );
  const unitBillingSchedules = billingSchedulesData?.data || [];

  // ── Edit form state ─────────────────────────
  const [editForm, setEditForm] = useState<Record<string, any>>({});
  const [editUsePrefix, setEditUsePrefix] = useState(false);
  const [hasAttemptedEditSave, setHasAttemptedEditSave] = useState(false);
  // True when a floor number is selected in edit mode but has no floor setup entry
  const editFloorHasNoSetup = !!editForm.floorNumber && !floorSetups.find((f) => f.floorNumber === Number(editForm.floorNumber));

  const isEditFloorLabelMissing = hasAttemptedEditSave && !String(editForm.floorLabel ?? '').trim();
  const isEditUnitNumberMissing = hasAttemptedEditSave && !String(editForm.unitNumber ?? '').trim();
  const isEditUnitTypeMissing = hasAttemptedEditSave && !String(editForm.unitType ?? '').trim();
  const isEditCurrencyMissing = hasAttemptedEditSave && !unit?.currency && !String(editForm.currency ?? '').trim();
  const isEditAreaMissing = hasAttemptedEditSave && (!String(editForm.areaSqft ?? '').trim() || Number(editForm.areaSqft) <= 0);

  const startEditing = useCallback(() => {
    if (!unit) return;
    setHasAttemptedEditSave(false);
    const initFloorSetup = floorSetups.find((f) => f.floorNumber === (unit.floorNumber ?? 0));
    const initPrefix = initFloorSetup?.prefix ?? '';
    setEditUsePrefix(!!(initPrefix && unit.unitNumber?.startsWith(initPrefix)));
    setEditForm({
      unitNumber: unit.unitNumber,
      unitType: unit.unitType,
      zone: unit.zone ?? '',
      shopName: effectiveShopName,
      floorNumber: unit.floorNumber ?? '',
      floorLabel: unit.floorLabel ?? '',
      unitLevel: unit.unitLevel ?? '',
      areaSqft: unit.areaSqft ?? '',
      areaSqm: unit.areaSqm ?? '',
      direction: unit.direction ?? '',
      furnishing: unit.furnishing,
      ownershipType: unit.ownershipType,
      ownerName: unit.ownerName ?? '',
      ownerContact: unit.ownerContact ?? '',
      purchaseDate: unit.purchaseDate ? unit.purchaseDate.split('T')[0] : '',
      purchasePrice: unit.purchasePrice ?? '',
      currentMarketValue: unit.currentMarketValue ?? '',
      rentalPeriod: unit.rentalPeriod ?? '',
      rentalPeriodUnit: unit.rentalPeriodUnit ?? 'month',
      calculationOn: unit.calculationOn ?? 'fixed',
      rate: unit.rate ?? '',
      currency: unit.currency ?? '',
      description: unit.description ?? '',
      notes: unit.notes ?? '',
      commonBillCalculate: unit.commonBillCalculate ?? false,
    });
    setEditing(true);
  }, [unit, floorSetups, effectiveShopName]);

  const cancelEditing = () => {
    setEditing(false);
    setHasAttemptedEditSave(false);
    setEditForm({});
  };

  const handleSave = async () => {
    setHasAttemptedEditSave(true);
    const missingFloorLabel = !String(editForm.floorLabel ?? '').trim();
    const missingUnitNumber = !String(editForm.unitNumber ?? '').trim();
    const missingUnitType = !String(editForm.unitType ?? '').trim();
    const missingCurrency = !unit?.currency && !String(editForm.currency ?? '').trim();
    const missingArea = !String(editForm.areaSqft ?? '').trim() || Number(editForm.areaSqft) <= 0;

    if (missingFloorLabel || missingUnitNumber || missingUnitType || missingCurrency || missingArea) {
      toast.error('Please fill in all required fields');
      return;
    }
    try {
      const payload: Record<string, any> = {};
      // Only send changed fields
      if (editForm.unitNumber !== unit!.unitNumber) payload.unitNumber = editForm.unitNumber;
      if (editForm.unitType !== unit!.unitType) payload.unitType = editForm.unitType;
      if (editForm.zone !== (unit!.zone ?? '')) payload.zone = editForm.zone || null;
      const trimmedShopName = String(editForm.shopName ?? '').trim();
      if (trimmedShopName !== effectiveShopName) payload.shopName = trimmedShopName;
      if (editForm.floorNumber !== '' && Number(editForm.floorNumber) !== unit!.floorNumber) payload.floorNumber = Number(editForm.floorNumber);
      if (editForm.floorLabel !== (unit!.floorLabel ?? '')) payload.floorLabel = editForm.floorLabel || null;
      if ((editForm.unitLevel ?? '') !== (unit!.unitLevel ?? '')) payload.unitLevel = editForm.unitLevel || null;
      if (editForm.areaSqft !== '' && Number(editForm.areaSqft) !== unit!.areaSqft) payload.areaSqft = Number(editForm.areaSqft);
      if (editForm.areaSqm !== '' && Number(editForm.areaSqm) !== unit!.areaSqm) payload.areaSqm = Number(editForm.areaSqm);
      if (editForm.direction !== (unit!.direction ?? '')) payload.direction = editForm.direction || null;
      if (editForm.furnishing !== unit!.furnishing) payload.furnishing = editForm.furnishing;
      if (editForm.ownershipType !== unit!.ownershipType) payload.ownershipType = editForm.ownershipType;
      if (editForm.ownerName !== (unit!.ownerName ?? '')) payload.ownerName = editForm.ownerName || null;
      if (editForm.ownerContact !== (unit!.ownerContact ?? '')) payload.ownerContact = editForm.ownerContact || null;
      const origPurchaseDate = unit!.purchaseDate ? unit!.purchaseDate.split('T')[0] : '';
      if (editForm.purchaseDate !== origPurchaseDate) payload.purchaseDate = editForm.purchaseDate || null;
      if (editForm.purchasePrice !== '' && Number(editForm.purchasePrice) !== unit!.purchasePrice) payload.purchasePrice = Number(editForm.purchasePrice) || null;
      if (editForm.currentMarketValue !== '' && Number(editForm.currentMarketValue) !== unit!.currentMarketValue) payload.currentMarketValue = Number(editForm.currentMarketValue) || null;
      if (editForm.rentalPeriod !== '' && Number(editForm.rentalPeriod) !== unit!.rentalPeriod) payload.rentalPeriod = Number(editForm.rentalPeriod);
      if (editForm.rentalPeriodUnit !== (unit!.rentalPeriodUnit ?? 'month')) payload.rentalPeriodUnit = editForm.rentalPeriodUnit;
      if (editForm.calculationOn !== (unit!.calculationOn ?? 'fixed')) payload.calculationOn = editForm.calculationOn;
      if (editForm.rate !== '' && Number(editForm.rate) !== unit!.rate) payload.rate = Number(editForm.rate) || null;
      // Currency is locked once saved — the field is disabled in the UI when unit.currency
      // is already set, and the server ignores changes to it anyway (defense in depth).
      if (!unit!.currency && editForm.currency !== (unit!.currency ?? '')) payload.currency = editForm.currency || null;
      if (editForm.description !== (unit!.description ?? '')) payload.description = editForm.description || null;
      if (editForm.notes !== (unit!.notes ?? '')) payload.notes = editForm.notes || null;
      if (editForm.commonBillCalculate !== (unit!.commonBillCalculate ?? false)) payload.commonBillCalculate = editForm.commonBillCalculate;

      if (Object.keys(payload).length === 0) {
        setEditing(false);
        return;
      }

      await updateUnit({ propertyId, unitId, data: payload }).unwrap();
      if (payload.shopName !== undefined || payload.zone !== undefined) {
        dispatch(mallApi.util.invalidateTags(['Shops']));
      }
      toast.success('Unit updated');
      setEditing(false);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string; code?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to update');
    }
  };

  const applyMatchingRateToEdit = (nextFloorNumber: unknown, nextUnitType: unknown, nextUnitLevel: unknown) => {
    const fn = Number(nextFloorNumber);
    const ut = String(nextUnitType || '').trim();
    const lvl = String(nextUnitLevel || '').trim() || null;
    if (!fn || !ut) return;
    const matched = rentalRates.find(
      (r) => r.floorNumber === fn && r.unitType === ut && (r.unitLevel || null) === lvl,
    );
    if (matched) {
      setEditForm((f) => ({
        ...f,
        calculationOn: matched.cMethod === 'per_sqft' ? 'per_sqft' : 'fixed',
        rate: Number(matched.rate),
      }));
    }
  };

  const ef = (k: string, v: any) => setEditForm((f) => ({ ...f, [k]: v }));
  const efAreaSqft = (v: string) => setEditForm((f) => ({
    ...f, areaSqft: v, areaSqm: v ? (Number(v) / SQM_TO_SQFT).toFixed(2) : '',
  }));
  const efAreaSqm = (v: string) => setEditForm((f) => ({
    ...f, areaSqm: v, areaSqft: v ? (Number(v) * SQM_TO_SQFT).toFixed(2) : '',
  }));

  // ── Handlers ────────────────────────────────
  const handleStatusChange = async () => {
    try {
      // Append estimated completion to reason if set
      let reason = statusReason || undefined;
      if (newStatus === 'maintenance' && estimatedCompletion) {
        reason = `${statusReason}\n[Est. completion: ${estimatedCompletion}]`.trim();
      }
      const activeLease = (unit?.status === 'occupied' && newStatus === 'available')
        ? unit?.leases?.find((l) => l.status === 'active')
        : null;
      await updateStatus({ propertyId, unitId, status: newStatus, reason }).unwrap();
      if (activeLease) {
        toast.success(`Status updated and active lease #${activeLease.leaseNumber} terminated`);
      } else {
        toast.success('Status updated');
      }
      setStatusModal(false);
      setStatusReason('');
      setEstimatedCompletion('');
      setConfirmLeaseTermination(false);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string; code?: string }> } }; toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to update status'); }
  };

  const handleAddMeter = async () => {
    // Validate required fields (Provider and Location are optional)
    const errs: Record<string, string> = {};
    const skipSerial = isAddUnmeteredLighting || meterForm.meterSerialNo === '__lighting__';
    if (!meterForm.meterType)      errs.meterType     = 'Category is required';
    if (!skipSerial && !meterForm.meterSerialNo) errs.meterSerialNo = 'Meter No is required';
    if (!meterForm.installedAt)    errs.installedAt   = 'Install Date is required';
    if (meterForm.isSmartMeter && !meterForm.smartMeterId) errs.smartMeterId = 'Smart Meter ID is required';

    if (Object.keys(errs).length > 0) {
      setMeterFormErrors(errs);
      return;
    }
    setMeterFormErrors({});

    try {
      await addMeter({ propertyId, unitId, data: {
        ...meterForm,
        meterSerialNo: skipSerial ? '' : meterForm.meterSerialNo,
        location: meterForm.location || undefined,
        installedAt: meterForm.installedAt ? new Date(meterForm.installedAt).toISOString() : undefined,
        smartMeterId: meterForm.smartMeterId || undefined,
      }}).unwrap();
      toast.success('Meter added');
      setAddingMeter(false);
      setMeterForm({ meterType: '', meterSerialNo: '', meterProvider: '', isSmartMeter: false, location: '', installedAt: '', smartMeterId: '' });
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string; code?: string }> } };
      const code = _eObj.data?.errors?.[0]?.code;
      const msg  = _eObj.data?.errors?.[0]?.message || 'Failed';
      if (code === 'METER_SERIAL_EXISTS') setMeterFormErrors((p) => ({ ...p, meterSerialNo: msg }));
      else toast.error(msg);
    }
  };

  const handleMeterEdit = (m: any) => {
    setEditingMeterId(m.id);
    setMeterEditFormErrors({});
    setMeterEditForm({
      meterCategory: m.meterType,
      meterSerialNo: isUnmeteredLightingSerial(m.meterType, m.meterSerialNo) ? '__lighting__' : extractDisplayMeterNo(m.meterType, m.meterSerialNo),
      meterProvider: m.meterProvider || '',
      location: m.location || '',
      isSmartMeter: m.isSmartMeter,
      smartMeterId: m.smartMeterId || '',
    });
  };

  const handleMeterEditSave = async () => {
    if (!editingMeterId) return;
    const errs: Record<string, string> = {};
    const skipSerial = isEditUnmeteredLighting || meterEditForm.meterSerialNo === '__lighting__';
    if (!meterEditForm.meterCategory) errs.meterCategory = 'Category is required';
    if (!skipSerial && !meterEditForm.meterSerialNo) errs.meterSerialNo = 'Meter No is required';
    if (meterEditForm.isSmartMeter && !meterEditForm.smartMeterId) errs.smartMeterId = 'Smart Meter ID is required';
    if (Object.keys(errs).length > 0) { setMeterEditFormErrors(errs); return; }
    setMeterEditFormErrors({});
    try {
      await updateMeter({ propertyId, unitId, meterId: editingMeterId, data: {
        meterType: meterEditForm.meterCategory,
        meterSerialNo: skipSerial ? '' : meterEditForm.meterSerialNo,
        meterProvider: meterEditForm.meterProvider || null,
        location: meterEditForm.location || null,
        isSmartMeter: meterEditForm.isSmartMeter,
        smartMeterId: meterEditForm.smartMeterId || null,
      }}).unwrap();
      toast.success('Meter updated');
      setEditingMeterId(null);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string; code?: string }> } };
      const code = _eObj.data?.errors?.[0]?.code;
      const msg  = _eObj.data?.errors?.[0]?.message || 'Failed to update meter';
      if (code === 'METER_SERIAL_EXISTS') setMeterEditFormErrors((p) => ({ ...p, meterSerialNo: msg }));
      else toast.error(msg);
    }
  };

  const handleRecordReading = async () => {
    if (!readingMeterId) return;
    const errs: Record<string, string> = {};
    if (!String(readingValue ?? '').trim() || Number(readingValue) < 0) {
      errs.readingValue = 'Reading value is required';
    }
    if (!readingEndDate) {
      errs.readingEndDate = 'End Date is required';
    }
    if (Object.keys(errs).length > 0) {
      setReadingFormErrors(errs);
      return;
    }
    setReadingFormErrors({});
    try {
      await updateMeter({ propertyId, unitId, meterId: readingMeterId, data: {
        lastReading: Number(readingValue),
        lastReadingStartDate: readingStartDate ? new Date(readingStartDate).toISOString() : null,
        lastReadingDate: readingEndDate ? new Date(readingEndDate).toISOString() : undefined,
      }}).unwrap();
      toast.success('Reading recorded');
      setReadingMeterId(null);
      setReadingValue('');
      setReadingStartDate('');
      setReadingFormErrors({});
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string; code?: string }> } }; toast.error(_eObj.data?.errors?.[0]?.message || 'Failed'); }
  };

  const handleToggleAmenity = async (amenity: string) => {
    if (!unit) return;
    const current = unit.amenities.map((a) => a.amenity);
    const next = current.includes(amenity)
      ? current.filter((a) => a !== amenity)
      : [...current, amenity];
    try {
      await setAmenities({ propertyId, unitId, amenities: next }).unwrap();
    } catch { toast.error('Failed to update amenities'); }
  };

  // ── Floor plan upload & cache preload ───────
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (unit?.floorPlanUrl) {
      preloadUnitPhoto(unit.floorPlanUrl);
    }
  }, [unit?.floorPlanUrl]);

  const handleFloorPlanUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const validationError = validateUnitPhotoFile(file);
    if (validationError) {
      toast.error(validationError);
      return;
    }
    const previousUrl = unit?.floorPlanUrl;
    try {
      const updated = await uploadFloorPlan({ propertyId, unitId, file }).unwrap();
      syncUploadedUnitPhotoCache(previousUrl, updated?.data?.floorPlanUrl, file);
      dispatch(mallApi.util.invalidateTags(['Shops']));
      toast.success('Unit photo uploaded');
    } catch { toast.error('Upload failed'); }
    // Reset input so same file can be re-uploaded
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFloorPlanDelete = async () => {
    const previousUrl = unit?.floorPlanUrl;
    try {
      await deleteFloorPlan({ propertyId, unitId }).unwrap();
      if (previousUrl) {
        evictUnitPhotoCache(previousUrl);
      }
      dispatch(mallApi.util.invalidateTags(['Shops']));
      toast.success('Unit photo removed');
    } catch {
      toast.error('Failed to remove unit photo');
    }
  };

  // ── Unit Charges ─────────────────────────────
  const unitAreaSqft = Number(unit?.areaSqft || 0);
  const unitCurrency = unit?.currency || currencyOptions.find((cr) => cr.isBaseCurrency)?.currency || '';
  const fmtChargeMoney = (val: number | string) => {
    const formatted = formatCompactAmount(val);
    return unitCurrency ? `${unitCurrency} ${formatted}` : formatted;
  };
  const computePerSqftAmount = (rateStr: string): string => {
    if (rateStr === '') return '';
    const r = Number(rateStr);
    if (!Number.isFinite(r)) return '';
    return String(Math.round(r * unitAreaSqft * 100) / 100);
  };

  const handleAddCharge = async () => {
    const isPerSqft = chargeForm.calculationType === 'per_sqft';
    const errs: Record<string, string> = {};
    if (!chargeForm.chargeTypeId) errs.chargeTypeId = 'Charge type is required';
    if (isPerSqft) {
      if (!String(chargeForm.rate ?? '').trim() || Number(chargeForm.rate) <= 0) {
        errs.rate = 'Rate / sqft is required';
      }
    } else {
      if (!String(chargeForm.amount ?? '').trim() || Number(chargeForm.amount) <= 0) {
        errs.amount = 'Amount is required';
      }
    }
    if (activeUnitLease) {
      const picked = chargeForm.startDate.trim();
      if (!picked) {
        errs.startDate = 'Start / Billing Date is required';
      } else if (
        (activeLeaseMinDate && picked < activeLeaseMinDate) ||
        (activeLeaseMaxDate && picked > activeLeaseMaxDate)
      ) {
        errs.startDate = `Date must be between ${activeLeaseMinDate} and ${activeLeaseMaxDate}`;
      }
    }
    if (Object.keys(errs).length > 0) {
      setChargeFormErrors(errs);
      return;
    }
    setChargeFormErrors({});

    const rateNum = isPerSqft ? Number(chargeForm.rate) : null;
    const amountNum = isPerSqft
      ? Math.round(Number(chargeForm.rate) * unitAreaSqft * 100) / 100
      : Number(chargeForm.amount);

    setSavingCharge(true);
    try {
      await addUnitCharge({
        propertyId,
        unitId,
        data: {
          chargeTypeId: chargeForm.chargeTypeId,
          calculationType: chargeForm.calculationType,
          rate: rateNum,
          amount: amountNum,
          ...(activeUnitLease ? { startDate: chargeForm.startDate.trim() } : {}),
        },
      }).unwrap();
      toast.success(activeUnitLease ? 'Charge added and billing schedule created' : 'Charge added');
      setChargeForm({ chargeTypeId: '', calculationType: 'fixed', rate: '', amount: '', startDate: '' });
      setChargeFormErrors({});
      setAddingCharge(false);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string; code?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || _eObj.data?.message || 'Failed to add charge');
    } finally { setSavingCharge(false); }
  };

  const handleChargeEdit = (c: {
    id: string;
    calculationType?: 'fixed' | 'per_sqft';
    rate?: string | null;
    amount: string;
    chargeType: { id: string; name: string };
  }) => {
    const calcType = c.calculationType === 'per_sqft' ? 'per_sqft' : 'fixed';
    const initRate = c.rate != null
      ? String(Number(c.rate))
      : (calcType === 'per_sqft' && unitAreaSqft > 0
          ? String(Math.round((Number(c.amount) / unitAreaSqft) * 100) / 100)
          : '');
    setEditingChargeId(c.id);
    setChargeEditFormErrors({});
    setChargeEditForm({
      chargeTypeId: c.chargeType.id,
      calculationType: calcType,
      rate: initRate,
      amount: String(Number(c.amount)),
    });
    setAddingCharge(false);
  };

  // Executes the actual charge update (called directly or from confirm modal)
  const executeChargeUpdate = async (
    chargeId: string,
    data: { chargeTypeId: string; calculationType: 'fixed' | 'per_sqft'; rate: number | null; amount: number; syncSchedules?: boolean },
  ) => {
    setSavingChargeEdit(true);
    try {
      await updateUnitCharge({ propertyId, unitId, chargeId, data }).unwrap();
      toast.success(data.syncSchedules ? 'Charge and billing schedules updated' : 'Charge updated');
      setEditingChargeId(null);
      setSyncConfirmPending(null);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string; code?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to update charge');
    } finally { setSavingChargeEdit(false); }
  };

  const handleChargeEditSave = async () => {
    if (!editingChargeId) return;
    const isPerSqft = chargeEditForm.calculationType === 'per_sqft';
    const errs: Record<string, string> = {};
    if (!chargeEditForm.chargeTypeId) errs.chargeTypeId = 'Charge type is required';
    if (isPerSqft) {
      if (!String(chargeEditForm.rate ?? '').trim() || Number(chargeEditForm.rate) <= 0) {
        errs.rate = 'Rate / sqft is required';
      }
    } else {
      if (!String(chargeEditForm.amount ?? '').trim() || Number(chargeEditForm.amount) <= 0) {
        errs.amount = 'Amount is required';
      }
    }
    if (Object.keys(errs).length > 0) {
      setChargeEditFormErrors(errs);
      return;
    }
    setChargeEditFormErrors({});

    const newRate = isPerSqft ? Number(chargeEditForm.rate) : null;
    const newAmount = isPerSqft
      ? Math.round(Number(chargeEditForm.rate) * unitAreaSqft * 100) / 100
      : Number(chargeEditForm.amount);
    const newChargeTypeId = chargeEditForm.chargeTypeId;

    // Find original charge to detect if amount actually changed
    const originalCharge = unitCharges.find((c) => c.id === editingChargeId);
    const amountChanged = originalCharge ? newAmount !== Number(originalCharge.amount) : false;

    // Check for active or confirmed billing schedules on this unit with the same charge type
    const affectedSchedules = amountChanged
      ? unitBillingSchedules.filter(
          (s: any) => (s.status === 'active' || s.status === 'confirmed') && s.chargeType?.id === newChargeTypeId
        )
      : [];

    if (affectedSchedules.length > 0) {
      // Show confirm modal
      const chargeName = chargeTypes.find((ct) => ct.id === newChargeTypeId)?.name || 'Charge';
      setSyncConfirmPending({
        chargeId: editingChargeId,
        chargeTypeId: newChargeTypeId,
        calculationType: chargeEditForm.calculationType,
        rate: newRate,
        amount: newAmount,
        oldAmount: Number(originalCharge?.amount ?? newAmount),
        chargeName,
      });
      return; // Wait for user decision in modal
    }

    // No affected schedules — save directly
    await executeChargeUpdate(editingChargeId, {
      chargeTypeId: newChargeTypeId,
      calculationType: chargeEditForm.calculationType,
      rate: newRate,
      amount: newAmount,
    });
  };

  const handleDeleteCharge = async (chargeId: string) => {
    try {
      await deleteUnitCharge({ propertyId, unitId, chargeId }).unwrap();
      toast.success('Charge removed');
    } catch { toast.error('Failed to remove charge'); }
  };

  if (isLoading) return (
    <>
      <div className="drawer-overlay" />
      <div className="unit-drawer loading">
        <div className="drawer-skeleton">
          <div className="drawer-skel-header">
            <div className="drawer-skel-line drawer-skel-title" />
            <div className="drawer-skel-line drawer-skel-pill" />
          </div>
          <div className="drawer-skel-tabs">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="drawer-skel-line drawer-skel-tab" />
            ))}
          </div>
          <div className="drawer-skel-grid">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="drawer-skel-box" />
            ))}
          </div>
        </div>
      </div>
    </>
  );

  if (isError || !unit) {
    const errMsg = error && 'data' in error
      ? (error.data as any)?.message || 'Unit not found'
      : 'Failed to load unit details';
    return (
      <>
        <div className="drawer-overlay" />
        <div className="unit-drawer">
          <div className="drawer-header">
            <div><div className="drawer-unit-no">Error</div></div>
            <div className="drawer-header-right">
              <button className="drawer-close" onClick={() => dispatch(closeDrawer())}><X size={18} /></button>
            </div>
          </div>
          <div className="drawer-content" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: '3rem 1.5rem', textAlign: 'center' }}>
            <AlertCircle size={36} style={{ color: '#ef4444', opacity: 0.7 }} />
            <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 14 }}>{errMsg}</p>
            <button className="btn-ghost" onClick={() => dispatch(closeDrawer())} style={{ marginTop: 8 }}>Close</button>
          </div>
        </div>
      </>
    );
  }

  const transitions = STATUS_TRANSITIONS[unit.status] || [];
  const statusStyle = STATUS_COLORS[unit.status] || '#95a5a6';
  const amenitySet = new Set(unit.amenities.map((a) => a.amenity));

  return (
    <>
      <div className="drawer-overlay" />
      <div className="unit-drawer">
        {/* Header */}
        <div className="drawer-header">
          <div>
            <div className="drawer-unit-no">{unit.unitNumber}</div>
            <div className="drawer-unit-meta">
              {unit.tower && <span>{unit.tower.name}</span>}
              {unit.floorLabel && <span>Floor {unit.floorLabel}</span>}
              <span className="capitalize">{unit.unitType.replace(/_/g, ' ')}</span>
            </div>
          </div>
          <div className="drawer-header-right">
            <span className="status-pill" style={{ background: statusStyle + '22', color: statusStyle }}>
              {unit.status.replace(/_/g, ' ')}
            </span>
            <button className="drawer-close" onClick={() => dispatch(closeDrawer())}><X size={18} /></button>
          </div>
        </div>

        {/* Status transitions */}
        {transitions.length > 0 && (
          <PermissionGuard permission="unit.update">
            <div className="status-transition-bar">
              {transitions.map((s) => (
                <button key={s} onClick={() => { setNewStatus(s); setConfirmLeaseTermination(false); setStatusModal(true); }}
                  style={{ borderColor: STATUS_COLORS[s] + '66', color: STATUS_COLORS[s] }}>
                  → {s.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
          </PermissionGuard>
        )}

        {/* Tabs */}
        <div className="drawer-tabs">
          {([
            { key: 'info', label: 'Info' },
            { key: 'meters', label: 'Meters' },
            { key: 'charges', label: 'Charges' },
            { key: 'floor_plan', label: 'Unit Photo' },
            { key: 'leases', label: `Leases${unit.leases.length > 0 ? ` (${unit.leases.length})` : ''}` },
            { key: 'history', label: 'History' },
          ] as { key: DrawerTab; label: string }[]).map((t) => (
            <button key={t.key} className={activeTab === t.key ? 'active' : ''} onClick={() => setActiveTab(t.key)}>
              {t.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="drawer-content">
          {/* ═══ INFO TAB ═══ */}
          {activeTab === 'info' && (
            <div className="drawer-info">
              {/* Edit toggle */}
              <div className="edit-toggle-bar">
                {editing ? (
                  <>
                    <button className="btn-cancel-edit" onClick={cancelEditing}>Cancel</button>
                    <button className="btn-save-edit" onClick={handleSave} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
                  </>
                ) : (
                  <PermissionGuard permission="unit.update">
                    <button className="btn-start-edit" onClick={startEditing}>
                      <Pencil size={12} /> Edit
                    </button>
                  </PermissionGuard>
                )}
              </div>

              {editing ? (
                /* ── EDIT MODE ── */
                <div className="edit-form">
                  <div className="ef-grid">
                    <div className="ef-field">
                      <label>Floor Number</label>
                      <select
                        value={editForm.floorNumber ?? ''}
                        onChange={(e) => {
                          const selected = floorSetups.find((f) => f.floorNumber === Number(e.target.value));
                          ef('floorNumber', e.target.value);
                          ef('floorLabel', selected ? selected.floorLabel : '');
                          applyMatchingRateToEdit(e.target.value, editForm.unitType, editForm.unitLevel);
                        }}
                      >
                        <option value="">— Select —</option>
                        {allFloorNumbers.map((n) => (
                          <option key={n} value={n}>{n}</option>
                        ))}
                      </select>
                      {editFloorHasNoSetup && (
                        <span style={{ color: 'var(--warning)', fontSize: '0.78rem', marginTop: 4, display: 'block' }}>
                          Floor label hasn't been configured
                        </span>
                      )}
                    </div>
                    <div className="ef-field">
                      <label>Floor Label *</label>
                      <input
                        value={editForm.floorLabel ?? ''}
                        readOnly
                        placeholder=""
                        className={isEditFloorLabelMissing ? 'input-error' : ''}
                        style={{ background: 'var(--bg-tertiary)', color: 'var(--text-muted)', cursor: 'not-allowed' }}
                        onChange={(e) => ef('floorLabel', e.target.value)}
                      />
                      {isEditFloorLabelMissing && <span className="field-warn">Floor label is required</span>}
                    </div>
                  </div>

                  <div className="ef-grid">
                    <div className="ef-field">
                      {(() => {
                        const editFloorPrefix = floorSetups.find((f) => f.floorNumber === Number(editForm.floorNumber))?.prefix ?? '';
                        const fullNum = String(editForm.unitNumber ?? '');
                        const suffix = editUsePrefix && editFloorPrefix ? fullNum.slice(editFloorPrefix.length) : fullNum;
                        const maxSuffix = editUsePrefix && editFloorPrefix ? Math.max(0, 15 - editFloorPrefix.length) : 15;
                        return (
                          <>
                            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <span>Unit Number *</span>
                              <span style={{ fontSize: '0.7rem', fontWeight: 400, color: fullNum.length >= 15 ? '#ef4444' : '#9ca3af', marginLeft: 'auto', paddingLeft: 8 }}>{fullNum.length}/15</span>
                              {editFloorPrefix && (
                                <label style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 8, cursor: 'pointer' }}>
                                  <input
                                    type="checkbox"
                                    style={{ width: 'auto', margin: 0, accentColor: 'var(--accent)', cursor: 'pointer' }}
                                    checked={editUsePrefix}
                                    onChange={(e) => {
                                      const enabling = e.target.checked;
                                      setEditUsePrefix(enabling);
                                      if (enabling) {
                                        const trimmed = fullNum.slice(0, Math.max(0, 15 - editFloorPrefix.length));
                                        ef('unitNumber', editFloorPrefix + trimmed);
                                      } else {
                                        ef('unitNumber', fullNum.startsWith(editFloorPrefix) ? fullNum.slice(editFloorPrefix.length) : fullNum);
                                      }
                                    }}
                                  />
                                  <span style={{ fontSize: '0.62rem', color: 'var(--text-muted)' }}>Prefix</span>
                                </label>
                              )}
                            </label>
                            <div style={{ position: 'relative' }}>
                              {editUsePrefix && editFloorPrefix && (
                                <span style={{
                                  position: 'absolute', left: 10, top: '50%',
                                  transform: 'translateY(-50%)',
                                  pointerEvents: 'none', userSelect: 'none',
                                  color: 'var(--text-primary)', fontSize: '0.82rem', zIndex: 1,
                                }}>
                                  {editFloorPrefix}
                                </span>
                              )}
                              <input
                                value={editUsePrefix && editFloorPrefix ? suffix : fullNum}
                                maxLength={editUsePrefix && editFloorPrefix ? maxSuffix : 15}
                                className={isEditUnitNumberMissing ? 'input-error' : ''}
                                onChange={(e) => ef('unitNumber', editUsePrefix && editFloorPrefix ? editFloorPrefix + e.target.value : e.target.value)}
                                style={editUsePrefix && editFloorPrefix ? { paddingLeft: `calc(10px + ${editFloorPrefix.length}ch)` } : {}}
                              />
                            </div>
                            {isEditUnitNumberMissing && <span className="field-warn">Unit number is required</span>}
                          </>
                        );
                      })()}
                    </div>
                    <div className="ef-field">
                      <label>Unit Type *</label>
                      <select
                        value={editForm.unitType}
                        className={isEditUnitTypeMissing ? 'input-error' : ''}
                        onChange={(e) => {
                          ef('unitType', e.target.value);
                          applyMatchingRateToEdit(editForm.floorNumber, e.target.value, editForm.unitLevel);
                        }}
                      >
                        {unitTypes.length > 0
                          ? ['residential', 'commercial', 'storage', 'parking'].map((cat) => (
                              <optgroup key={cat} label={cat.charAt(0).toUpperCase() + cat.slice(1)}>
                                {unitTypes.filter((t) => t.category === cat).sort((a, b) => a.name.localeCompare(b.name)).map((t) => (
                                  <option key={t.id} value={t.code}>{t.name}</option>
                                ))}
                              </optgroup>
                            ))
                          : <option value={editForm.unitType}>{editForm.unitType}</option>}
                      </select>
                      {isEditUnitTypeMissing && <span className="field-warn">Unit type is required</span>}
                    </div>
                    <div className="ef-field">
                      <label>Currency *</label>
                      <select
                        value={editForm.currency ?? ''}
                        disabled={!!unit.currency}
                        className={isEditCurrencyMissing ? 'input-error' : ''}
                        title={unit.currency ? 'Currency is locked once saved and cannot be changed' : ''}
                        style={unit.currency ? { background: 'var(--bg-tertiary)', color: 'var(--text-muted)', cursor: 'not-allowed' } : {}}
                        onChange={(e) => ef('currency', e.target.value)}
                      >
                        <option value="">— Select —</option>
                        {[...currencyOptions].sort((a, b) => (b.isBaseCurrency ? 1 : 0) - (a.isBaseCurrency ? 1 : 0)).map((c) => (
                          <option key={c.id} value={c.currency}>
                            {c.currency}{c.isBaseCurrency ? ' (Base)' : ''}
                          </option>
                        ))}
                      </select>
                      {isEditCurrencyMissing && <span className="field-warn">Currency is required</span>}
                    </div>
                    <div className="ef-field">
                      <label>Unit-Level</label>
                      <select
                        value={editForm.unitLevel ?? ''}
                        onChange={(e) => {
                          ef('unitLevel', e.target.value);
                          applyMatchingRateToEdit(editForm.floorNumber, editForm.unitType, e.target.value);
                        }}
                      >
                        <option value="">-</option>
                        {UNIT_LEVEL_OPTIONS.map((lvl) => <option key={lvl} value={lvl}>{lvl}</option>)}
                      </select>
                    </div>
                    <div className="ef-field">
                      <label>Category</label>
                      <select value={editForm.zone ?? ''} onChange={(e) => ef('zone', e.target.value)}>
                        <option value="">-</option>
                        {ZONE_OPTIONS.map((z) => <option key={z} value={z}>{z}</option>)}
                      </select>
                    </div>
                  </div>

                  <div className="ef-field full-width">
                    <label>Shop Name <span style={{ fontSize: '0.72rem', fontWeight: 400, color: 'var(--text-muted)' }}>(optional)</span></label>
                    <input
                      type="text"
                      placeholder="e.g. Nike, Starbucks"
                      value={editForm.shopName ?? ''}
                      onChange={(e) => ef('shopName', e.target.value)}
                    />
                  </div>

                  <div className="ef-grid">
                    <EditField
                      label="Area (sqft) *"
                      type="number"
                      value={editForm.areaSqft}
                      onChange={efAreaSqft}
                      hasError={isEditAreaMissing}
                      error={isEditAreaMissing ? 'Area is required' : undefined}
                    />
                    <EditField
                      label="Area (sqm) *"
                      type="number"
                      value={editForm.areaSqm}
                      onChange={efAreaSqm}
                      hasError={isEditAreaMissing}
                      error={isEditAreaMissing ? 'Area is required' : undefined}
                    />
                  </div>
                  <div className="ef-grid">
                    <div className="ef-field">
                      <label>Direction</label>
                      <select value={editForm.direction} onChange={(e) => ef('direction', e.target.value)}>
                        <option value="">—</option>
                        {DIRECTION_OPTIONS.map((d) => <option key={d} value={d}>{d}</option>)}
                      </select>
                    </div>
                    <div className="ef-field">
                      <label>Furnishing</label>
                      <select value={editForm.furnishing} onChange={(e) => ef('furnishing', e.target.value)}>
                        {FURNISHING_OPTIONS.map((f) => <option key={f} value={f}>{f.replace(/_/g, ' ')}</option>)}
                      </select>
                    </div>
                  </div>

                  <div className="ef-grid">
                    <EditField label="Rental Period" type="number" value={editForm.rentalPeriod} onChange={(v) => ef('rentalPeriod', v)} />
                    <div className="ef-field">
                      <label>Period Unit</label>
                      <select value={editForm.rentalPeriodUnit} onChange={(e) => ef('rentalPeriodUnit', e.target.value)}>
                        <option value="day">Day</option>
                        <option value="month">Month</option>
                        <option value="year">Year</option>
                      </select>
                    </div>
                  </div>

                  <div className="ef-grid">
                    <div className="ef-field">
                      <label>Calculation on</label>
                      <select value={editForm.calculationOn} onChange={(e) => ef('calculationOn', e.target.value)}>
                        <option value="fixed">Fixed</option>
                        <option value="per_sqft">Per SqFt</option>
                      </select>
                    </div>
                    <EditField label="Rate" type="number" value={editForm.rate} onChange={(v) => ef('rate', v)} />
                  </div>

                  <div className="ef-grid">
                    <EditField label="Owner" value={editForm.ownerName} onChange={(v) => ef('ownerName', v)} />
                    <EditField label="Contact" value={editForm.ownerContact} onChange={(v) => ef('ownerContact', v)} />
                  </div>
                  <div className="ef-grid">
                    <div className="ef-field">
                      <label>Type</label>
                      <select value={editForm.ownershipType} onChange={(e) => ef('ownershipType', e.target.value)}>
                        {OWNERSHIP_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                    </div>
                    <EditField label="Purchase Date" type="date" value={editForm.purchaseDate} onChange={(v) => ef('purchaseDate', v)} />
                  </div>
                  <div className="ef-grid">
                    <EditField label="Purchase Price" type="number" value={editForm.purchasePrice} onChange={(v) => ef('purchasePrice', v)} />
                    <EditField label="Market Value" type="number" value={editForm.currentMarketValue} onChange={(v) => ef('currentMarketValue', v)} />
                  </div>

                  <div className="ef-field full-width">
                    <label>Description</label>
                    <textarea rows={2} value={editForm.description} onChange={(e) => ef('description', e.target.value)} />
                  </div>
                  <div className="ef-field full-width">
                    <label>Internal Notes</label>
                    <textarea rows={2} value={editForm.notes} onChange={(e) => ef('notes', e.target.value)} />
                  </div>
                  <div className="ef-field full-width">
                    <label
                      style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', userSelect: 'none' }}
                    >
                      <input
                        type="checkbox"
                        checked={editForm.commonBillCalculate ?? false}
                        onChange={(e) => ef('commonBillCalculate', e.target.checked)}
                        style={{ width: '16px', height: '16px', accentColor: '#10b981', cursor: 'pointer' }}
                      />
                      <span>Common Bill Calculate</span>
                      <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Include in common area bill calculation</span>
                    </label>
                  </div>
                </div>
              ) : (
                /* ── VIEW MODE ── */
                <>
                  <div className="info-section">
                    <div className="info-grid">
                      <InfoItem label="Floor Number" value={unit.floorNumber != null ? `Floor ${unit.floorNumber}` : '—'} />
                      <InfoItem label="Floor Label"  value={unit.floorLabel || '—'} />
                      <InfoItem label="Unit Number" value={unit.unitNumber} />
                      <InfoItem label="Unit Type"   value={unit.unitType.replace(/_/g, ' ')} />
                      <InfoItem label="Unit-Level"  value={formatUnitLevel(unit.unitLevel)} />
                      <InfoItem label="Currency"    value={unit.currency || '—'} />
                      <InfoItem label="Category"    value={unit.zone || '—'} />
                      <InfoItem label="Shop Name"   value={effectiveShopName || '—'} />
                      <InfoItem label="Area (sqft)" value={unit.areaSqft ? `${unit.areaSqft}` : '—'} />
                      <InfoItem label="Area (sqm)"  value={unit.areaSqm  ? `${unit.areaSqm}` : '—'} />
                    </div>
                  </div>

                  <div className="info-section">
                    <div className="info-grid">
                      <InfoItem label="Direction"   value={unit.direction || '—'} />
                      <InfoItem label="Furnishing"  value={unit.furnishing.replace(/_/g, ' ')} />
                    </div>
                  </div>

                  <div className="info-section">
                    <div className="info-grid">
                      <InfoItem label="Rental Period"   value={unit.rentalPeriod ? `${unit.rentalPeriod} ${unit.rentalPeriodUnit || 'month'}${unit.rentalPeriod === 1 ? '' : 's'}` : '—'} />
                      <InfoItem label="Calculation on"  value={formatCMethod(unit.calculationOn)} />
                      <InfoItem label="Rate"            value={unit.rate ? fmtChargeMoney(unit.rate) : '—'} />
                    </div>
                  </div>

                  <div className="info-section">
                    <div className="info-grid">
                      <InfoItem label="Type"           value={unit.ownershipType} />
                      <InfoItem label="Owner"          value={unit.ownerName || '—'} />
                      <InfoItem label="Contact"        value={unit.ownerContact || '—'} />
                      <InfoItem label="Purchase Date"  value={unit.purchaseDate ? new Date(unit.purchaseDate).toLocaleDateString() : '—'} />
                      <InfoItem label="Purchase Price" value={unit.purchasePrice ? fmtChargeMoney(unit.purchasePrice) : '—'} />
                      <InfoItem label="Market Value"   value={unit.currentMarketValue ? fmtChargeMoney(unit.currentMarketValue) : '—'} />
                    </div>
                  </div>

                  <div className="info-section">
                    <div className="info-grid">
                      <InfoItem label="Description"    value={unit.description || '—'} />
                      <InfoItem label="Internal Notes" value={unit.notes || '—'} />
                      <InfoItem
                        label="Common Bill Calculate"
                        value={unit.commonBillCalculate ? '✅ Yes' : '—'}
                      />
                    </div>
                  </div>

                  <div className="info-section">
                    <div className="info-item" style={{ gridColumn: '1 / -1' }}>
                      <span className="info-label">Amenities</span>
                      <div className="amenity-toggles" style={{ marginTop: '6px' }}>
                        {AMENITY_OPTIONS.map((a) => (
                          <button
                            key={a}
                            className={`amenity-toggle ${amenitySet.has(a) ? 'active' : ''}`}
                            onClick={() => handleToggleAmenity(a)}
                          >
                            {a.replace(/_/g, ' ')}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ═══ METERS TAB ═══ */}
          {activeTab === 'meters' && (
            <div className="drawer-meters">
              <PermissionGuard permission="meter.create">
                <button className="btn-add-meter" onClick={() => { setAddingMeter(!addingMeter); setMeterFormErrors({}); }}><Plus size={14} /> New</button>
              </PermissionGuard>

              {addingMeter && (
                <div className="meter-form">
                  <div className="ef-field">
                    <label>Category <span className="req-star">*</span></label>
                    <select value={meterForm.meterType}
                      className={meterFormErrors.meterType ? 'input-error' : ''}
                      onChange={(e) => { setMeterForm({ ...meterForm, meterType: e.target.value, meterSerialNo: '' }); setMeterFormErrors((p) => ({ ...p, meterType: '', meterSerialNo: '' })); }}>
                      <option value="">Select category…</option>
                      {METER_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                    {meterFormErrors.meterType && <span className="field-warn">{meterFormErrors.meterType}</span>}
                  </div>
                  <div className="ef-field">
                    <label>Meter No {!isAddUnmeteredLighting && <span className="req-star">*</span>}</label>
                    <select
                      value={isAddUnmeteredLighting ? '' : meterForm.meterSerialNo}
                      disabled={!meterForm.meterType || isAddUnmeteredLighting}
                      className={meterFormErrors.meterSerialNo ? 'input-error' : ''}
                      onChange={(e) => { setMeterForm({ ...meterForm, meterSerialNo: e.target.value }); setMeterFormErrors((p) => ({ ...p, meterSerialNo: '' })); }}>
                      <option value="">
                        {!meterForm.meterType
                          ? 'Select category first'
                          : isAddUnmeteredLighting
                            ? 'Not required for Lighting'
                            : floorMeteredOptions.length === 0 && !hasUnmeteredLightingSetup
                              ? 'No meters set up for this floor'
                              : 'Select meter no…'}
                      </option>
                      {hasUnmeteredLightingSetup && floorMeteredOptions.length > 0 && (
                        <option value="__lighting__">Lighting (No Meter No)</option>
                      )}
                      {floorMeteredOptions.map((m) => (
                        <option key={m.id} value={m.meterNo}>{formatMeterOptionLabel(m)}</option>
                      ))}
                    </select>
                    {meterFormErrors.meterSerialNo && <span className="field-warn">{meterFormErrors.meterSerialNo}</span>}
                  </div>
                  {(() => {
                    const isLightingChoice = isAddUnmeteredLighting || meterForm.meterSerialNo === '__lighting__';
                    const sel = !isLightingChoice ? floorMeteredOptions.find((m) => m.meterNo === meterForm.meterSerialNo) : undefined;
                    const label = isLightingChoice
                      ? 'Lighting Meter'
                      : sel
                        ? (METER_TYPES.find((t) => t.value === sel.meterType)?.label || sel.meterType.replace(/_/g, ' '))
                        : '';
                    return (
                      <div className="ef-field">
                        <label>Meter Type</label>
                        <input
                          readOnly
                          disabled={isLightingChoice}
                          value={label}
                          placeholder="— auto-filled —"
                          style={{ background: 'var(--bg-tertiary)', color: label ? 'var(--text-primary)' : 'var(--text-muted)', cursor: 'not-allowed', textTransform: 'capitalize' }}
                        />
                      </div>
                    );
                  })()}
                  <input placeholder="Provider (optional)" value={meterForm.meterProvider}
                    onChange={(e) => setMeterForm({ ...meterForm, meterProvider: e.target.value })} />
                  <input placeholder="Location (optional)" value={meterForm.location}
                    onChange={(e) => setMeterForm({ ...meterForm, location: e.target.value })} />
                  <div className="meter-form-row">
                    <div className="ef-field">
                      <label>Install Date <span className="req-star">*</span></label>
                      <input type="date" value={meterForm.installedAt}
                        className={meterFormErrors.installedAt ? 'input-error' : ''}
                        onChange={(e) => { setMeterForm({ ...meterForm, installedAt: e.target.value }); setMeterFormErrors((p) => ({ ...p, installedAt: '' })); }} />
                      {meterFormErrors.installedAt && <span className="field-warn">{meterFormErrors.installedAt}</span>}
                    </div>
                    <label className="meter-checkbox">
                      <input type="checkbox" checked={meterForm.isSmartMeter}
                        onChange={(e) => { setMeterForm({ ...meterForm, isSmartMeter: e.target.checked }); setMeterFormErrors((p) => ({ ...p, smartMeterId: '' })); }} />
                      Smart Meter
                    </label>
                  </div>
                  {meterForm.isSmartMeter && (
                    <div className="ef-field">
                      <input placeholder="Smart Meter ID *" value={meterForm.smartMeterId}
                        className={meterFormErrors.smartMeterId ? 'input-error' : ''}
                        onChange={(e) => { setMeterForm({ ...meterForm, smartMeterId: e.target.value }); setMeterFormErrors((p) => ({ ...p, smartMeterId: '' })); }} />
                      {meterFormErrors.smartMeterId && <span className="field-warn">{meterFormErrors.smartMeterId}</span>}
                    </div>
                  )}
                  <div className="form-row">
                    <button className="btn-ghost-sm" onClick={() => { setAddingMeter(false); setMeterFormErrors({}); }}>Cancel</button>
                    <button className="btn-primary-sm" onClick={handleAddMeter}>Save</button>
                  </div>
                </div>
              )}

              {unit.meters.length === 0
                ? <div className="empty-sm">No meters assigned</div>
                : unit.meters.map((m) => (
                    <div key={m.id} className="meter-card">
                      {editingMeterId === m.id ? (
                        /* ── Inline Meter Edit ── */
                        <div className="meter-edit-inline">
                          <div className="ef-field">
                            <label>Category <span className="req-star">*</span></label>
                            <select value={meterEditForm.meterCategory}
                              className={meterEditFormErrors.meterCategory ? 'input-error' : ''}
                              onChange={(e) => { setMeterEditForm({ ...meterEditForm, meterCategory: e.target.value, meterSerialNo: '' }); setMeterEditFormErrors((p) => ({ ...p, meterCategory: '', meterSerialNo: '' })); }}>
                              <option value="">Select category…</option>
                              {METER_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                            </select>
                            {meterEditFormErrors.meterCategory && <span className="field-warn">{meterEditFormErrors.meterCategory}</span>}
                          </div>
                          <div className="ef-field">
                            <label>Meter No {!isEditUnmeteredLighting && <span className="req-star">*</span>}</label>
                            <select
                              value={isEditUnmeteredLighting ? '' : meterEditForm.meterSerialNo}
                              disabled={!meterEditForm.meterCategory || isEditUnmeteredLighting}
                              className={meterEditFormErrors.meterSerialNo ? 'input-error' : ''}
                              onChange={(e) => { setMeterEditForm({ ...meterEditForm, meterSerialNo: e.target.value }); setMeterEditFormErrors((p) => ({ ...p, meterSerialNo: '' })); }}>
                              <option value="">
                                {!meterEditForm.meterCategory
                                  ? 'Select category first'
                                  : isEditUnmeteredLighting
                                    ? 'Not required for Lighting'
                                    : floorMeteredEditOptions.length === 0 && !hasUnmeteredEditLightingSetup
                                      ? 'No meters set up for this floor'
                                      : 'Select meter no…'}
                              </option>
                              {hasUnmeteredEditLightingSetup && floorMeteredEditOptions.length > 0 && (
                                <option value="__lighting__">Lighting (No Meter No)</option>
                              )}
                              {floorMeteredEditOptions.map((opt) => (
                                <option key={opt.id} value={opt.meterNo}>{formatMeterOptionLabel(opt)}</option>
                              ))}
                            </select>
                            {meterEditFormErrors.meterSerialNo && <span className="field-warn">{meterEditFormErrors.meterSerialNo}</span>}
                          </div>
                          {(() => {
                            const isLightingChoice = isEditUnmeteredLighting || meterEditForm.meterSerialNo === '__lighting__';
                            const setup = !isLightingChoice ? floorMeteredEditOptions.find((s) => s.meterNo === meterEditForm.meterSerialNo) : undefined;
                            const typeLabel = isLightingChoice
                              ? 'Lighting Meter'
                              : setup
                                ? (METER_TYPES.find((t) => t.value === setup.meterType)?.label || setup.meterType.replace(/_/g, ' '))
                                : '';
                            return (
                              <div className="ef-field">
                                <label>Meter Type</label>
                                <input readOnly disabled={isLightingChoice} value={typeLabel} placeholder="— auto-filled —"
                                  style={{ background: 'var(--bg-tertiary)', color: typeLabel ? 'var(--text-primary)' : 'var(--text-muted)', cursor: 'not-allowed' }} />
                              </div>
                            );
                          })()}
                          <input value={meterEditForm.meterProvider}
                            onChange={(e) => setMeterEditForm({ ...meterEditForm, meterProvider: e.target.value })}
                            placeholder="Provider (optional)" />
                          <input value={meterEditForm.location}
                            onChange={(e) => setMeterEditForm({ ...meterEditForm, location: e.target.value })}
                            placeholder="Location (optional)" />
                          <label className="meter-checkbox">
                            <input type="checkbox" checked={meterEditForm.isSmartMeter}
                              onChange={(e) => { setMeterEditForm({ ...meterEditForm, isSmartMeter: e.target.checked }); setMeterEditFormErrors((p) => ({ ...p, smartMeterId: '' })); }} />
                            Smart
                          </label>
                          {meterEditForm.isSmartMeter && (
                            <div className="ef-field">
                              <input value={meterEditForm.smartMeterId}
                                className={meterEditFormErrors.smartMeterId ? 'input-error' : ''}
                                onChange={(e) => { setMeterEditForm({ ...meterEditForm, smartMeterId: e.target.value }); setMeterEditFormErrors((p) => ({ ...p, smartMeterId: '' })); }}
                                placeholder="Smart Meter ID *" />
                              {meterEditFormErrors.smartMeterId && <span className="field-warn">{meterEditFormErrors.smartMeterId}</span>}
                            </div>
                          )}
                          <div className="form-row">
                            <button className="btn-ghost-sm" onClick={() => { setEditingMeterId(null); setMeterEditFormErrors({}); }}>Cancel</button>
                            <button className="btn-primary-sm" onClick={handleMeterEditSave}>Save</button>
                          </div>
                        </div>
                      ) : readingMeterId === m.id ? (
                        /* ── Record Reading Inline ── */
                        <div className="meter-edit-inline">
                          <div className="meter-reading-header">
                            {METER_ICONS[m.meterType] || <Activity size={14} />}
                            <span>Record Reading — {extractDisplayMeterNo(m.meterType, m.meterSerialNo) || 'Lighting'}</span>
                          </div>
                          <div className="ef-field full-width">
                            <label>Reading Value <span className="req-star">*</span></label>
                            <input type="number" step="0.001" value={readingValue}
                              className={readingFormErrors.readingValue ? 'input-error' : ''}
                              onChange={(e) => { setReadingValue(e.target.value); setReadingFormErrors((p) => ({ ...p, readingValue: '' })); }}
                              placeholder="e.g. 1250.5" autoFocus />
                            {readingFormErrors.readingValue && <span className="field-warn">{readingFormErrors.readingValue}</span>}
                          </div>
                          <div className="ef-field full-width">
                            <label>Start Date</label>
                            <input type="date" value={readingStartDate}
                              onChange={(e) => setReadingStartDate(e.target.value)} />
                          </div>
                          <div className="ef-field full-width">
                            <label>End Date <span className="req-star">*</span></label>
                            <input type="date" value={readingEndDate}
                              className={readingFormErrors.readingEndDate ? 'input-error' : ''}
                              onChange={(e) => { setReadingEndDate(e.target.value); setReadingFormErrors((p) => ({ ...p, readingEndDate: '' })); }} />
                            {readingFormErrors.readingEndDate && <span className="field-warn">{readingFormErrors.readingEndDate}</span>}
                          </div>
                          <div className="form-row">
                            <button className="btn-ghost-sm" onClick={() => { setReadingMeterId(null); setReadingFormErrors({}); }}>Cancel</button>
                            <button className="btn-primary-sm" onClick={handleRecordReading}>Save</button>
                          </div>
                        </div>
                      ) : (
                        /* ── Normal Meter Card View ── */
                        <>
                          <div className="meter-info">
                            <div className="meter-detail-grid">
                              <div className="meter-detail-col">
                                <span className="meter-detail-label">Category</span>
                                <span className="meter-detail-value">
                                  {METER_CATEGORIES.find((c) => c.value === m.meterType)?.label || m.meterType.replace(/_/g, ' ')}
                                </span>
                              </div>
                              <div className="meter-detail-col">
                                <span className="meter-detail-label">Meter No</span>
                                <span className="meter-detail-value">
                                  {extractDisplayMeterNo(m.meterType, m.meterSerialNo) || '—'}
                                </span>
                              </div>
                              {(() => {
                                const displayNo = extractDisplayMeterNo(m.meterType, m.meterSerialNo);
                                const isLightingCard = isUnmeteredLightingSerial(m.meterType, m.meterSerialNo);
                                const setup = displayNo
                                  ? (meterSetupsData?.data || []).find((s) => s.meterNo && s.meterNo.trim().toLowerCase() === displayNo.toLowerCase())
                                  : isLightingCard
                                    ? (meterSetupsData?.data || []).find(
                                        (s) => s.meterType === 'lighting' && s.floor?.floorNumber === unit?.floorNumber,
                                      )
                                    : undefined;
                                const typeLabel = isLightingCard
                                  ? 'Lighting Meter'
                                  : setup
                                    ? (METER_TYPES.find((t) => t.value === setup.meterType)?.label || setup.meterType.replace(/_/g, ' '))
                                    : '';
                                const hasMaintOrWatt = setup?.maintenanceFee != null && setup.maintenanceFee !== '';
                                const isLightingSetup = isLightingCard || setup?.meterType === 'lighting';
                                const baseCur = currencyOptions.find((cr) => cr.isBaseCurrency)?.currency || currencyOptions[0]?.baseCurrency || '';
                                const maintOrWattValue = hasMaintOrWatt
                                  ? isLightingSetup
                                    ? `${Number(setup!.maintenanceFee).toLocaleString(undefined, { maximumFractionDigits: 2 })} W`
                                    : `${Number(setup!.maintenanceFee).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${baseCur ? ` ${baseCur}` : ''}`
                                  : '';
                                return (
                                  <>
                                    {typeLabel && (
                                      <div className="meter-detail-col">
                                        <span className="meter-detail-label">Meter Type</span>
                                        <span className="meter-detail-value">{typeLabel}</span>
                                      </div>
                                    )}
                                    {hasMaintOrWatt && (
                                      <div className="meter-detail-col">
                                        <span className="meter-detail-label">{isLightingSetup ? 'Total Watt' : 'Maintenance Fee'}</span>
                                        <span className="meter-detail-value">{maintOrWattValue}</span>
                                      </div>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                            {(m.meterProvider || m.location || m.installedAt) && (
                              <div className="meter-extra-row">
                                {m.meterProvider && <span className="meter-extra-item"><span className="meter-detail-label">Provider</span> {m.meterProvider}</span>}
                                {m.location && <span className="meter-extra-item"><span className="meter-detail-label">Location</span> {m.location}</span>}
                                {m.installedAt && <span className="meter-extra-item"><span className="meter-detail-label">Installed</span> {new Date(m.installedAt).toLocaleDateString()}</span>}
                              </div>
                            )}
                            {m.lastReading !== null && (
                              <div className="meter-last-reading">
                                <span className="mlr-label">Last Reading</span>
                                <span className="mlr-value">{Number(m.lastReading).toLocaleString()}</span>
                                {(m.lastReadingStartDate || m.lastReadingDate) && (
                                  <span className="mlr-date">
                                    {m.lastReadingStartDate && new Date(m.lastReadingStartDate).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}
                                    {m.lastReadingStartDate && m.lastReadingDate && ' – '}
                                    {m.lastReadingDate && new Date(m.lastReadingDate).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}
                                  </span>
                                )}
                              </div>
                            )}
                            {m.isSmartMeter && <span className="smart-badge">Smart{m.smartMeterId ? ` · ${m.smartMeterId}` : ''}</span>}
                          </div>
                          <PermissionGuard permission="meter.update">
                            <div className="meter-actions">
                              <button className="meter-action-btn" title="Record Reading"
                                onClick={() => {
                                  setReadingMeterId(m.id);
                                  setReadingFormErrors({});
                                  setReadingValue(m.lastReading != null ? String(m.lastReading) : '');
                                  setReadingStartDate(m.lastReadingStartDate ? m.lastReadingStartDate.split('T')[0] : '');
                                  setReadingEndDate(m.lastReadingDate ? m.lastReadingDate.split('T')[0] : formatLocalIsoDate());
                                }}>
                                <Activity size={12} />
                              </button>
                              <button className="meter-action-btn" title="Edit Meter" onClick={() => handleMeterEdit(m)}>
                                <Pencil size={12} />
                              </button>
                              <PermissionGuard permission="meter.delete">
                                <button className="meter-delete" onClick={async () => {
                                  try { await deleteMeter({ propertyId, unitId, meterId: m.id }).unwrap(); toast.success('Removed'); }
                                  catch { toast.error('Failed'); }
                                }}><Trash2 size={13} /></button>
                              </PermissionGuard>
                            </div>
                          </PermissionGuard>
                        </>
                      )}
                    </div>
                  ))
              }
            </div>
          )}

          {/* ═══ CHARGES TAB ═══ */}
          {activeTab === 'charges' && (
            <div className="drawer-charges">

              {/* Add Charge button */}
              <PermissionGuard permission="unit.update">
                <button
                  className="btn-add-meter"
                  onClick={() => {
                    setAddingCharge(!addingCharge);
                    setChargeFormErrors({});
                    setChargeForm({ chargeTypeId: '', calculationType: 'fixed', rate: '', amount: '', startDate: '' });
                  }}
                ><Plus size={14} /> New</button>
              </PermissionGuard>

              {/* Add Charge form */}
              {addingCharge && (
                <div className="charge-inline-form">
                  <div className="charge-inline-fields">
                    <ChargeTypeBrowser
                      variant="line"
                      chargeTypes={chargeTypes}
                      value={chargeForm.chargeTypeId}
                      onChange={(ctId) => {
                        setChargeForm({ ...chargeForm, chargeTypeId: ctId });
                        setChargeFormErrors((p) => ({ ...p, chargeTypeId: '' }));
                      }}
                      error={Boolean(chargeFormErrors.chargeTypeId)}
                      clearable
                      placeholder="Charge type…"
                    />
                    <select
                      className="charge-calc-select"
                      value={chargeForm.calculationType}
                      onChange={(e) => {
                        const nextCalc = e.target.value as 'fixed' | 'per_sqft';
                        setChargeFormErrors((p) => ({ ...p, rate: '', amount: '' }));
                        if (nextCalc === 'per_sqft') {
                          const nextRate = chargeForm.rate || chargeForm.amount;
                          setChargeForm({
                            ...chargeForm,
                            calculationType: 'per_sqft',
                            rate: nextRate,
                            amount: computePerSqftAmount(nextRate),
                          });
                        } else {
                          setChargeForm({
                            ...chargeForm,
                            calculationType: 'fixed',
                            amount: chargeForm.amount || chargeForm.rate,
                          });
                        }
                      }}
                    >
                      <option value="fixed">Fixed</option>
                      <option value="per_sqft">Per Sqft</option>
                    </select>
                    {chargeForm.calculationType === 'per_sqft' ? (
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder={unitCurrency ? `Rate / sqft (${unitCurrency})` : 'Rate / sqft'}
                        value={chargeForm.rate}
                        className={chargeFormErrors.rate ? 'input-error' : ''}
                        onChange={(e) => {
                          const nextRate = e.target.value;
                          setChargeFormErrors((p) => ({ ...p, rate: '' }));
                          setChargeForm({
                            ...chargeForm,
                            rate: nextRate,
                            amount: computePerSqftAmount(nextRate),
                          });
                        }}
                      />
                    ) : (
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder={unitCurrency ? `Amount (${unitCurrency})` : 'Amount'}
                        value={chargeForm.amount}
                        className={chargeFormErrors.amount ? 'input-error' : ''}
                        onChange={(e) => {
                          setChargeFormErrors((p) => ({ ...p, amount: '' }));
                          setChargeForm({ ...chargeForm, amount: e.target.value });
                        }}
                      />
                    )}
                  </div>
                  {activeUnitLease && (
                    <div className="charge-schedule-date-row">
                      <label className="charge-schedule-date-label">
                        <span>
                          Start / Billing Date <span className="charge-req-star">*</span>
                        </span>
                        <span className="charge-schedule-lease-hint">
                          {activeUnitLease.leaseNumber} ({activeLeaseMinDate} – {activeLeaseMaxDate})
                        </span>
                      </label>
                      <input
                        type="date"
                        value={chargeForm.startDate}
                        min={activeLeaseMinDate || undefined}
                        max={activeLeaseMaxDate || undefined}
                        className={`charge-date-input ${chargeFormErrors.startDate ? 'input-error' : ''}`}
                        onChange={(e) => {
                          setChargeFormErrors((p) => ({ ...p, startDate: '' }));
                          setChargeForm({ ...chargeForm, startDate: e.target.value });
                        }}
                      />
                    </div>
                  )}
                  {(chargeFormErrors.chargeTypeId || chargeFormErrors.rate || chargeFormErrors.amount || chargeFormErrors.startDate) && (
                    <span className="field-warn">
                      {chargeFormErrors.chargeTypeId || chargeFormErrors.rate || chargeFormErrors.amount || chargeFormErrors.startDate}
                    </span>
                  )}
                  {chargeForm.calculationType === 'per_sqft' && (
                    <div className="charge-calc-preview">
                      {unitAreaSqft > 0 ? (
                        <span>
                          Total Amount: <strong>{fmtChargeMoney(chargeForm.amount || 0)}</strong>
                          <span className="charge-calc-sub"> ({fmtChargeMoney(chargeForm.rate || 0)} / sqft × {unitAreaSqft.toLocaleString()} sqft)</span>
                        </span>
                      ) : (
                        <span className="charge-calc-warn">
                          Unit Area (sqft) is 0 — please set Area (sqft) in the Info tab
                        </span>
                      )}
                    </div>
                  )}
                  <div className="charge-inline-actions">
                    <button className="btn-ghost-sm" onClick={() => { setAddingCharge(false); setChargeFormErrors({}); }}>Cancel</button>
                    <button
                      className="btn-primary-sm"
                      onClick={handleAddCharge}
                      disabled={savingCharge}
                    >{savingCharge ? 'Saving…' : 'Save'}</button>
                  </div>
                </div>
              )}

              {/* Charges list */}
              {unitCharges.length === 0 ? (
                <div className="empty-sm">No charges assigned to this unit</div>
              ) : (
                unitCharges.map((c) => (
                  <div key={c.id} className="charge-card">
                    {editingChargeId === c.id ? (
                      /* ── Inline Edit Form ── */
                      <div className="charge-inline-form">
                        <div className="charge-inline-fields">
                          <ChargeTypeBrowser
                            variant="line"
                            chargeTypes={chargeTypesData?.data || []}
                            value={chargeEditForm.chargeTypeId}
                            onChange={() => {}}
                            disabled
                            placeholder="Charge type…"
                          />
                          <select
                            className="charge-calc-select"
                            value={chargeEditForm.calculationType}
                            onChange={(e) => {
                              const nextCalc = e.target.value as 'fixed' | 'per_sqft';
                              setChargeEditFormErrors((p) => ({ ...p, rate: '', amount: '' }));
                              if (nextCalc === 'per_sqft') {
                                const nextRate = chargeEditForm.rate || chargeEditForm.amount;
                                setChargeEditForm({
                                  ...chargeEditForm,
                                  calculationType: 'per_sqft',
                                  rate: nextRate,
                                  amount: computePerSqftAmount(nextRate),
                                });
                              } else {
                                setChargeEditForm({
                                  ...chargeEditForm,
                                  calculationType: 'fixed',
                                  amount: chargeEditForm.amount || chargeEditForm.rate,
                                });
                              }
                            }}
                          >
                            <option value="fixed">Fixed</option>
                            <option value="per_sqft">Per Sqft</option>
                          </select>
                          {chargeEditForm.calculationType === 'per_sqft' ? (
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder={unitCurrency ? `Rate / sqft (${unitCurrency})` : 'Rate / sqft'}
                              value={chargeEditForm.rate}
                              className={chargeEditFormErrors.rate ? 'input-error' : ''}
                              onChange={(e) => {
                                const nextRate = e.target.value;
                                setChargeEditFormErrors((p) => ({ ...p, rate: '' }));
                                setChargeEditForm({
                                  ...chargeEditForm,
                                  rate: nextRate,
                                  amount: computePerSqftAmount(nextRate),
                                });
                              }}
                            />
                          ) : (
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder={unitCurrency ? `Amount (${unitCurrency})` : 'Amount'}
                              value={chargeEditForm.amount}
                              className={chargeEditFormErrors.amount ? 'input-error' : ''}
                              onChange={(e) => {
                                setChargeEditFormErrors((p) => ({ ...p, amount: '' }));
                                setChargeEditForm({ ...chargeEditForm, amount: e.target.value });
                              }}
                            />
                          )}
                        </div>
                        {(chargeEditFormErrors.chargeTypeId || chargeEditFormErrors.rate || chargeEditFormErrors.amount) && (
                          <span className="field-warn">
                            {chargeEditFormErrors.chargeTypeId || chargeEditFormErrors.rate || chargeEditFormErrors.amount}
                          </span>
                        )}
                        {chargeEditForm.calculationType === 'per_sqft' && (
                          <div className="charge-calc-preview">
                            {unitAreaSqft > 0 ? (
                              <span>
                                Total Amount: <strong>{fmtChargeMoney(chargeEditForm.amount || 0)}</strong>
                                <span className="charge-calc-sub"> ({fmtChargeMoney(chargeEditForm.rate || 0)} / sqft × {unitAreaSqft.toLocaleString()} sqft)</span>
                              </span>
                            ) : (
                              <span className="charge-calc-warn">
                                Unit Area (sqft) is 0 — please set Area (sqft) in the Info tab
                              </span>
                            )}
                          </div>
                        )}
                        <div className="charge-inline-actions">
                          <button className="btn-ghost-sm" onClick={() => { setEditingChargeId(null); setChargeEditFormErrors({}); }}>Cancel</button>
                          <button
                            className="btn-primary-sm"
                            onClick={handleChargeEditSave}
                            disabled={savingChargeEdit}
                          >{savingChargeEdit ? 'Saving…' : 'Save'}</button>
                        </div>
                      </div>
                    ) : (
                      /* ── Normal Card View ── */
                      <>
                        <div className="charge-card-info">
                          <div className="charge-card-header-row">
                            <span className="charge-card-name">{c.chargeType.name}</span>
                            <span className={`charge-calc-badge ${c.calculationType === 'per_sqft' ? 'per-sqft' : 'fixed'}`}>
                              {c.calculationType === 'per_sqft' ? 'Per Sqft' : 'Fixed'}
                            </span>
                          </div>
                          <div className="charge-card-amount-row">
                            <span className="charge-card-amount">{fmtChargeMoney(c.amount)}</span>
                            {c.calculationType === 'per_sqft' && (
                              <span className="charge-card-formula">
                                ({fmtChargeMoney(c.rate ?? 0)} / sqft × {unitAreaSqft.toLocaleString()} sqft)
                              </span>
                            )}
                          </div>
                        </div>
                        <PermissionGuard permission="unit.update">
                          <div className="charge-actions">
                            <button
                              className="meter-action-btn"
                              title="Edit charge"
                              onClick={() => handleChargeEdit(c)}
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              className="meter-delete"
                              title="Remove charge"
                              onClick={() => handleDeleteCharge(c.id)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </PermissionGuard>
                      </>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* ═══ UNIT PHOTO TAB ═══ */}
          {activeTab === 'floor_plan' && (
            <div className="drawer-floorplan">
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                style={{ display: 'none' }}
                onChange={handleFloorPlanUpload}
              />

              {unit.floorPlanUrl ? (
                <div className="fp-preview">
                  {isUnitPhotoImage(unit.floorPlanUrl) ? (
                    <CachedUnitPhoto
                      photoUrl={unit.floorPlanUrl}
                      alt="Unit photo"
                      wrapperAs="div"
                      wrapperClassName="fp-image-frame"
                      imgClassName="fp-image"
                      skeletonClassName="fp-image-skeleton"
                      skeletonChildren={<FileImage size={28} />}
                      loading="eager"
                      forceLoading={uploading}
                    />
                  ) : (
                    <div className="fp-pdf-card">
                      <FileImage size={32} />
                      <span>Unit Photo (PDF)</span>
                      <a
                        href={resolveUnitAssetHref(unit.floorPlanUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="fp-open-link"
                      >
                        <ExternalLink size={12} /> Open
                      </a>
                    </div>
                  )}
                  <div className="fp-actions">
                    <PermissionGuard permission="unit.update">
                      <button className="btn-fp-replace" onClick={() => fileInputRef.current?.click()} disabled={uploading || deletingPhoto}>
                        <Upload size={13} /> {uploading ? 'Uploading…' : 'Replace'}
                      </button>
                      <button
                        className="btn-fp-remove"
                        onClick={handleFloorPlanDelete}
                        disabled={uploading || deletingPhoto}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '6px 12px',
                          borderRadius: 6,
                          border: '1px solid rgba(239, 68, 68, 0.35)',
                          background: 'rgba(239, 68, 68, 0.08)',
                          color: '#ef4444',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        <Trash2 size={13} /> {deletingPhoto ? 'Removing…' : 'Remove'}
                      </button>
                    </PermissionGuard>
                  </div>
                </div>
              ) : uploading ? (
                <div className="fp-preview">
                  <CachedUnitPhoto
                    photoUrl={null}
                    alt="Uploading unit photo"
                    wrapperAs="div"
                    wrapperClassName="fp-image-frame"
                    imgClassName="fp-image"
                    skeletonClassName="fp-image-skeleton"
                    skeletonChildren={<FileImage size={28} />}
                  />
                </div>
              ) : (
                <div className="fp-empty">
                  <FileImage size={36} />
                  <p>No unit photo uploaded</p>
                  <PermissionGuard permission="unit.update">
                    <button className="btn-fp-upload" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
                      <Upload size={13} /> {uploading ? 'Uploading…' : 'Upload Unit Photo'}
                    </button>
                  </PermissionGuard>
                  <span className="fp-hint">PDF, PNG, or JPEG — max 10MB</span>
                </div>
              )}
            </div>
          )}

          {/* ═══ LEASES TAB ═══ */}
          {activeTab === 'leases' && (
            <div className="drawer-leases">
              {unit.leases.length === 0
                ? <div className="empty-sm">No leases for this unit</div>
                : unit.leases.map((lease) => {
                    const tenantName = lease.tenant.tenantType === 'corporate'
                      ? lease.tenant.companyName
                      : `${lease.tenant.firstName ?? ''} ${lease.tenant.lastName ?? ''}`.trim();
                    const isActive = lease.status === 'active';
                    return (
                      <div key={lease.id} className={`lease-card ${isActive ? 'active' : ''}`}>
                        <div className="lease-card-header">
                          <span className="lease-number">{lease.leaseNumber}</span>
                          <span className={`lease-status ls-${lease.status}`}>{lease.status}</span>
                        </div>
                        <div className="lease-tenant">
                          {tenantName || lease.tenant.email || 'Unknown tenant'}
                        </div>
                        <div className="lease-details">
                          <div className="lease-detail-row">
                            <CalendarDays size={11} />
                            <span>{new Date(lease.startDate).toLocaleDateString()} → {new Date(lease.endDate).toLocaleDateString()}</span>
                          </div>
                          <div className="lease-detail-row">
                            <span className="lease-term">{lease.leaseTermMonths} mo</span>
                            <span className="lease-rent" title={`${lease.currency} ${Number(lease.rentAmount).toLocaleString()}/${lease.billingCycle}`}>
                              {lease.currency} {formatCompactAmount(lease.rentAmount)}
                              <span className="lease-cycle">/{lease.billingCycle}</span>
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })
              }
            </div>
          )}

          {/* ═══ HISTORY TAB ═══ */}
          {activeTab === 'history' && (() => {
            type HistoryEvent = { id: string; at: string; filterStart: string; filterEnd: string; meterType?: string; node: ReactNode };

            const statusEvents: HistoryEvent[] = unit.statusHistory.map((h) => ({
              id: `status-${h.id}`,
              at: h.changedAt,
              filterStart: h.changedAt,
              filterEnd: h.changedAt,
              node: (
                <div key={`status-${h.id}`} className="history-item-sm">
                  <div className="history-dot-sm" style={{ background: STATUS_COLORS[h.toStatus] }} />
                  <div>
                    <div className="history-change-sm">
                      {h.fromStatus ? <span>{h.fromStatus.replace(/_/g, ' ')} →</span> : null}
                      <span style={{ color: STATUS_COLORS[h.toStatus] }}>{h.toStatus.replace(/_/g, ' ')}</span>
                    </div>
                    {h.reason && <div className="history-reason-sm">{h.reason}</div>}
                    <div className="history-meta-sm">
                      {h.changedByUser?.profile
                        ? `${h.changedByUser.profile.firstName} ${h.changedByUser.profile.lastName}`
                        : h.changedByUser?.email}
                      · {new Date(h.changedAt).toLocaleString()}
                    </div>
                  </div>
                </div>
              ),
            }));

            const meterEvents: HistoryEvent[] = unit.meterReadingHistory.map((r) => {
              const typeLabel = METER_CATEGORIES.find((c) => c.value === r.meterType)?.label || r.meterType.replace(/_/g, ' ');
              return {
                id: `meter-${r.id}`,
                at: r.recordedAt,
                filterStart: r.startDate || r.endDate || r.recordedAt,
                filterEnd: r.endDate || r.startDate || r.recordedAt,
                meterType: r.meterType,
                node: (
                  <div key={`meter-${r.id}`} className="history-item-sm">
                    <div className="history-dot-sm history-dot-meter" />
                    <div>
                      <div className="history-change-sm">
                        {METER_ICONS[r.meterType] || <Activity size={12} />}
                        <span>Meter Reading</span>
                        <span className="history-meter-type">· {typeLabel}</span>
                      </div>
                      <div className="history-reason-sm">
                        {extractDisplayMeterNo(r.meterType, r.meterSerialNo) || 'Lighting'} — {Number(r.readingValue).toLocaleString()}
                        {(r.startDate || r.endDate) && (
                          <> ({r.startDate ? new Date(r.startDate).toLocaleDateString() : '—'} – {r.endDate ? new Date(r.endDate).toLocaleDateString() : '—'})</>
                        )}
                      </div>
                      <div className="history-meta-sm">
                        {r.recordedByUser?.profile
                          ? `${r.recordedByUser.profile.firstName} ${r.recordedByUser.profile.lastName}`
                          : r.recordedByUser?.email}
                        · {new Date(r.recordedAt).toLocaleString()}
                      </div>
                    </div>
                  </div>
                ),
              };
            });

            // ── Charge History Events ──
            const chargeHistory = unit.unitChargeHistory || [];

            const chargeEvents: HistoryEvent[] = chargeHistory.map((h) => {
              const isModified = h.action === 'modified';
              const amountNew = fmtChargeMoney(h.amount);
              const amountOld = h.oldAmount ? fmtChargeMoney(h.oldAmount) : null;
              return {
                id: `charge-${h.id}`,
                at: h.changedAt,
                filterStart: h.changedAt,
                filterEnd: h.changedAt,
                node: (
                  <div key={`charge-${h.id}`} className="history-item-sm">
                    <div className="history-dot-sm" style={{ background: isModified ? '#f59e0b' : '#10b981' }} />
                    <div>
                      <div className="history-change-sm">
                        <span style={{ color: isModified ? '#f59e0b' : '#10b981', fontWeight: 600, textTransform: 'capitalize' }}>
                          {isModified ? 'Modified' : 'Added'}
                        </span>
                        <span className="history-meter-type">· {h.chargeType.name}</span>
                      </div>
                      <div className="history-reason-sm">
                        {isModified && amountOld
                          ? <>{amountOld} → <strong>{amountNew}</strong></>
                          : <strong>{amountNew}</strong>
                        }
                      </div>
                      <div className="history-meta-sm">
                        {h.changedByUser?.profile
                          ? `${h.changedByUser.profile.firstName} ${h.changedByUser.profile.lastName}`
                          : h.changedByUser?.email}
                        · {new Date(h.changedAt).toLocaleString()}
                      </div>
                    </div>
                  </div>
                ),
              };
            });

            // ── Add New Meter Events (from meters[].createdAt) ──
            const newMeterEvents: HistoryEvent[] = unit.meters.map((m) => {
              const catLabel = METER_CATEGORIES.find((c) => c.value === m.meterType)?.label || m.meterType.replace(/_/g, ' ');
              const createdAt = (m as any).createdAt as string;
              return {
                id: `new-meter-${m.id}`,
                at: createdAt,
                filterStart: createdAt,
                filterEnd: createdAt,
                node: (
                  <div key={`new-meter-${m.id}`} className="history-item-sm">
                    <div className="history-dot-sm" style={{ background: '#6366f1' }} />
                    <div>
                      <div className="history-change-sm">
                        <Plus size={12} />
                        <span style={{ color: '#6366f1', fontWeight: 600 }}>Meter Added</span>
                        <span className="history-meter-type">· {catLabel}</span>
                      </div>
                      <div className="history-reason-sm">
                        {extractDisplayMeterNo(m.meterType, m.meterSerialNo) || 'Lighting'}
                        {m.installedAt && (
                          <> · Installed {new Date(m.installedAt).toLocaleDateString()}</>
                        )}
                        {m.meterProvider && <> · {m.meterProvider}</>}
                      </div>
                      <div className="history-meta-sm">
                        {createdAt ? new Date(createdAt).toLocaleString() : '—'}
                      </div>
                    </div>
                  </div>
                ),
              };
            });

            const sortDesc = (a: HistoryEvent, b: HistoryEvent) => new Date(b.at).getTime() - new Date(a.at).getTime();
            statusEvents.sort(sortDesc);
            meterEvents.sort(sortDesc);
            chargeEvents.sort(sortDesc);
            newMeterEvents.sort(sortDesc);

            const fromTime = historyFromDate ? new Date(`${historyFromDate}T00:00:00.000Z`).getTime() : null;
            const toTime = historyToDate ? new Date(`${historyToDate}T23:59:59.999Z`).getTime() : null;
            const inRange = (e: HistoryEvent) => {
              const startT = new Date(e.filterStart).getTime();
              const endT = new Date(e.filterEnd).getTime();
              return (fromTime === null || endT >= fromTime) && (toTime === null || startT <= toTime);
            };

            const allEventsByFilter: Record<string, HistoryEvent[]> = {
              status:    statusEvents,
              meter:     meterEvents,
              charge:    chargeEvents,
              new_meter: newMeterEvents,
            };

            const shown = (allEventsByFilter[historyFilter] || [])
              .filter(inRange)
              .filter((e) => historyFilter !== 'meter' || historyMeterCategory === 'all' || e.meterType === historyMeterCategory);

            const emptyLabels: Record<string, string> = {
              status:    'No status history',
              meter:     'No meter readings recorded',
              charge:    'No charge history',
              new_meter: 'No meters added yet',
            };
            const emptyLabel = emptyLabels[historyFilter] || 'No history';

            return (
              <div>
                <div className="history-filter-row">
                  <select className="history-type-select" value={historyFilter}
                    onChange={(e) => setHistoryFilter(e.target.value as 'status' | 'meter' | 'charge' | 'new_meter')}>
                    <option value="status">Status History</option>
                    <option value="meter">Meter Reading History</option>
                    <option value="charge">Charge History</option>
                    <option value="new_meter">Add New Meter</option>
                  </select>
                  {historyFilter === 'meter'
                    ? (
                      <select className="history-type-select history-category-select" value={historyMeterCategory}
                        onChange={(e) => setHistoryMeterCategory(e.target.value)}>
                        <option value="all">All</option>
                        {METER_CATEGORIES.map((c) => (
                          <option key={c.value} value={c.value}>{c.label}</option>
                        ))}
                      </select>
                    )
                    : (
                      <select className="history-type-select history-type-select-spacer" disabled aria-hidden="true" tabIndex={-1} value="all">
                        <option value="all">All</option>
                      </select>
                    )
                  }
                  <div className="history-clear-spacer" aria-hidden="true" />
                </div>
                <div className="history-date-filter">
                  <div className="ef-field">
                    <label>From</label>
                    <input type="date" value={historyFromDate} max={historyToDate || undefined}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v && historyToDate && v > historyToDate) return;
                        setHistoryFromDate(v);
                      }} />
                  </div>
                  <div className="ef-field">
                    <label>To</label>
                    <input type="date" value={historyToDate} min={historyFromDate || undefined}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v && historyFromDate && v < historyFromDate) return;
                        setHistoryToDate(v);
                      }} />
                  </div>
                  <button
                    className={`btn-ghost-sm history-date-clear${(historyFromDate || historyToDate) ? '' : ' history-date-clear-hidden'}`}
                    disabled={!(historyFromDate || historyToDate)}
                    onClick={() => { setHistoryFromDate(''); setHistoryToDate(''); }}>Clear</button>
                </div>
                <div className="drawer-history">
                  {shown.length === 0
                    ? <div className="empty-sm">{(historyFromDate || historyToDate) ? 'No history in this date range' : emptyLabel}</div>
                    : shown.map((e) => e.node)
                  }
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* ── Billing Schedule Sync Confirm Modal ── */}
      {syncConfirmPending && (() => {
        const { chargeId, chargeTypeId, calculationType, rate, amount, chargeName } = syncConfirmPending;
        const affectedSchedules = unitBillingSchedules.filter(
          (s: any) => (s.status === 'active' || s.status === 'confirmed') && s.chargeType?.id === chargeTypeId
        );
        return (
          <div className="modal-overlay">
            <div className="modal-box" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <span>Update Billing Schedules?</span>
                <button onClick={() => setSyncConfirmPending(null)}><X size={18} /></button>
              </div>
              <div className="modal-body">
                <p style={{ marginBottom: '0.75rem' }}>
                  <strong>{affectedSchedules.length}</strong> active billing schedule{affectedSchedules.length !== 1 ? 's' : ''} for <strong>{chargeName}</strong> will be affected. Update their amounts too?
                </p>
                <div className="sync-schedule-list">
                  {affectedSchedules.map((s: any) => {
                    const tenantName = s.tenant
                      ? (s.tenant.tenantType === 'company' ? s.tenant.companyName : `${s.tenant.firstName || ''} ${s.tenant.lastName || ''}`.trim())
                      : '—';
                    const scheduleLabel = s.lease?.leaseNumber || 'Unit Schedule';
                    return (
                      <div key={s.id} className="sync-schedule-item">
                        <div className="sync-schedule-info">
                          <span className="sync-schedule-lease">
                            {scheduleLabel}{s.status === 'confirmed' ? ' (Confirmed → Active)' : ''}
                          </span>
                          <span className="sync-schedule-tenant">{tenantName}</span>
                        </div>
                        <div className="sync-schedule-amount">
                          <span className="sync-amount-old">{fmtChargeMoney(s.amount)}</span>
                          <span className="sync-amount-arrow">→</span>
                          <span className="sync-amount-new">{fmtChargeMoney(amount)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="modal-footer">
                <button className="btn-ghost" onClick={() => setSyncConfirmPending(null)}>Cancel</button>
                <button
                  className="btn-ghost"
                  disabled={savingChargeEdit}
                  onClick={() => executeChargeUpdate(chargeId, { chargeTypeId, calculationType, rate, amount, syncSchedules: false })}
                >
                  Update Charge Only
                </button>
                <button
                  className="btn-primary"
                  disabled={savingChargeEdit}
                  onClick={() => executeChargeUpdate(chargeId, { chargeTypeId, calculationType, rate, amount, syncSchedules: true })}
                >
                  {savingChargeEdit ? 'Saving…' : 'Update Billing Schedules Too'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Status change modal */}
      {statusModal && (() => {
        const reasonRequired = ['maintenance', 'not_for_rent'].includes(newStatus);
        const activeLease = (unit?.status === 'occupied' && newStatus === 'available')
          ? unit?.leases?.find((l) => l.status === 'active')
          : null;
        const tenantName = activeLease?.tenant
          ? (activeLease.tenant.tenantType === 'corporate'
              ? activeLease.tenant.companyName
              : `${activeLease.tenant.firstName ?? ''} ${activeLease.tenant.lastName ?? ''}`.trim())
          : '';
        const holdsShop = unit?.status === 'occupied' || unit?.status === 'reserved';
        const clearsShopIdentity = holdsShop && newStatus !== 'occupied' && newStatus !== 'reserved';
        const canConfirm = (!reasonRequired || statusReason.trim().length > 0) && (!activeLease || confirmLeaseTermination);

        return (
          <div className="modal-overlay">
            <div className="modal-box" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>Change Status</h3>
                <button onClick={() => { setStatusModal(false); setConfirmLeaseTermination(false); }}><X size={18} /></button>
              </div>
              <div className="modal-body">
                <p>→ <strong style={{ color: STATUS_COLORS[newStatus] }}>{newStatus.replace(/_/g, ' ')}</strong></p>

                {activeLease && (
                  <div className="lease-term-warning-box" style={{
                    background: 'var(--warning-bg)',
                    border: '1px solid var(--warning-border)',
                    borderRadius: '8px',
                    padding: '12px 14px',
                    margin: '12px 0',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--warning)', fontWeight: 600, fontSize: '0.85rem' }}>
                      <AlertCircle size={17} style={{ flexShrink: 0 }} />
                      <span>Active Lease Warning</span>
                    </div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-primary)', lineHeight: 1.5 }}>
                      This unit currently has an active lease (<strong style={{ color: 'var(--warning)' }}>{activeLease.leaseNumber}</strong>
                      {tenantName ? ` · ${tenantName}` : ''}).
                      Changing status to <strong>Available</strong> will automatically <strong>terminate</strong> this active lease effective today.
                    </div>
                    <label style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '8px',
                      marginTop: '4px',
                      cursor: 'pointer',
                      fontSize: '0.8rem',
                      fontWeight: 500,
                      color: 'var(--text-primary)',
                    }}>
                      <input
                        type="checkbox"
                        style={{ marginTop: '3px', cursor: 'pointer', accentColor: 'var(--accent, #10b981)' }}
                        checked={confirmLeaseTermination}
                        onChange={(e) => setConfirmLeaseTermination(e.target.checked)}
                      />
                      <span>I understand that active lease #{activeLease.leaseNumber} will be automatically terminated.</span>
                    </label>
                  </div>
                )}

                {clearsShopIdentity && (
                  <div style={{
                    background: 'var(--danger-bg, rgba(185,28,28,0.08))',
                    border: '1px solid var(--danger-border, rgba(185,28,28,0.35))',
                    borderRadius: '8px',
                    padding: '10px 14px',
                    margin: '12px 0',
                    display: 'flex',
                    gap: '8px',
                    alignItems: 'flex-start',
                    fontSize: '0.8rem',
                    lineHeight: 1.5,
                    color: 'var(--text-primary)',
                  }}>
                    <AlertCircle size={17} style={{ flexShrink: 0, color: 'var(--danger, #b91c1c)', marginTop: 1 }} />
                    <span>
                      The <strong>shop name, logo and shopfront image</strong> (and trade category) of this unit will be
                      <strong> permanently deleted</strong> and cannot be restored.
                    </span>
                  </div>
                )}

                <label>
                  Reason {reasonRequired
                    ? <span className="reason-required">* required</span>
                    : <span className="reason-optional">(optional)</span>
                  }
                </label>
                <textarea
                  rows={3}
                  placeholder={reasonRequired ? 'Please provide a reason…' : 'Reason for change...'}
                  value={statusReason}
                  onChange={(e) => setStatusReason(e.target.value)}
                  className={reasonRequired && !statusReason.trim() ? 'reason-error' : ''}
                />
                {newStatus === 'maintenance' && (
                  <div className="est-completion">
                    <label>Estimated Completion <span className="reason-optional">(optional)</span></label>
                    <input
                      type="date"
                      value={estimatedCompletion}
                      onChange={(e) => setEstimatedCompletion(e.target.value)}
                      min={formatLocalIsoDate()}
                    />
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button className="btn-ghost" onClick={() => { setStatusModal(false); setConfirmLeaseTermination(false); }}>Cancel</button>
                <button
                  className="btn-primary"
                  onClick={handleStatusChange}
                  disabled={!canConfirm}
                  style={activeLease ? { background: 'var(--btn-danger-bg, #b91c1c)', borderColor: 'var(--btn-danger-bg, #b91c1c)' } : undefined}
                >
                  {activeLease ? 'Terminate Lease & Make Available' : 'Confirm'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </>
  );
}

/* ── Shared sub-components ───────────────────── */

function InfoItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="info-item">
      <span className="info-label">{label}</span>
      <span className="info-value capitalize">{value}</span>
    </div>
  );
}

function EditField({ label, value, onChange, type = 'text', placeholder, maxLength, hasError, error }: {
  label: string; value: string | number; onChange: (v: string) => void; type?: string; placeholder?: string; maxLength?: number; hasError?: boolean; error?: string;
}) {
  return (
    <div className="ef-field">
      <label>{label}</label>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        className={hasError ? 'input-error' : ''}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && <span className="field-warn">{error}</span>}
    </div>
  );
}

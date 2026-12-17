import { z } from 'zod';

const dateString = z.string().refine((val) => !isNaN(Date.parse(val)), { message: 'Invalid date' });

// ── Charge Categories ─────────────────────────

export const createChargeCategorySchema = z.object({
  body: z.object({
    propertyId: z.string().uuid().nullish(),
    code: z.string().min(1).max(50),
    description: z.string().max(255).optional(),
    monthly: z.boolean().optional(),
  }),
});

export const updateChargeCategorySchema = z.object({
  body: z.object({
    propertyId: z.string().uuid().nullish(),
    code: z.string().min(1).max(50).optional(),
    description: z.string().max(255).optional(),
    monthly: z.boolean().optional(),
    isActive: z.boolean().optional(),
  }),
});

// ── Charge Types ──────────────────────────────

export const createChargeTypeSchema = z.object({
  body: z.object({
    propertyId: z.string().uuid().nullish(),
    code: z.string().min(1).max(50),
    name: z.string().min(1).max(150),
    category: z.string().min(1).max(50), // code of a ChargeCategory — see charge-categories
    glAccountCode: z.string().max(50).nullish(),
    departmentCenterId: z.string().uuid().nullish(),
    costCenterId: z.string().uuid().nullish(),
    isTaxable: z.boolean().optional(),
    taxRate: z.number().min(0).max(1).optional(),
  }),
});

// ── Meter Setup ───────────────────────────────

const METER_TYPE_VALUES = ['mepe', 'sub_meter', 'ct_meter', 'water_meter', 'lighting'] as const;

export const createMeterSetupSchema = z.object({
  body: z.object({
    propertyId: z.string().uuid(),
    floorId: z.string().uuid().optional(),
    meterType: z.enum(METER_TYPE_VALUES),
    meterNo: z.string().max(50).optional().default(''),
    mainMeterId: z.string().uuid().optional(),
    horsePower: z.number().optional(),
    unitLostPct: z.number().min(0).max(100).optional(),
    category: z.enum(['lighting', 'water', 'aircon', 'aircon_lighting', 'lighting_telenor']),
    chargeTypeId: z.string().uuid(),
    factor: z.number().optional(),
    maintenanceFee: z.number().optional(),
    usageType: z.enum(['tenant_used', 'common_used', 'office_used']).optional(),
    rate: z.number().optional(),
    calculationType: z.enum(['per_unit', 'fixed']).optional(),
  })
    .refine((data) => data.meterType !== 'sub_meter' || !!data.mainMeterId, {
      message: 'Main meter is required for sub meters',
      path: ['mainMeterId'],
    })
    .refine((data) => data.meterType === 'lighting' || data.meterNo.trim().length > 0, {
      message: 'Meter number is required',
      path: ['meterNo'],
    }),
});


export const updateMeterSetupSchema = z.object({
  body: z.object({
    propertyId: z.string().uuid().optional(),
    floorId: z.string().uuid().nullable().optional(),
    meterType: z.enum(METER_TYPE_VALUES).optional(),
    meterNo: z.string().max(50).optional(),
    mainMeterId: z.string().uuid().nullable().optional(),
    horsePower: z.number().optional(),
    unitLostPct: z.number().min(0).max(100).optional(),
    category: z.enum(['lighting', 'water', 'aircon', 'aircon_lighting', 'lighting_telenor']).optional(),
    chargeTypeId: z.string().uuid().nullable().optional(),
    factor: z.number().optional(),
    maintenanceFee: z.number().optional(),
    usageType: z.enum(['tenant_used', 'common_used', 'office_used']).optional(),
    rate: z.number().nullable().optional(),
    calculationType: z.enum(['per_unit', 'fixed']).optional(),
    isActive: z.boolean().optional(),
  })
    .refine((data) => data.meterType !== 'sub_meter' || !!data.mainMeterId, {
      message: 'Main meter is required for sub meters',
      path: ['mainMeterId'],
    })
    .refine(
      (data) => !data.meterType || data.meterType === 'lighting' || data.meterNo === undefined || data.meterNo.trim().length > 0,
      {
        message: 'Meter number is required',
        path: ['meterNo'],
      },
    ),
});

export const updateChargeTypeSchema = z.object({
  body: z.object({
    propertyId: z.string().uuid().nullish(),
    code: z.string().min(1).max(50).optional(),
    name: z.string().min(1).max(150).optional(),
    category: z.string().min(1).max(50).optional(), // code of a ChargeCategory — see charge-categories
    glAccountCode: z.string().max(50).nullish(),
    departmentCenterId: z.string().uuid().nullish(),
    costCenterId: z.string().uuid().nullish(),
    isTaxable: z.boolean().optional(),
    taxRate: z.number().min(0).max(1).optional(),
    isActive: z.boolean().optional(),
  }),
});

// ── Currency Rates ─────────────────────────────

export const createCurrencyRateSchema = z.object({
  body: z.object({
    propertyId: z.string().uuid(),
    currency: z.string().min(1).max(10),
    description: z.string().max(100).optional(),
    symbol: z.string().max(5).optional(),
    isBaseCurrency: z.boolean().optional(),
    operator: z.enum(['multiply', 'divide']).optional(),
    rate: z.number().positive().optional(),
    effectiveDate: dateString.optional(),
    remarks: z.string().max(255).optional(),
  }),
});

export const updateCurrencyRateSchema = z.object({
  body: z.object({
    currency: z.string().min(1).max(10).optional(),
    description: z.string().max(100).optional(),
    symbol: z.string().max(5).optional(),
    isBaseCurrency: z.boolean().optional(),
    operator: z.enum(['multiply', 'divide']).optional(),
    rate: z.number().positive().optional(),
    effectiveDate: dateString.optional(),
    remarks: z.string().max(255).optional(),
    isActive: z.boolean().optional(),
  }),
});

// ── Billing Schedules ─────────────────────────

export const createBillingScheduleSchema = z.object({
  body: z.object({
    propertyId: z.string().uuid(),
    unitId: z.string().uuid().optional(),
    tenantId: z.string().uuid(),
    leaseId: z.string().uuid().optional(),
    departmentCenterId: z.string().uuid().nullable().optional(),
    costCenterId: z.string().uuid().nullable().optional(),
    chargeTypeId: z.string().uuid(),
    description: z.string().max(500).optional(),
    amount: z.number().min(0),
    quantity: z.number().min(0.001).optional(),
    currency: z.string().length(3).optional(),
    billingCycle: z.enum(['monthly', 'quarterly', 'semi_annual', 'tri_quarterly', 'annual', 'one_time']).optional(),
    billingDay: z.number().int().min(1).max(28).optional(),
    paymentDueDays: z.number().int().min(1).max(90).optional(),
    startDate: dateString,
    endDate: dateString.optional(),
    isTemporary: z.boolean().optional(),
    notes: z.string().optional(),
  }),
});

export const confirmBillingSchedulesSchema = z.object({
  body: z.object({
    asOfDate: dateString,
    action: z.enum(['confirm', 'unconfirm']).optional(),
    propertyId: z.string().uuid().optional(),
    currency: z.string().length(3).optional(),
    floorNumber: z.number().int().optional(),
    category: z.string().min(1).optional(),
    scheduleIds: z.array(z.string().uuid()).optional(),
    currentBillStartDate: dateString.optional(),
    currentBillEndDate: dateString.optional(),
  }).superRefine((data, ctx) => {
    const action = data.action ?? 'confirm';
    if (action === 'confirm') {
      if (!data.currentBillStartDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['currentBillStartDate'],
          message: 'Billing Period From date is required when confirming schedules',
        });
      }
      if (!data.currentBillEndDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['currentBillEndDate'],
          message: 'Billing Period To date is required when confirming schedules',
        });
      }
      if (data.currentBillStartDate && data.currentBillEndDate) {
        const from = new Date(data.currentBillStartDate);
        const to = new Date(data.currentBillEndDate);
        if (from > to) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['currentBillEndDate'],
            message: 'Billing Period To must be on or after Billing Period From',
          });
        }
      }
    }
  }),
});

export const updateBillingScheduleSchema = z.object({
  body: z.object({
    chargeTypeId: z.string().uuid().optional(),
    propertyId: z.string().uuid().optional(),
    tenantId: z.string().uuid().optional(),
    unitId: z.string().uuid().nullable().optional(),
    leaseId: z.string().uuid().nullable().optional(),
    departmentCenterId: z.string().uuid().nullable().optional(),
    costCenterId: z.string().uuid().nullable().optional(),
    currency: z.string().length(3).optional(),
    billingCycle: z.enum(['monthly', 'quarterly', 'semi_annual', 'tri_quarterly', 'annual', 'one_time']).optional(),
    description: z.string().max(500).optional(),
    amount: z.number().min(0).optional(),
    quantity: z.number().min(0.001).optional(),
    billingDay: z.number().int().min(1).max(28).optional(),
    paymentDueDays: z.number().int().min(1).max(90).optional(),
    startDate: dateString.optional(),
    endDate: dateString.nullable().optional(),
    isTemporary: z.boolean().optional(),
    notes: z.string().optional(),
  }),
});

// ── Invoices ──────────────────────────────────

export const createInvoiceSchema = z.object({
  body: z.object({
    propertyId: z.string().uuid(),
    unitId: z.string().uuid().optional().nullable(),
    tenantId: z.string().uuid(),
    leaseId: z.string().uuid().optional().nullable(),
    departmentCenterId: z.string().uuid().optional().nullable(),
    costCenterId: z.string().uuid().optional().nullable(),
    invoiceDate: dateString,
    dueDate: dateString,
    periodFrom: dateString.optional().nullable(),
    periodTo: dateString.optional().nullable(),
    billType: z.enum(['monthly', 'rental', 'deposit', 'other']).optional().nullable(),
    currency: z.string().length(3).optional(),
    currencyRate: z.number().optional().nullable(),
    secondRef: z.string().max(100).optional().nullable(),
    notes: z.string().optional().nullable(),
    lines: z.array(z.object({
      chargeTypeId: z.string().uuid(),
      description: z.string().min(1).max(500),
      quantity: z.number().min(0).optional(),
      unitPrice: z.number().min(0),
      maintenanceFee: z.number().min(0).optional(),
      taxRate: z.number().min(0).max(1).optional(),
      discountPct: z.number().min(0).max(100).optional(),
    })).min(1, 'At least one line item is required'),
  }),
});

export const updateInvoiceSchema = createInvoiceSchema;

export const bulkIssueInvoicesSchema = z.object({
  body: z.object({
    invoiceIds: z.array(z.string().uuid()).min(1, 'Select at least one draft invoice to issue'),
  }),
});

export const voidInvoiceSchema = z.object({
  body: z.object({
    reason: z.string().min(1, 'Void reason is required'),
  }),
});

export const createCreditNoteSchema = z.object({
  body: z.object({
    creditReason: z.string().min(1, 'Credit reason is required'),
    lines: z.array(z.object({
      chargeTypeId: z.string().uuid(),
      description: z.string().min(1).max(500),
      quantity: z.number().min(0.001).optional(),
      unitPrice: z.number().min(0),
      taxRate: z.number().min(0).max(1).optional(),
    })).min(1),
  }),
});

// ── Penalty Config ────────────────────────────

export const createPenaltyConfigSchema = z.object({
  body: z.object({
    propertyId: z.string().uuid().optional(),
    chargeTypeId: z.string().uuid().optional(),
    gracePeriodDays: z.number().int().min(0).max(90),
    penaltyType: z.enum(['percentage', 'fixed_amount', 'percentage_per_day', 'tiered']),
    penaltyValue: z.number().min(0),
    maxPenaltyPct: z.number().min(0).max(100).optional(),
    compound: z.boolean().optional(),
    tieredConfig: z.any().optional(),
  }),
});

// ── Tax Config ────────────────────────────────

export const createTaxConfigSchema = z.object({
  body: z.object({
    taxName: z.string().min(1).max(50),
    taxRate: z.number().min(0).max(1),
    appliesTo: z.array(z.string()).optional(),
    effectiveFrom: dateString,
    effectiveTo: dateString.optional(),
  }),
});

import { z } from 'zod';

const dateString = z.string().refine((val) => !isNaN(Date.parse(val)), {
  message: 'Invalid date format',
});

// ── Leads ──────────────────────────────────

export const createLeadSchema = z.object({
  body: z.object({
    propertyId: z.string().uuid().optional(),
    firstName: z.string().min(1, 'First name is required').optional(),
    lastName: z.string().min(1).optional(),
    companyName: z.string().optional(),
    email: z.string().email('Invalid email').transform((v) => v.toLowerCase()).optional(),
    phone: z.string().optional(),
    mobile: z.string().optional(),
    unitTypePreference: z.string().optional(),
    minAreaSqft: z.number().positive().optional(),
    maxAreaSqft: z.number().positive().optional(),
    moveInDate: dateString.optional(),
    budgetMin: z.number().min(0).max(9999999999999.99, 'Budget exceeds maximum allowed value').optional(),
    budgetMax: z.number().min(0).max(9999999999999.99, 'Budget exceeds maximum allowed value').optional(),
    leaseTermMonths: z.number().min(1).max(120).optional(),
    address: z.string().nullable().optional(),
    applicantDate: z.union([dateString, z.literal('')]).nullable().optional(),
    shopName: z.string().max(255).nullable().optional(),
    businessType: z.string().max(100).nullable().optional(),
    doorType: z.string().max(50).nullable().optional(),
    productPlan: z.string().max(50).nullable().optional(),
    priority: z.enum(['low', 'medium', 'high']).optional(),
    source: z.enum(['website', 'walk_in', 'referral', 'agent', 'portal']).optional(),
    campaignId: z.string().uuid().optional(),
    assignedTo: z.string().uuid().optional(),
    notes: z.string().optional(),
    tags: z.array(z.string()).optional(),
  }),
});

export const updateLeadSchema = z.object({
  body: z.object({
    propertyId: z.string().uuid().optional(),
    firstName: z.string().nullable().optional(),
    lastName: z.string().nullable().optional(),
    companyName: z.string().nullable().optional(),
    email: z.string().email('Invalid email').transform((v) => v.toLowerCase()).nullable().optional(),
    phone: z.string().nullable().optional(),
    mobile: z.string().nullable().optional(),
    unitTypePreference: z.string().nullable().optional(),
    minAreaSqft: z.number().positive().nullable().optional(),
    maxAreaSqft: z.number().positive().nullable().optional(),
    moveInDate: z.union([dateString, z.literal('')]).nullable().optional(),
    budgetMin: z.number().min(0).max(9999999999999.99, 'Budget exceeds maximum allowed value').nullable().optional(),
    budgetMax: z.number().min(0).max(9999999999999.99, 'Budget exceeds maximum allowed value').nullable().optional(),
    leaseTermMonths: z.number().min(1).max(120).nullable().optional(),
    address: z.string().nullable().optional(),
    applicantDate: z.union([dateString, z.literal('')]).nullable().optional(),
    shopName: z.string().max(255).nullable().optional(),
    businessType: z.string().max(100).nullable().optional(),
    doorType: z.string().max(50).nullable().optional(),
    productPlan: z.string().max(50).nullable().optional(),
    priority: z.enum(['low', 'medium', 'high']).optional(),
    source: z.string().nullable().optional(),
    campaignId: z.string().uuid().nullable().optional(),
    assignedTo: z.string().uuid().nullable().optional(),
    notes: z.string().nullable().optional(),
    tags: z.array(z.string()).optional(),
  }),
});

export const updateStageSchema = z.object({
  body: z.object({
    stage: z.enum([
      'new', 'contacted', 'viewing_scheduled', 'viewed',
      'offer_sent', 'negotiating', 'lease_signed', 'lost', 'duplicate',
    ]),
    reason: z.string().optional(),
  }),
});

export const convertLeadSchema = z.object({
  body: z.object({
    leaseId: z.string().uuid('Invalid lease ID').optional(),
    tenantId: z.string().uuid('Invalid tenant ID'),
  }),
});

// ── Viewings ───────────────────────────────

export const createViewingSchema = z.object({
  body: z.object({
    unitId: z.string().uuid().optional(),
    propertyId: z.string().uuid().optional(),
    scheduledAt: dateString,
    durationMinutes: z.number().min(15).max(240).optional(),
    agentId: z.string().uuid().optional(),
  }),
});

export const updateViewingSchema = z.object({
  body: z.object({
    scheduledAt: dateString.optional(),
    durationMinutes: z.number().min(15).max(240).optional(),
    agentId: z.string().uuid().optional(),
    status: z.enum(['scheduled', 'completed', 'no_show', 'cancelled']).optional(),
  }),
});

export const completeViewingSchema = z.object({
  body: z.object({
    outcome: z.enum(['interested', 'not_interested', 'undecided']),
    agentNotes: z.string().optional(),
  }),
});

// ── Activities ─────────────────────────────

export const createActivitySchema = z.object({
  body: z.object({
    activityType: z.enum(['note', 'call', 'email', 'viewing', 'stage_change']),
    description: z.string().min(1, 'Description is required'),
    metadata: z.record(z.any()).optional(),
  }),
});

// ── Campaigns ──────────────────────────────

export const createCampaignSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, 'Campaign name is required').max(25, 'Campaign name must be 25 characters or fewer'),
    propertyId: z.string().uuid().optional(),
    channel: z.enum(['facebook', 'google_ads', 'email', 'portal', 'other']).optional(),
    budget: z.number().min(0).optional(),
    startDate: dateString.optional(),
    endDate: dateString.optional(),
    status: z.enum(['active', 'paused', 'completed']).optional(),
  }),
});

export const updateCampaignSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, 'Campaign name is required').max(25, 'Campaign name must be 25 characters or fewer').optional(),
    propertyId: z.string().uuid().optional(),
    channel: z.string().optional(),
    budget: z.number().min(0).optional(),
    startDate: dateString.optional(),
    endDate: dateString.optional(),
    status: z.enum(['active', 'paused', 'completed']).optional(),
  }),
});

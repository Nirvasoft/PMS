import { prisma } from '../../../common/database';
import { AppError } from '../../../common/errors';

function sanitizeCompanySettings<T extends { settings?: unknown }>(company: T): T {
  if (!company.settings || typeof company.settings !== 'object') return company;
  const settingsObj = { ...(company.settings as Record<string, unknown>) };
  if (settingsObj.aiConfig && typeof settingsObj.aiConfig === 'object') {
    const aiCfg = { ...(settingsObj.aiConfig as Record<string, unknown>) };
    const hasKey = Boolean(aiCfg.geminiApiKeyEncrypted);
    delete aiCfg.geminiApiKeyEncrypted;
    aiCfg.hasDbApiKey = hasKey;
    settingsObj.aiConfig = aiCfg;
  }
  return { ...company, settings: settingsObj };
}

/** Settings keys that encode plan limits (e.g. maxProperties) or the subscription plan itself. */
function isPlanControlledSettingKey(key: string): boolean {
  return key === 'subscriptionPlan' || /^max[A-Z]/.test(key);
}

export class CompaniesService {
  /** Get company by ID with subsidiary tree */
  async findById(companyId: string) {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      include: {
        subsidiaries: {
          select: { id: true, name: true, companyType: true, isActive: true, country: true },
          orderBy: { name: 'asc' },
        },
        _count: {
          select: {
            branches: true,
            regions: true,
            businessUnits: true,
            properties: { where: { deletedAt: null } },
            users: { where: { deletedAt: null } },
          },
        },
      },
    });
    if (!company) throw AppError.notFound('Company');
    return sanitizeCompanySettings(company);
  }

  /** Update company details */
  async update(companyId: string, dto: Record<string, unknown>) {
    // Prevent updating sensitive fields directly
    // isActive / parentId are platform-controlled (suspension, group hierarchy) and must not be self-service.
    const { id, code, createdAt, deletedAt, settings: _settings, isActive: _isActive, parentId: _parentId, ...data } = dto as Record<string, unknown> & {
      id?: string;
      code?: string;
      createdAt?: string;
      deletedAt?: string;
      settings?: unknown;
      isActive?: unknown;
      parentId?: unknown;
    };
    const updated = await prisma.company.update({ where: { id: companyId }, data });
    return sanitizeCompanySettings(updated);
  }

  /**
   * Generate a unique company code from the company name.
   * Strips non-alphanumeric chars, uppercases, truncates to 8 chars,
   * and appends a numeric suffix if the code already exists.
   */
  async generateCode(name: string): Promise<string> {
    const base = name
      .replace(/[^a-zA-Z0-9]/g, '')
      .substring(0, 8)
      .toUpperCase();

    if (!base) return `CO${Date.now().toString(36).toUpperCase().slice(-6)}`;

    // Check if base code is available
    const existing = await prisma.company.findUnique({ where: { code: base } });
    if (!existing) return base;

    // Try appending 2-99
    for (let i = 2; i < 100; i++) {
      const candidate = `${base.substring(0, 17)}${i}`;
      const exists = await prisma.company.findUnique({ where: { code: candidate } });
      if (!exists) return candidate;
    }

    // Fallback: use timestamp
    return `${base.substring(0, 12)}${Date.now().toString(36).toUpperCase().slice(-6)}`;
  }

  /** Update feature flags */
  async updateSettings(companyId: string, settings: Record<string, unknown>) {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { settings: true } });
    if (!company) throw AppError.notFound('Company');

    // Protect aiConfig from being overwritten through generic feature flag updates
    const { aiConfig: _ignoredAiConfig, ...incoming } = settings;
    // Plan-limit / subscription keys are platform-controlled (set at provisioning) and must not be self-service.
    const safeIncoming = Object.fromEntries(
      Object.entries(incoming).filter(([k]) => !isPlanControlledSettingKey(k)),
    );
    const merged = { ...(company.settings as Record<string, unknown>), ...safeIncoming };
    const updated = await prisma.company.update({
      where: { id: companyId },
      data: { settings: merged as unknown as Record<string, string | number | boolean> },
    });
    return sanitizeCompanySettings(updated);
  }

  /** Get company hierarchy (parent + children) */
  async getHierarchy(companyId: string) {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      include: {
        parent: { select: { id: true, name: true, companyType: true } },
        subsidiaries: {
          select: { id: true, name: true, companyType: true, isActive: true, country: true },
          orderBy: { name: 'asc' },
        },
      },
    });
    if (!company) throw AppError.notFound('Company');
    return company;
  }
}

export const companiesService = new CompaniesService();

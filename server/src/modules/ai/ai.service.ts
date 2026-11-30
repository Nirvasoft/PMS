import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { permissionResolver } from '../users/helpers/permission-resolver';
import {
  AI_USE_PERMISSION,
  PMS_KNOWLEDGE_BASE,
  canUserAccessEntry,
  findCurrentTopic,
  findMatchingGuides,
  isSuperAdminRoles,
  type PmsGuideEntry,
} from './pmsKnowledgeBase';
import { matchBusinessRules } from './pmsBusinessRules';
import { aiLiveDataService, type LiveDataSnapshot } from './aiLiveData.service';
import { GEMINI_TOOL_DECLARATIONS, aiToolsService, type AiToolContext } from './aiTools.service';
import { aiConfigService, buildGeminiGenerateUrl, DEFAULT_GEMINI_MODEL } from './aiConfig.service';

export interface AiChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiActionLink {
  label: string;
  path: string;
  allowed: boolean;
  section: string;
  permissionHint?: string;
}

export interface AiAskResponse {
  reply: string;
  mode: 'gemini' | 'fallback';
  model: string | null;
  usedLiveData: boolean;
  scopeLabel: string;
  actions: AiActionLink[];
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: {
    id?: string;
    name: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    id?: string;
    name: string;
    response: Record<string, unknown>;
  };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

const MYANMAR_CHAR_REGEX = /[\u1000-\u109F]/;
const EXPLICIT_MYANMAR_REQUEST = /\b(mm|myanmar|burmese)\s*(lang|language)?\b/i;
const GREETING_REGEX = /^(hi|hello|hey|good morning|good afternoon|good evening|thanks|thank you|မင်္ဂလာပါ|ဟယ်လို|ကျေးဇူး)[\s!.,?]*$/i;
const OFF_TOPIC_MARKER = '[[OFF_TOPIC]]';

function shouldReplyInMyanmar(message: string, uiLang?: string): boolean {
  if (MYANMAR_CHAR_REGEX.test(message)) return true;
  if (EXPLICIT_MYANMAR_REQUEST.test(message)) return true;
  if (uiLang === 'my' && message.trim().length <= 24) return true;
  return false;
}

function buildOffTopicRefusal(isMy: boolean): string {
  if (isMy) {
    return [
      'တောင်းပန်ပါတယ် — ကျွန်တော်သည် ဤ **PMS (Property Management System)** နှင့် Property Management / Accounting ဆိုင်ရာ မေးခွန်းများကိုသာ ကူညီဖြေကြားပေးနိုင်ပါတယ်။',
      '',
      'အောက်ပါအကြောင်းအရာများကို မေးမြန်းနိုင်ပါတယ်:',
      '- Properties, Floor Setup, P-Units နှင့် အခန်းလွတ် အခြေအနေများ',
      '- Tenants, Leases, Billing Schedules (Review & Confirm) နှင့် Invoices',
      '- Receipts, AR/AP, Finance/GL, Meter Records, Reports နှင့် Roles & Permissions',
    ].join('\n');
  }

  return [
    'Sorry — I can only help with this **PMS (Property Management System)** and related property management or accounting topics.',
    '',
    'Feel free to ask me about:',
    '- Properties, Floor Setup, P-Units, and vacancy/occupancy status',
    '- Tenants, Leases, Billing Schedules (Review & Confirm), and Invoices',
    '- Receipts, AR/AP, Finance/GL, Meter Records, Reports, or Roles & Permissions',
  ].join('\n');
}

function buildActionLinks(
  entries: PmsGuideEntry[],
  userPermissions: string[],
  userRoles: string[],
  isMy: boolean,
  extraActions: AiActionLink[] = [],
): AiActionLink[] {
  const seen = new Set<string>();
  const actions: AiActionLink[] = [];

  for (const extra of extraActions) {
    if (seen.has(extra.path)) continue;
    seen.add(extra.path);
    actions.push(extra);
  }

  for (const entry of entries) {
    if (seen.has(entry.route)) continue;
    seen.add(entry.route);
    const allowed = canUserAccessEntry(entry, userPermissions, userRoles);
    actions.push({
      label: isMy ? entry.titleMy : entry.title,
      path: entry.route,
      allowed,
      section: entry.section,
      permissionHint: allowed ? undefined : entry.permissions[0],
    });
  }
  return actions.slice(0, 3);
}

function buildFallbackReply(
  message: string,
  matched: PmsGuideEntry[],
  userPermissions: string[],
  userRoles: string[],
  isMy: boolean,
  liveSnapshot?: LiveDataSnapshot,
): { reply: string; isOffTopic: boolean } {
  if (GREETING_REGEX.test(message.trim())) {
    return {
      isOffTopic: false,
      reply: isMy
        ? 'မင်္ဂလာပါ! ကျွန်တော်သည် **PMS AI Assistant** ဖြစ်ပါတယ်။ Properties, P-Units, Tenants, Leases, Billing Schedules, Invoices, Receipts, Reports သို့မဟုတ် Permissions များအကြောင်း မေးမြန်းနိုင်ပါတယ်။'
        : 'Hello! I am your **PMS AI Assistant**. Ask me anything about Properties, P-Units, Tenants, Leases, Billing Schedules, Invoices, Receipts, Reports, or Roles & Permissions.',
    };
  }

  if (matched.length === 0 && !liveSnapshot?.usedLiveData) {
    return { isOffTopic: true, reply: buildOffTopicRefusal(isMy) };
  }

  const parts: string[] = [];

  if (liveSnapshot?.usedLiveData) {
    parts.push(isMy ? liveSnapshot.fallbackSummaryMy : liveSnapshot.fallbackSummaryEn);
    if (matched.length > 0) parts.push('');
  }

  const primary = matched[0];
  if (!primary) {
    return { isOffTopic: false, reply: parts.join('\n') };
  }

  const allowed = canUserAccessEntry(primary, userPermissions, userRoles);

  if (isMy) {
    parts.push(
      `**${primary.titleMy}**`,
      primary.summaryMy,
      '',
      '**လုပ်ဆောင်ရန် အဆင့်များ:**',
      ...primary.stepsMy.map((s, i) => `${i + 1}. ${s}`),
    );
    if (!allowed) {
      parts.push(
        '',
        `⚠️ လက်ရှိသင့်အကောင့်တွင် ဤစာမျက်နှာ (${primary.section}) ဝင်ရောက်ခွင့် မရှိသေးပါ။ Admin ဆီတွင် **${primary.permissions[0]}** permission တောင်းခံပေးပါ။`,
      );
    }
    return { isOffTopic: false, reply: parts.join('\n') };
  }

  parts.push(
    `**${primary.title}**`,
    primary.summaryEn,
    '',
    '**Steps:**',
    ...primary.stepsEn.map((s, i) => `${i + 1}. ${s}`),
  );
  if (!allowed) {
    parts.push(
      '',
      `⚠️ Your account does not currently have access to **${primary.section}**. Please ask your Admin to grant \`${primary.permissions[0]}\` permission.`,
    );
  }
  return { isOffTopic: false, reply: parts.join('\n') };
}

function buildDisabledContext(model: string, enabled: boolean, pageTitle: string) {
  return {
    model,
    enabled,
    isUsable: false,
    currentPageTitle: pageTitle,
    scopeLabel: '',
    suggestedQuestions: [] as string[],
  };
}

export class AiAssistantService {
  async getContext(
    user: { sub: string; companyId: string; roles: string[] },
    currentPath?: string,
    uiLang?: string,
    propertyId?: string,
  ) {
    const runtime = await aiConfigService.getRuntimeConfig(user.companyId);
    const currentTopic = findCurrentTopic(currentPath) || PMS_KNOWLEDGE_BASE[0];
    const isMy = uiLang === 'my';
    const currentPageTitle = isMy ? currentTopic.titleMy : currentTopic.title;

    // Fast-path when AI Assistant is disabled or has no Gemini API key configured
    if (!runtime.isUsable) {
      return buildDisabledContext(runtime.model, runtime.enabled, currentPageTitle);
    }

    const permissions = await permissionResolver.getEffectivePermissions(user.sub);
    const hasAiPermission = isSuperAdminRoles(user.roles) || permissions.includes(AI_USE_PERMISSION);
    if (!hasAiPermission) {
      return buildDisabledContext(runtime.model, runtime.enabled, currentPageTitle);
    }

    const scope = await aiLiveDataService.resolveScope(user, propertyId);

    const topicQuestions = isMy ? currentTopic.suggestedQuestionsMy : currentTopic.suggestedQuestionsEn;
    const generalTopic = PMS_KNOWLEDGE_BASE[0];
    const extraQuestions = currentTopic.id === generalTopic.id
      ? []
      : (isMy ? generalTopic.suggestedQuestionsMy.slice(0, 1) : generalTopic.suggestedQuestionsEn.slice(0, 1));

    return {
      model: runtime.model,
      enabled: runtime.enabled,
      isUsable: runtime.isUsable,
      currentPageTitle,
      scopeLabel: scope.scopeLabel,
      suggestedQuestions: [...topicQuestions, ...extraQuestions].slice(0, 4),
    };
  }

  async ask(
    user: { sub: string; companyId: string; roles: string[] },
    input: {
      message: string;
      currentPath?: string;
      propertyId?: string;
      language?: string;
      history?: AiChatTurn[];
    },
  ): Promise<AiAskResponse> {
    const runtime = await aiConfigService.getRuntimeConfig(user.companyId);
    if (!runtime.enabled) {
      throw AppError.forbidden(
        'AI Assistant is disabled for your organization. An administrator can enable it under Organization → Company → Features.',
      );
    }
    if (!runtime.effectiveApiKey) {
      throw AppError.forbidden(
        'Gemini API key is not configured for your organization. An administrator can configure it under Organization → Company → Features.',
      );
    }

    const permissions = await permissionResolver.getEffectivePermissions(user.sub);
    const hasAiPermission = isSuperAdminRoles(user.roles) || permissions.includes(AI_USE_PERMISSION);
    if (!hasAiPermission) {
      throw AppError.forbidden(
        'You do not have permission to use AI Assistant. Please ask your administrator to grant "Use AI Assistant" in Roles & Permissions.',
      );
    }
    const isMy = shouldReplyInMyanmar(input.message, input.language);
    const currentTopic = findCurrentTopic(input.currentPath);
    const matched = findMatchingGuides(input.message, 4);
    const matchedRules = matchBusinessRules(input.message, 3);

    const contextEntries: PmsGuideEntry[] = [...matched];
    if (currentTopic && !contextEntries.some((e) => e.id === currentTopic.id)) {
      contextEntries.unshift(currentTopic);
    }

    const scope = await aiLiveDataService.resolveScope(user, input.propertyId);

    try {
      const geminiResult = await this.callGeminiWithTools({
        user,
        apiKey: runtime.effectiveApiKey,
        configuredModel: runtime.model,
        message: input.message,
        currentPath: input.currentPath,
        currentTopic,
        propertyId: input.propertyId,
        scopeLabel: scope.scopeLabel,
        contextEntries,
        matchedRules,
        userPermissions: permissions,
        uiLang: input.language,
        isMy,
        history: input.history || [],
      });

      return {
        reply: geminiResult.reply,
        mode: 'gemini',
        model: geminiResult.modelUsed,
        usedLiveData: geminiResult.usedLiveData,
        scopeLabel: geminiResult.scopeLabel || scope.scopeLabel,
        actions: geminiResult.isOffTopic
          ? []
          : buildActionLinks(
              matched,
              permissions,
              user.roles,
              isMy,
              geminiResult.toolActions,
            ),
      };
    } catch (err) {
      logger.warn('Gemini API request failed; falling back to built-in PMS knowledge base', {
        error: err instanceof Error ? err.message : String(err),
      });

      let liveSnapshot: LiveDataSnapshot | undefined;
      try {
        liveSnapshot = await aiLiveDataService.getLiveSnapshot(user, permissions, {
          message: input.message,
          currentPath: input.currentPath,
          propertyId: input.propertyId,
        });
      } catch {
        liveSnapshot = undefined;
      }

      const fallback = buildFallbackReply(input.message, matched, permissions, user.roles, isMy, liveSnapshot);
      return {
        reply: fallback.reply,
        mode: 'fallback',
        model: null,
        usedLiveData: Boolean(liveSnapshot?.usedLiveData),
        scopeLabel: liveSnapshot?.scopeLabel || scope.scopeLabel,
        actions: fallback.isOffTopic ? [] : buildActionLinks(matched, permissions, user.roles, isMy),
      };
    }
  }

  private async invokeGeminiOnce(
    apiKey: string,
    modelName: string,
    systemInstruction: string,
    contents: GeminiContent[],
  ): Promise<{ parts: GeminiPart[]; modelUsed: string }> {
    const url = buildGeminiGenerateUrl(modelName, apiKey);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 22_000);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemInstruction }],
          },
          contents,
          tools: [{ functionDeclarations: GEMINI_TOOL_DECLARATIONS }],
          generationConfig: {
            temperature: 0.25,
            maxOutputTokens: 850,
          },
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        const err = new Error(`Gemini (${modelName}) HTTP ${response.status}: ${errBody.slice(0, 220)}`) as Error & { status?: number };
        err.status = response.status;
        throw err;
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: GeminiPart[] };
        }>;
      };

      const parts = data.candidates?.[0]?.content?.parts || [];
      if (parts.length === 0) {
        const err = new Error(`Gemini (${modelName}) returned an empty response`) as Error & { status?: number };
        err.status = 503;
        throw err;
      }

      return { parts, modelUsed: modelName };
    } finally {
      clearTimeout(timeout);
    }
  }

  private async callGeminiWithModelFallback(
    apiKey: string,
    candidateModels: string[],
    systemInstruction: string,
    contents: GeminiContent[],
  ): Promise<{ parts: GeminiPart[]; modelUsed: string }> {
    let lastError: Error | null = null;
    for (const modelName of candidateModels) {
      try {
        return await this.invokeGeminiOnce(apiKey, modelName, systemInstruction, contents);
      } catch (err: any) {
        lastError = err instanceof Error ? err : new Error(String(err));
        const status = err?.status as number | undefined;
        if (status === 404 || status === 429 || status === 503) {
          continue;
        }
        throw lastError;
      }
    }
    throw lastError || new Error('All Gemini models failed');
  }

  private async callGeminiWithTools(params: {
    user: { sub: string; companyId: string; roles: string[] };
    apiKey: string;
    configuredModel: string;
    message: string;
    currentPath?: string;
    currentTopic?: PmsGuideEntry;
    propertyId?: string;
    scopeLabel: string;
    contextEntries: PmsGuideEntry[];
    matchedRules: Array<{ title: string; content: string }>;
    userPermissions: string[];
    uiLang?: string;
    isMy: boolean;
    history: AiChatTurn[];
  }): Promise<{
    reply: string;
    modelUsed: string;
    usedLiveData: boolean;
    scopeLabel: string;
    toolActions: AiActionLink[];
    isOffTopic: boolean;
  }> {
    const {
      user,
      apiKey,
      configuredModel,
      message,
      currentPath,
      currentTopic,
      propertyId,
      scopeLabel,
      contextEntries,
      matchedRules,
      userPermissions,
      uiLang,
      isMy,
      history,
    } = params;

    const allowedCatalog = PMS_KNOWLEDGE_BASE.map((e) => {
      const allowed = canUserAccessEntry(e, userPermissions, user.roles);
      return `- [${allowed ? 'ALLOWED' : 'RESTRICTED'}] ${e.section} -> ${e.title} (${e.route})${allowed ? '' : ` — requires permission: ${e.permissions.join(' or ')}`}`;
    }).join('\n');

    const detailedDocs = contextEntries
      .map((e) => {
        const allowed = canUserAccessEntry(e, userPermissions, user.roles);
        return [
          `### ${e.title} (${e.route}) [${allowed ? 'USER HAS ACCESS' : 'RESTRICTED FOR THIS USER'}]`,
          `Summary: ${e.summaryEn}`,
          `Steps:\n${e.stepsEn.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
        ].join('\n');
      })
      .join('\n\n');

    const rulesBlock = matchedRules.length > 0
      ? [
          '',
          '=== DEEP PMS BUSINESS RULES & TROUBLESHOOTING ===',
          ...matchedRules.map((r) => `### ${r.title}\n${r.content}`),
        ].join('\n')
      : '';

    const systemInstruction = [
      'You are the dedicated in-app AI assistant for a Property Management System (PMS).',
      'STRICT SCOPE GUARDRAIL:',
      '- You MUST ONLY answer questions related to: (1) this PMS system, its menus, workflows, troubleshooting, and live database queries via the provided tools, (2) general Property Management, Real Estate Leasing, Billing, Utility Metering, Facility Maintenance, or Accounting/AR/AP/GL concepts, or (3) brief polite greetings / thanks.',
      '- If the user asks about ANY unrelated topic (such as video games like Mobile Legends, movies, music, sports, cooking, weather, general trivia, politics, or non-PMS software), DO NOT answer the unrelated question and DO NOT call any tools.',
      `- Instead, start your response with the exact token ${OFF_TOPIC_MARKER} on the very first line, followed by a brief polite refusal stating you only assist with this PMS and property/accounting topics, plus 2-3 example PMS questions they can ask.`,
      `Language rule: If the user explicitly asks for a language (e.g. "use mm language", "in Myanmar", "in English"), ALWAYS reply in that requested language. Otherwise reply in Myanmar (Burmese) if the user writes in Myanmar; reply in English if the user writes in English; if ambiguous, match UI language (${uiLang || 'en'}).`,
      'Tool usage rule:',
      '- Whenever the user asks for live counts, lists, occupancy, overdue totals, expiring leases, AR aging, collection rate, AP vendor invoices, expenses, GL journals, maintenance tickets, or specific records (units, tenants, leases, schedules, invoices, receipts, maintenance, AP invoices, roles, users, properties, divisions/departments, positions, branches, charge types, or meters), CALL the appropriate tool instead of guessing.',
      '- If the Active Property Scope has changed from earlier turns in the conversation, NEVER reuse numbers or records from earlier chat history — ALWAYS call the tool again for the current Active Property Scope.',
      '- If a tool returns ACCESS_DENIED or FLOOR_ACCESS_DENIED, politely tell the user they do not currently have permission and should ask their Admin.',
      '- If a tool returns 0 matches, clearly state that no matching records were found in the current property scope.',
      '- Never invent numbers, records, menus, or routes. Always mention the Active Property Scope when reporting live numbers.',
      '- When the user asks for a specific field of a record (e.g. a tenant\'s address, phone, email, NRC/ID, or rent amount), answer directly and concisely with that exact real value from the tool result instead of dumping unrelated fields.',
      '- Keep answers clear, concise, and scannable (use bullet points / numbered steps and bold labels like **Billing -> Schedules -> Review & Confirm**).',
      '',
      `Today's Date: ${new Date().toISOString().split('T')[0]}`,
      `User current route: ${currentPath || '/dashboard'}${currentTopic ? ` (${currentTopic.title})` : ''}`,
      `Active Property Scope: ${scopeLabel}`,
      '',
      '=== USER MENU ACCESS SUMMARY ===',
      allowedCatalog,
      '',
      '=== RELEVANT PMS WORKFLOW GUIDES ===',
      detailedDocs,
      rulesBlock,
    ].join('\n');

    const contents: GeminiContent[] = [
      ...history.slice(-8).map((turn) => ({
        role: (turn.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
        parts: [{ text: turn.content }],
      })),
      {
        role: 'user',
        parts: [{ text: message }],
      },
    ];

    const candidateModels = [...new Set([
      configuredModel,
      DEFAULT_GEMINI_MODEL,
      'gemini-flash-latest',
    ].filter(Boolean))];

    const toolCtx: AiToolContext = {
      user,
      permissions: userPermissions,
      requestedPropertyId: propertyId,
      currentPath,
      isMy,
    };

    let usedLiveData = false;
    let effectiveScopeLabel = scopeLabel;
    const toolActions: AiActionLink[] = [];
    let modelUsed = candidateModels[0];

    const MAX_TOOL_ROUNDS = 3;
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const { parts, modelUsed: used } = await this.callGeminiWithModelFallback(
        apiKey,
        candidateModels,
        systemInstruction,
        contents,
      );
      modelUsed = used;

      const functionCalls = parts.filter((p) => p.functionCall);
      if (functionCalls.length === 0 || round === MAX_TOOL_ROUNDS) {
        const rawText = parts
          .filter((p) => !p.thought && p.text)
          .map((p) => p.text || '')
          .join('')
          .trim();

        if (!rawText) {
          throw new Error(`Gemini (${modelUsed}) returned no text after tool execution`);
        }

        const isOffTopic = rawText.includes(OFF_TOPIC_MARKER);
        const stripped = rawText.replace(OFF_TOPIC_MARKER, '').trim();
        const reply = isOffTopic && isMy && !MYANMAR_CHAR_REGEX.test(stripped)
          ? buildOffTopicRefusal(true)
          : (stripped || buildOffTopicRefusal(isMy));

        return {
          reply,
          modelUsed,
          usedLiveData,
          scopeLabel: effectiveScopeLabel,
          toolActions: isOffTopic ? [] : toolActions,
          isOffTopic,
        };
      }

      // Preserve exact model parts (including any thoughtSignature required by Gemini 3.x / latest)
      contents.push({ role: 'model', parts });

      const responseParts: GeminiPart[] = [];
      for (const callPart of functionCalls) {
        const fc = callPart.functionCall!;
        const exec = await aiToolsService.executeTool(fc.name, fc.args, toolCtx);
        if (exec.usedLiveData) usedLiveData = true;
        if (exec.scopeLabel) effectiveScopeLabel = exec.scopeLabel;
        if (exec.suggestedActions) toolActions.push(...exec.suggestedActions);

        responseParts.push({
          functionResponse: {
            ...(fc.id ? { id: fc.id } : {}),
            name: fc.name,
            response: exec.result,
          },
        });
      }

      contents.push({ role: 'user', parts: responseParts });
    }

    throw new Error('Exceeded maximum AI tool rounds');
  }
}

export const aiAssistantService = new AiAssistantService();

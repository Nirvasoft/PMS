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
import {
  aiLiveDataService,
  detectExplicitLiveDomains,
  hasDomainPermission,
  LIVE_DOMAIN_LABELS,
  type LiveDataSnapshot,
} from './aiLiveData.service';
import {
  aiToolsService,
  getAllowedToolDeclarations,
  type AiToolContext,
} from './aiTools.service';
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

function buildOffTopicRefusal(isMy: boolean, allowedEntries: PmsGuideEntry[] = []): string {
  const allowedTopics = allowedEntries
    .filter((e) => e.id !== 'getting-started')
    .slice(0, 6)
    .map((e) => `- ${isMy ? e.titleMy : e.title}`);

  if (isMy) {
    return [
      'တောင်းပန်ပါတယ် — ကျွန်တော်သည် ဤ **PMS (Property Management System)** တွင် သင့်အကောင့် ဝင်ရောက်ခွင့်ရှိသော Menu များနှင့် ဆိုင်ရာ မေးခွန်းများကိုသာ ကူညီဖြေကြားပေးနိုင်ပါတယ်။',
      ...(allowedTopics.length > 0
        ? ['', 'သင့်အကောင့်ဖြင့် မေးမြန်းနိုင်သော အကြောင်းအရာများ:', ...allowedTopics]
        : []),
    ].join('\n');
  }

  return [
    'Sorry — I can only help with menus and data you have permission to access in this **PMS (Property Management System)**.',
    ...(allowedTopics.length > 0
      ? ['', 'Feel free to ask me about:', ...allowedTopics]
      : []),
  ].join('\n');
}

function buildPermissionDeniedReply(restrictedLabels: string[], isMy: boolean): string {
  const uniqueLabels = [...new Set(restrictedLabels.filter(Boolean))];
  const topicText = uniqueLabels.slice(0, 4).join(', ');

  if (isMy) {
    return topicText
      ? `⚠️ တောင်းပန်ပါတယ် — လက်ရှိသင့်အကောင့်တွင် **${topicText}** အတွက် Menu ဝင်ရောက်ခွင့် (Permission) မရှိသေးပါ။ ထို့ကြောင့် ဤအပိုင်းနှင့်ဆိုင်သော အချက်အလက်နှင့် အသုံးပြုပုံများကို ဖြေကြားပေးနိုင်ခြင်း မရှိပါ။ လိုအပ်ပါက သင့် Administrator ထံတွင် permission တောင်းခံပေးပါ။`
      : '⚠️ တောင်းပန်ပါတယ် — လက်ရှိသင့်အကောင့်တွင် ဤ Menu/Section အတွက် ဝင်ရောက်ခွင့် (Permission) မရှိသေးပါ။ လိုအပ်ပါက သင့် Administrator ထံတွင် permission တောင်းခံပေးပါ။';
  }

  return topicText
    ? `⚠️ Sorry — your account does not currently have menu permission for **${topicText}**. I cannot provide instructions or live data for restricted menus. Please contact your Administrator if you need access.`
    : '⚠️ Sorry — your account does not currently have menu permission for this section. I cannot provide instructions or live data for restricted menus. Please contact your Administrator if you need access.';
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
    if (!extra.allowed) continue;
    if (seen.has(extra.path)) continue;
    seen.add(extra.path);
    actions.push(extra);
  }

  for (const entry of entries) {
    if (seen.has(entry.route)) continue;
    const allowed = canUserAccessEntry(entry, userPermissions, userRoles);
    if (!allowed) continue;
    seen.add(entry.route);
    actions.push({
      label: isMy ? entry.titleMy : entry.title,
      path: entry.route,
      allowed: true,
      section: entry.section,
    });
  }
  return actions.slice(0, 3);
}

function buildFallbackReply(
  message: string,
  matched: PmsGuideEntry[],
  allowedEntries: PmsGuideEntry[],
  userPermissions: string[],
  userRoles: string[],
  isMy: boolean,
  liveSnapshot?: LiveDataSnapshot,
): { reply: string; isOffTopic: boolean; isRestricted?: boolean } {
  if (GREETING_REGEX.test(message.trim())) {
    const allowedTitles = allowedEntries
      .filter((e) => e.id !== 'getting-started')
      .slice(0, 6)
      .map((e) => (isMy ? e.titleMy : e.title));
    const listText = allowedTitles.join(', ');
    return {
      isOffTopic: false,
      reply: isMy
        ? (listText
          ? `မင်္ဂလာပါ! ကျွန်တော်သည် **PMS AI Assistant** ဖြစ်ပါတယ်။ သင့်အကောင့် ဝင်ရောက်ခွင့်ရှိသော ${listText} စသည်တို့အကြောင်း မေးမြန်းနိုင်ပါတယ်။`
          : 'မင်္ဂလာပါ! ကျွန်တော်သည် **PMS AI Assistant** ဖြစ်ပါတယ်။ ဘာကူညီပေးရမလဲ?')
        : (listText
          ? `Hello! I am your **PMS AI Assistant**. Ask me anything about the modules you have access to, such as ${listText}.`
          : 'Hello! I am your **PMS AI Assistant**. How can I help you today?'),
    };
  }

  const allowedMatched = matched.filter((e) => canUserAccessEntry(e, userPermissions, userRoles));
  const restrictedMatched = matched.filter((e) => !canUserAccessEntry(e, userPermissions, userRoles));
  const deniedDomainLabels = (liveSnapshot?.deniedDomains || []).map((d) =>
    isMy ? LIVE_DOMAIN_LABELS[d].my : LIVE_DOMAIN_LABELS[d].en,
  );

  if (allowedMatched.length === 0 && !liveSnapshot?.usedLiveData) {
    if (restrictedMatched.length > 0 || deniedDomainLabels.length > 0) {
      const restrictedLabels = [
        ...restrictedMatched.map((e) => (isMy ? `${e.section} -> ${e.titleMy}` : `${e.section} -> ${e.title}`)),
        ...deniedDomainLabels,
      ];
      return {
        isOffTopic: false,
        isRestricted: true,
        reply: buildPermissionDeniedReply(restrictedLabels, isMy),
      };
    }
    return { isOffTopic: true, reply: buildOffTopicRefusal(isMy, allowedEntries) };
  }

  const parts: string[] = [];

  if (liveSnapshot?.usedLiveData) {
    parts.push(isMy ? liveSnapshot.fallbackSummaryMy : liveSnapshot.fallbackSummaryEn);
    if (allowedMatched.length > 0) parts.push('');
  }

  const primary = allowedMatched[0];
  if (primary) {
    if (isMy) {
      parts.push(
        `**${primary.titleMy}**`,
        primary.summaryMy,
        '',
        '**လုပ်ဆောင်ရန် အဆင့်များ:**',
        ...primary.stepsMy.map((s, i) => `${i + 1}. ${s}`),
      );
    } else {
      parts.push(
        `**${primary.title}**`,
        primary.summaryEn,
        '',
        '**Steps:**',
        ...primary.stepsEn.map((s, i) => `${i + 1}. ${s}`),
      );
    }
  }

  if (restrictedMatched.length > 0 || deniedDomainLabels.length > 0) {
    const restrictedLabels = [
      ...restrictedMatched.map((e) => (isMy ? `${e.section} -> ${e.titleMy}` : `${e.section} -> ${e.title}`)),
      ...deniedDomainLabels,
    ];
    parts.push('', buildPermissionDeniedReply(restrictedLabels, isMy));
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

    const allowedEntries = PMS_KNOWLEDGE_BASE.filter((e) =>
      canUserAccessEntry(e, permissions, user.roles),
    );
    const effectiveCurrentTopic = canUserAccessEntry(currentTopic, permissions, user.roles)
      ? currentTopic
      : allowedEntries[0];

    const effectivePageTitle = effectiveCurrentTopic
      ? (isMy ? effectiveCurrentTopic.titleMy : effectiveCurrentTopic.title)
      : (isMy ? 'PMS AI Assistant' : 'PMS AI Assistant');

    const suggestedSet = new Set<string>();
    const addQuestionsFrom = (entry?: PmsGuideEntry) => {
      if (!entry) return;
      const qs = isMy ? entry.suggestedQuestionsMy : entry.suggestedQuestionsEn;
      for (const q of qs) {
        if (suggestedSet.size >= 4) break;
        suggestedSet.add(q);
      }
    };

    addQuestionsFrom(effectiveCurrentTopic);
    for (const entry of allowedEntries) {
      if (suggestedSet.size >= 4) break;
      if (effectiveCurrentTopic && entry.id === effectiveCurrentTopic.id) continue;
      const qs = isMy ? entry.suggestedQuestionsMy : entry.suggestedQuestionsEn;
      if (qs[0]) suggestedSet.add(qs[0]);
    }

    return {
      model: runtime.model,
      enabled: runtime.enabled,
      isUsable: runtime.isUsable,
      currentPageTitle: effectivePageTitle,
      scopeLabel: scope.scopeLabel,
      suggestedQuestions: Array.from(suggestedSet).slice(0, 4),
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
    const allowedEntries = PMS_KNOWLEDGE_BASE.filter((e) =>
      canUserAccessEntry(e, permissions, user.roles),
    );
    const rawCurrentTopic = findCurrentTopic(input.currentPath);
    const currentTopic = rawCurrentTopic && canUserAccessEntry(rawCurrentTopic, permissions, user.roles)
      ? rawCurrentTopic
      : undefined;

    const matched = findMatchingGuides(input.message, 6);
    const allowedMatched = matched.filter((e) => canUserAccessEntry(e, permissions, user.roles));
    const restrictedMatched = matched.filter((e) => !canUserAccessEntry(e, permissions, user.roles));

    const explicitDomains = detectExplicitLiveDomains(input.message);
    const allowedExplicitDomains = explicitDomains.filter((d) =>
      hasDomainPermission(d, permissions, user.roles),
    );
    const deniedExplicitDomains = explicitDomains.filter(
      (d) => !hasDomainPermission(d, permissions, user.roles),
    );

    const scope = await aiLiveDataService.resolveScope(user, input.propertyId);

    // Layer 1 deterministic permission gate:
    // If the user is asking purely about restricted menu(s) or domain(s) (both how-to and live data),
    // immediately refuse without calling Gemini so restricted knowledge or live data can never leak.
    const specificAllowedMatched = allowedMatched.filter((e) => e.id !== 'getting-started');
    const isPureGreeting = GREETING_REGEX.test(input.message.trim());
    const onlyDeniedDomains = deniedExplicitDomains.length > 0 && allowedExplicitDomains.length === 0;
    const onlyRestrictedGuides =
      restrictedMatched.length > 0 &&
      specificAllowedMatched.length === 0 &&
      allowedExplicitDomains.length === 0;

    if (!isPureGreeting && (onlyDeniedDomains || onlyRestrictedGuides)) {
      const restrictedLabels = [
        ...restrictedMatched.map((e) => (isMy ? `${e.section} -> ${e.titleMy}` : `${e.section} -> ${e.title}`)),
        ...deniedExplicitDomains.map((d) => (isMy ? LIVE_DOMAIN_LABELS[d].my : LIVE_DOMAIN_LABELS[d].en)),
      ];
      return {
        reply: buildPermissionDeniedReply(restrictedLabels, isMy),
        mode: 'fallback',
        model: null,
        usedLiveData: false,
        scopeLabel: scope.scopeLabel,
        actions: [],
      };
    }

    const matchedRules = matchBusinessRules(input.message, permissions, user.roles, 3);

    const contextEntries: PmsGuideEntry[] = [...allowedMatched];
    if (currentTopic && !contextEntries.some((e) => e.id === currentTopic.id)) {
      contextEntries.unshift(currentTopic);
    }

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
        allowedEntries,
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
              allowedMatched,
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

      const fallback = buildFallbackReply(
        input.message,
        matched,
        allowedEntries,
        permissions,
        user.roles,
        isMy,
        liveSnapshot,
      );
      return {
        reply: fallback.reply,
        mode: 'fallback',
        model: null,
        usedLiveData: Boolean(liveSnapshot?.usedLiveData),
        scopeLabel: liveSnapshot?.scopeLabel || scope.scopeLabel,
        actions: fallback.isOffTopic || fallback.isRestricted
          ? []
          : buildActionLinks(allowedMatched, permissions, user.roles, isMy),
      };
    }
  }

  private async invokeGeminiOnce(
    apiKey: string,
    modelName: string,
    systemInstruction: string,
    contents: GeminiContent[],
    toolDeclarations: unknown[],
  ): Promise<{ parts: GeminiPart[]; modelUsed: string }> {
    const url = buildGeminiGenerateUrl(modelName);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 22_000);

    try {
      const payload: Record<string, unknown> = {
        systemInstruction: {
          parts: [{ text: systemInstruction }],
        },
        contents,
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 850,
        },
      };
      if (toolDeclarations.length > 0) {
        payload.tools = [{ functionDeclarations: toolDeclarations }];
      }

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(payload),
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
    toolDeclarations: unknown[],
  ): Promise<{ parts: GeminiPart[]; modelUsed: string }> {
    let lastError: Error | null = null;
    for (const modelName of candidateModels) {
      try {
        return await this.invokeGeminiOnce(apiKey, modelName, systemInstruction, contents, toolDeclarations);
      } catch (err: unknown) {
      const _errObj = (err ?? {}) as { status?: number };
        lastError = err instanceof Error ? err : new Error(String(err));
        const status = _errObj.status as number | undefined;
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
    allowedEntries: PmsGuideEntry[];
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
      allowedEntries,
      matchedRules,
      userPermissions,
      uiLang,
      isMy,
      history,
    } = params;

    const restrictedEntries = PMS_KNOWLEDGE_BASE.filter(
      (e) => !canUserAccessEntry(e, userPermissions, user.roles),
    );
    const toolDeclarations = getAllowedToolDeclarations(userPermissions, user.roles);

    const allowedCatalog = allowedEntries.length > 0
      ? allowedEntries.map((e) => `- [ALLOWED] ${e.section} -> ${e.title} (${e.route})`).join('\n')
      : '- (No module menus granted)';

    const restrictedCatalog = restrictedEntries.length > 0
      ? restrictedEntries.map((e) => `- [RESTRICTED - NO ACCESS] ${e.section} -> ${e.title}`).join('\n')
      : '- (None)';

    const detailedDocs = contextEntries
      .filter((e) => canUserAccessEntry(e, userPermissions, user.roles))
      .map((e) => [
        `### ${e.title} (${e.route})`,
        `Summary: ${e.summaryEn}`,
        `Steps:\n${e.stepsEn.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
      ].join('\n'))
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
      'STRICT MENU PERMISSION GUARDRAIL (HIGHEST PRIORITY):',
      '- You MUST ONLY answer questions (both how-to/workflow instructions AND live data) about PMS menus/modules listed under "ALLOWED PMS MENUS FOR THIS USER".',
      '- If the user asks about ANY menu, section, feature, how-to steps, navigation path, settings, or live data belonging to "RESTRICTED PMS MENUS" (or any PMS module NOT listed under ALLOWED), you MUST STRICTLY REFUSE.',
      '- When refusing a restricted menu/section, politely tell the user that their account does not currently have menu permission for that section and to contact their Administrator. Do NOT explain how that menu works, do NOT list steps, routes, settings, or concepts for it, and do NOT invent or guess data for it.',
      '- If a user asks a mixed question covering both an ALLOWED menu and a RESTRICTED menu, answer ONLY the allowed part and clearly refuse the restricted part.',
      '- Never suggest, recommend, or mention restricted menus in greetings, tips, or follow-ups.',
      'STRICT SCOPE GUARDRAIL:',
      '- You MUST ONLY answer questions related to: (1) the ALLOWED PMS menus, workflows, troubleshooting, and live database queries via the provided tools, or (2) brief polite greetings / thanks.',
      '- If the user asks about ANY unrelated topic (such as video games like Mobile Legends, movies, music, sports, cooking, weather, general trivia, politics, or non-PMS software), DO NOT answer the unrelated question and DO NOT call any tools.',
      `- Instead, start your response with the exact token ${OFF_TOPIC_MARKER} on the very first line, followed by a brief polite refusal stating you only assist with this PMS, plus 2-3 example questions from their ALLOWED PMS menus only.`,
      `Language rule: If the user explicitly asks for a language (e.g. "use mm language", "in Myanmar", "in English"), ALWAYS reply in that requested language. Otherwise reply in Myanmar (Burmese) if the user writes in Myanmar; reply in English if the user writes in English; if ambiguous, match UI language (${uiLang || 'en'}).`,
      'Tool usage rule:',
      '- Whenever the user asks for live counts, lists, or specific records in their ALLOWED modules, CALL the appropriate provided tool instead of guessing.',
      '- If the Active Property Scope has changed from earlier turns in the conversation, NEVER reuse numbers or records from earlier chat history — ALWAYS call the tool again for the current Active Property Scope.',
      '- If a tool returns ACCESS_DENIED, FLOOR_ACCESS_DENIED, or deniedDomains, politely tell the user they do not currently have permission for that section and should ask their Admin. Never fabricate or estimate denied data.',
      '- If a tool returns 0 matches, clearly state that no matching records were found in the current property scope.',
      '- Never invent numbers, records, menus, or routes. Always mention the Active Property Scope when reporting live numbers.',
      '- When the user asks for a specific field of a record (e.g. a tenant\'s address, phone, email, NRC/ID, or rent amount), answer directly and concisely with that exact real value from the tool result instead of dumping unrelated fields.',
      '- Keep answers clear, concise, and scannable (use bullet points / numbered steps and bold labels).',
      '',
      `Today's Date: ${new Date().toISOString().split('T')[0]}`,
      `User current route: ${currentTopic ? `${currentPath || '/dashboard'} (${currentTopic.title})` : (currentPath || '/dashboard')}`,
      `Active Property Scope: ${scopeLabel}`,
      '',
      '=== ALLOWED PMS MENUS FOR THIS USER ===',
      allowedCatalog,
      '',
      '=== RESTRICTED PMS MENUS (STRICTLY FORBIDDEN — DO NOT ANSWER) ===',
      restrictedCatalog,
      '',
      ...(detailedDocs ? ['=== RELEVANT ALLOWED PMS WORKFLOW GUIDES ===', detailedDocs] : []),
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
        toolDeclarations,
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
          ? buildOffTopicRefusal(true, allowedEntries)
          : (stripped || buildOffTopicRefusal(isMy, allowedEntries));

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

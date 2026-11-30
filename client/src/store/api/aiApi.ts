import { createApi } from '@reduxjs/toolkit/query/react';
import { baseQueryWithReauth } from './baseQuery';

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

export interface AiContextResponse {
  model: string;
  enabled: boolean;
  isUsable: boolean;
  currentPageTitle: string;
  scopeLabel: string;
  suggestedQuestions: string[];
}

export interface AiConfigView {
  enabled: boolean;
  model: string;
  hasDbApiKey: boolean;
  maskedDbApiKey: string | null;
  hasEnvFallback: boolean;
  maskedEnvApiKey: string | null;
  effectiveSource: 'company' | 'env' | 'none';
  isUsable: boolean;
  availableModels: Array<{ value: string; label: string }>;
  updatedAt: string | null;
}

export interface UpdateAiConfigPayload {
  enabled?: boolean;
  model?: string;
  geminiApiKey?: string;
  clearApiKey?: boolean;
}

export interface TestAiConfigPayload {
  geminiApiKey?: string;
  model?: string;
}

export interface TestAiConfigResponse {
  ok: boolean;
  model: string;
  latencyMs: number;
  source: 'input' | 'company' | 'env' | 'none';
  message: string;
}

export interface AiAskResponse {
  reply: string;
  mode: 'gemini' | 'fallback';
  model: string | null;
  usedLiveData: boolean;
  scopeLabel: string;
  actions: AiActionLink[];
}

interface ApiResponse<T> {
  success: boolean;
  data: T;
}

export const aiApi = createApi({
  reducerPath: 'aiApi',
  baseQuery: baseQueryWithReauth,
  tagTypes: ['AiConfig'],
  endpoints: (builder) => ({
    getAiContext: builder.query<ApiResponse<AiContextResponse>, { path?: string; language?: string; propertyId?: string }>({
      query: (params) => ({ url: '/ai/context', params }),
      providesTags: ['AiConfig'],
    }),
    getAiConfig: builder.query<ApiResponse<AiConfigView>, void>({
      query: () => ({ url: '/ai/config' }),
      providesTags: ['AiConfig'],
    }),
    updateAiConfig: builder.mutation<ApiResponse<AiConfigView>, UpdateAiConfigPayload>({
      query: (body) => ({ url: '/ai/config', method: 'PUT', body }),
      invalidatesTags: ['AiConfig'],
    }),
    testAiConfig: builder.mutation<ApiResponse<TestAiConfigResponse>, TestAiConfigPayload>({
      query: (body) => ({ url: '/ai/config/test', method: 'POST', body }),
    }),
    askAi: builder.mutation<
      ApiResponse<AiAskResponse>,
      { message: string; currentPath?: string; propertyId?: string; language?: 'en' | 'my' | 'th'; history?: AiChatTurn[] }
    >({
      query: (body) => ({ url: '/ai/ask', method: 'POST', body }),
    }),
  }),
});

export const {
  useGetAiContextQuery,
  useGetAiConfigQuery,
  useUpdateAiConfigMutation,
  useTestAiConfigMutation,
  useAskAiMutation,
} = aiApi;

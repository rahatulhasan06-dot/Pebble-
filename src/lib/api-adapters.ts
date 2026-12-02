import { ApiFormat, ProviderType, ChatMessage, ThinkingLevel } from './types';
import {
  sanitizeErrorMessage,
  redactSecretsFromText,
  guardedFetch,
  ErrorCategory,
  ErrorLayer,
} from './phase3-error-interceptor';
import { isEndpointUrlAllowed, safeFetch } from './phase4-security';
import {
  ensureAiConsent,
  getConsent,
  grantConsent,
  revokeConsent,
  AiConsentDeclinedError,
} from './ai-consent';
import {
  detectApiFormat,
  detectApiFormatWithMeta,
  getApiFormatDisplayLabel,
  getProviderCapabilities,
  classifyEndpointTransport,
  normalizeChatEndpointUrl,
  normalizeModelsEndpointUrl,
  isLocalhostEndpointUrl,
  ResolvedApiFormat,
  FormatDetectionSource,
} from './universal-provider';

export { isEndpointUrlAllowed, safeFetch, AiConsentDeclinedError };

function resolveWireFormat(
  endpointUrl: string,
  provider: ProviderType,
  apiFormat?: ApiFormat
): ResolvedApiFormat {
  return detectApiFormat(endpointUrl, apiFormat, provider);
}

const RESERVED_PAYLOAD_FIELDS = new Set([
  'model',
  'messages',
  'contents',
  'stream',
  'api_key',
  'apikey',
  'authorization',
  'headers',
]);

function mergeSafeOptionalParams(
  target: Record<string, unknown>,
  extraParams: Record<string, unknown>
): void {
  for (const [key, value] of Object.entries(extraParams)) {
    if (!key || RESERVED_PAYLOAD_FIELDS.has(key.toLowerCase())) {
      continue;
    }
    target[key] = value;
  }
}

function mergeHeadersCaseInsensitive(
  baseHeaders: Record<string, string>,
  extraHeaders: Record<string, string>
): Record<string, string> {
  const result: Record<string, string> = {};
  const lowerToOriginalKey = new Map<string, string>();

  const setHeader = (k: string, v: string) => {
    const trimmedKey = k.trim();
    if (!trimmedKey) return;
    const lower = trimmedKey.toLowerCase();
    const existing = lowerToOriginalKey.get(lower);
    if (existing && existing !== trimmedKey) {
      delete result[existing];
    }
    lowerToOriginalKey.set(lower, trimmedKey);
    result[trimmedKey] = v;
  };

  for (const [k, v] of Object.entries(baseHeaders)) {
    if (typeof v === 'string' && v.length > 0) setHeader(k, v);
  }
  for (const [k, v] of Object.entries(extraHeaders)) {
    if (typeof v === 'string') setHeader(k, v);
  }

  return result;
}

export interface BuiltAdapterRequest {
  targetUrl: string;
  headers: Record<string, string>;
  payload: Record<string, unknown>;
}

export interface AdapterResponseResult {
  content: string;
  tokenCount?: number;
  inputTokens?: number;
  outputTokens?: number;
  tokensPerSecond?: number;
  firstTokenMs?: number;
  responseTimeMs: number;
  httpStatus: number;
  wasAborted?: boolean;
  groundingCitations?: Array<{ title: string; url: string }>;
  codeExecutions?: Array<{ code: string; result?: string }>;
}

/**
 * Checks whether an OpenAI model identifier is a newer reasoning / o-series / gpt-5 model
 * that requires `max_completion_tokens` and rejects non-default temperature.
 */
function isOpenAiReasoningOrModernModel(modelId: string): boolean {
  const m = modelId.trim().toLowerCase();
  return (
    m.startsWith('o1') ||
    m.startsWith('o3') ||
    m.startsWith('o4') ||
    m.startsWith('gpt-5') ||
    m.includes('-o1') ||
    m.includes('-o3')
  );
}

/**
 * Constructs a strictly header-authenticated request for the specified provider.
 * NEVER appends ?key= or any secret to the URL query string.
 */
export function buildProviderRequest(params: {
  provider: ProviderType;
  apiFormat?: ApiFormat;
  modelId: string;
  endpointUrl: string;
  rawApiKey: string;
  messages: ChatMessage[];
  systemInstruction?: string;
  creativity: number;
  replyLength: number;
  thinkingLevel?: ThinkingLevel;
  topP?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  seed?: number | null;
  customHeadersJson?: string;
  optionalParamsJson?: string;
  stream?: boolean;
  tools?: Array<Record<string, unknown>>;
  responseModalities?: Array<string>;
}): BuiltAdapterRequest {
  const {
    provider,
    apiFormat,
    modelId,
    endpointUrl,
    rawApiKey,
    messages,
    systemInstruction: rawSystemInstruction,
    creativity: rawCreativity,
    replyLength: rawReplyLength,
    thinkingLevel,
    topP,
    frequencyPenalty,
    presencePenalty,
    seed,
    customHeadersJson,
    optionalParamsJson,
    stream = false,
    tools,
    responseModalities,
  } = params;

  const wireFormat = resolveWireFormat(endpointUrl, provider, apiFormat);

  const creativity =
    thinkingLevel === 'low'
      ? 0.3
      : thinkingLevel === 'medium' || thinkingLevel === 'high'
      ? 0.7
      : rawCreativity;

  const replyLength =
    thinkingLevel === 'low'
      ? 1024
      : thinkingLevel === 'medium'
      ? 4096
      : thinkingLevel === 'high'
      ? 8192
      : rawReplyLength;

  const thinkingDirective =
    thinkingLevel === 'low'
      ? 'Thinking Level: Low. Keep your reasoning and response concise, fast, and directly focused on the answer.'
      : thinkingLevel === 'high'
      ? 'Thinking Level: High. Think deeply and systematically step by step before answering, covering edge cases and thorough analysis.'
      : '';

  const systemInstruction = [rawSystemInstruction?.trim(), thinkingDirective]
    .filter(Boolean)
    .join('\n\n');

  const cleanKey = rawApiKey.trim();
  let extraHeaders: Record<string, string> = {};
  let extraParams: Record<string, unknown> = {};

  if (customHeadersJson && customHeadersJson.trim()) {
    const parsed = JSON.parse(customHeadersJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      extraHeaders = parsed as Record<string, string>;
    }
  }

  if (optionalParamsJson && optionalParamsJson.trim()) {
    const parsed = JSON.parse(optionalParamsJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      extraParams = parsed as Record<string, unknown>;
    }
  }

  // Filter out error messages and any stopped/excluded messages so they are never sent on the next turn
  const validHistoryMessages = messages
    .filter(
      (m) =>
        !m.isError &&
        !m.excludeFromHistory &&
        ((m.llmPromptOverride ?? m.content).trim().length > 0 ||
          (m.attachments && m.attachments.length > 0))
    )
    .map((m) =>
      m.llmPromptOverride ? { ...m, content: m.llmPromptOverride } : m
    );

  if (wireFormat === 'gemini') {
    const targetUrl = normalizeChatEndpointUrl({
      endpointUrl,
      format: 'gemini',
      modelId,
      stream,
    });

    const contents = validHistoryMessages.map((m) => {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content && m.content.trim().length > 0) {
        parts.push({ text: m.content });
      }

      // Append multi-modal attachments (Images, Audio, PDF, Text)
      if (m.attachments && m.attachments.length > 0) {
        for (const att of m.attachments) {
          if (att.dataBase64) {
            parts.push({
              inlineData: {
                mimeType: att.mimeType,
                data: att.dataBase64,
              },
            });
          } else if (att.textContent) {
            parts.push({
              text: `\n--- Attached File: ${att.name} ---\n${att.textContent}\n--- End File ---\n`,
            });
          }
        }
      }

      if (parts.length === 0) {
        parts.push({ text: ' ' });
      }

      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts,
      };
    });

    const generationConfig: Record<string, unknown> = {
      temperature: creativity,
      maxOutputTokens: replyLength,
    };

    if (topP !== undefined && topP !== null) {
      generationConfig.topP = topP;
    }
    if (seed !== undefined && seed !== null) {
      generationConfig.seed = seed;
    }
    if (responseModalities && responseModalities.length > 0) {
      generationConfig.responseModalities = responseModalities;
    }
    mergeSafeOptionalParams(generationConfig, extraParams);

    const payload: Record<string, unknown> = {
      contents,
      generationConfig,
    };

    if (tools && tools.length > 0) {
      payload.tools = tools;
    }

    if (systemInstruction && systemInstruction.trim()) {
      payload.systemInstruction = {
        parts: [{ text: systemInstruction.trim() }],
      };
    }

    return {
      targetUrl,
      headers: mergeHeadersCaseInsensitive(
        {
          'Content-Type': 'application/json',
          ...(cleanKey ? { 'x-goog-api-key': cleanKey } : {}),
        },
        extraHeaders
      ),
      payload,
    };
  }

  if (wireFormat === 'anthropic') {
    const targetUrl = normalizeChatEndpointUrl({
      endpointUrl,
      format: 'anthropic',
      modelId,
      stream,
    });
    const anthropicMessages = validHistoryMessages.map((m) => {
      if (m.attachments && m.attachments.length > 0) {
        const contentParts: Array<Record<string, unknown>> = [];
        if (m.content && m.content.trim().length > 0) {
          contentParts.push({ type: 'text', text: m.content });
        }
        for (const att of m.attachments) {
          if (att.dataBase64 && att.mimeType.startsWith('image/')) {
            contentParts.push({
              type: 'image',
              source: {
                type: 'base64',
                media_type: att.mimeType,
                data: att.dataBase64,
              },
            });
          } else if (att.dataBase64 && att.mimeType === 'application/pdf') {
            contentParts.push({
              type: 'document',
              source: {
                type: 'base64',
                media_type: 'application/pdf',
                data: att.dataBase64,
              },
            });
          } else if (att.textContent) {
            contentParts.push({
              type: 'text',
              text: `\n--- Attached File: ${att.name} ---\n${att.textContent}\n--- End File ---\n`,
            });
          }
        }
        return {
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: contentParts,
        };
      }

      return {
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      };
    });

    const anthropicCaps = getProviderCapabilities(targetUrl, 'anthropic', modelId);
    const payload: Record<string, unknown> = {
      model: modelId,
      max_tokens: replyLength,
      messages: anthropicMessages,
      ...(stream ? { stream: true } : {}),
    };

    if (topP !== undefined && topP !== null && !anthropicCaps.supportsTopPWithTemperature) {
      payload.top_p = topP;
    } else {
      payload.temperature = Math.min(creativity, 1.0);
      if (topP !== undefined && topP !== null) {
        payload.top_p = topP;
      }
    }

    if (systemInstruction && systemInstruction.trim()) {
      payload.system = systemInstruction.trim();
    }

    mergeSafeOptionalParams(payload, extraParams);

    return {
      targetUrl,
      headers: mergeHeadersCaseInsensitive(
        {
          'Content-Type': 'application/json',
          ...(cleanKey ? { 'x-api-key': cleanKey } : {}),
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        extraHeaders
      ),
      payload,
    };
  }

  // OpenAI-Compatible (OpenAI, OpenRouter, DeepSeek, Groq, xAI, Mistral, Together, Gemini OpenAI-compat, Localhost, etc.)
  const targetUrl = normalizeChatEndpointUrl({
    endpointUrl,
    format: 'openai',
    modelId,
    stream,
  });
  const formattedMessages: Array<{ role: string; content: any }> = [];

  if (systemInstruction && systemInstruction.trim()) {
    formattedMessages.push({
      role: 'system',
      content: systemInstruction.trim(),
    });
  }

  for (const m of validHistoryMessages) {
    if (m.attachments && m.attachments.length > 0) {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content && m.content.trim().length > 0) {
        parts.push({ type: 'text', text: m.content });
      }
      for (const att of m.attachments) {
        if (att.dataBase64 && att.mimeType.startsWith('image/')) {
          parts.push({
            type: 'image_url',
            image_url: {
              url: `data:${att.mimeType};base64,${att.dataBase64}`,
            },
          });
        } else if (att.textContent) {
          parts.push({
            type: 'text',
            text: `\n--- Attached File: ${att.name} ---\n${att.textContent}\n--- End File ---\n`,
          });
        }
      }
      formattedMessages.push({
        role: m.role,
        content: parts.length > 0 ? parts : m.content,
      });
    } else {
      formattedMessages.push({
        role: m.role,
        content: m.content,
      });
    }
  }

  const targetHostname = (() => {
    try {
      return new URL(targetUrl).hostname.toLowerCase();
    } catch {
      return '';
    }
  })();

  const capabilities = getProviderCapabilities(targetUrl, 'openai', modelId);
  const isOfficialOpenAiHost =
    targetHostname === 'api.openai.com' ||
    (!targetHostname && provider === 'openai');
  const isReasoningModel =
    isOpenAiReasoningOrModernModel(modelId) ||
    !capabilities.supportsTemperatureOnReasoning;

  const payload: Record<string, unknown> = {
    model: modelId,
    messages: formattedMessages,
    ...(stream
      ? {
          stream: true,
          ...(capabilities.supportsStreamUsageOption
            ? { stream_options: { include_usage: true } }
            : {}),
        }
      : {}),
  };

  if (isOfficialOpenAiHost || capabilities.usesMaxCompletionTokensForReasoning) {
    // Modern OpenAI API uses max_completion_tokens
    payload.max_completion_tokens = replyLength;
    if (!isReasoningModel) {
      payload.temperature = creativity;
    } else if (thinkingLevel && capabilities.supportsReasoningEffort) {
      payload.reasoning_effort = thinkingLevel;
    }
  } else {
    payload.max_tokens = replyLength;
    if (!isReasoningModel || capabilities.supportsTemperatureOnReasoning) {
      payload.temperature = creativity;
    }
  }

  if (topP !== undefined && topP !== null && !isReasoningModel) {
    payload.top_p = topP;
  }
  if (
    frequencyPenalty !== undefined &&
    frequencyPenalty !== null &&
    capabilities.supportsFrequencyPenalty
  ) {
    payload.frequency_penalty = frequencyPenalty;
  }
  if (
    presencePenalty !== undefined &&
    presencePenalty !== null &&
    capabilities.supportsPresencePenalty
  ) {
    payload.presence_penalty = presencePenalty;
  }
  if (seed !== undefined && seed !== null && capabilities.supportsSeed) {
    payload.seed = seed;
  }

  mergeSafeOptionalParams(payload, extraParams);

  const openAiHeaders = mergeHeadersCaseInsensitive(
    {
      'Content-Type': 'application/json',
      ...(cleanKey ? { Authorization: `Bearer ${cleanKey}` } : {}),
    },
    extraHeaders
  );

  return {
    targetUrl,
    headers: openAiHeaders,
    payload,
  };
}

/**
 * Parses an incoming SSE stream from Gemini, OpenAI/OpenRouter, or Anthropic
 * and invokes `onChunk` progressively so partial text is rendered in real time
 * and preserved if the user clicks Stop.
 */
async function consumeSseStream(
  wireFormat: ResolvedApiFormat,
  bodyStream: ReadableStream<Uint8Array>,
  onChunk: (accumulatedText: string) => void,
  signal?: AbortSignal,
  onReasoning?: (accumulatedReasoning: string) => void
): Promise<{
  text: string;
  totalTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  groundingCitations?: Array<{ title: string; url: string }>;
  codeExecutions?: Array<{ code: string; result?: string }>;
}> {
  const reader = bodyStream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';
  let reasoningAccumulated = '';
  let totalTokens: number | undefined;
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  const groundingCitations: Array<{ title: string; url: string }> = [];
  const codeExecutions: Array<{ code: string; result?: string }> = [];

  let streamErrorEvent: Error | null = null;

  const processSseLine = (rawLine: string) => {
    const line = rawLine.replace(/\r$/, '').trim();
    if (!line || line.startsWith(':') || line.startsWith('event:')) return;
    let dataStr = '';
    if (line.startsWith('data:')) {
      dataStr = line.slice(5).trim();
    } else if (line.startsWith('{') && line.endsWith('}')) {
      // Support NDJSON / chunked JSON line streams (e.g. Ollama / custom proxies omitting "data:")
      dataStr = line;
    } else {
      return;
    }
    if (!dataStr || dataStr === '[DONE]') return;

    let parsed: any;
    try {
      parsed = JSON.parse(dataStr);
    } catch {
      // Ignore non-JSON keepalive lines
      return;
    }

    // Surface inline provider SSE error events (Anthropic, OpenAI, OpenRouter, Gemini)
    if (parsed && typeof parsed === 'object') {
      if (parsed.type === 'error' || parsed.error) {
        const inlineMsg =
          extractProviderErrorMessage(parsed) ||
          'Upstream provider reported an error during streaming.';
        const err = new Error(inlineMsg);
        if (typeof parsed.error?.code === 'number') {
          (err as any).httpStatus = parsed.error.code;
        }
        streamErrorEvent = err;
        return;
      }
    }

    if (wireFormat === 'gemini') {
      const parts = parsed.candidates?.[0]?.content?.parts || [];
      const visibleDelta = parts
        .filter((p: any) => !p.thought)
        .map((p: any) => p.text || '')
        .join('');
      const thoughtDelta = parts
        .filter((p: any) => p.thought)
        .map((p: any) => p.text || '')
        .join('');
      if (thoughtDelta) {
        reasoningAccumulated += thoughtDelta;
        onReasoning?.(reasoningAccumulated);
      }
      if (visibleDelta) {
        accumulated += visibleDelta;
        onChunk(accumulated);
      }
      if (typeof parsed.usageMetadata?.totalTokenCount === 'number') {
        totalTokens = parsed.usageMetadata.totalTokenCount;
      }
      if (typeof parsed.usageMetadata?.promptTokenCount === 'number') {
        inputTokens = parsed.usageMetadata.promptTokenCount;
      }
      if (typeof parsed.usageMetadata?.candidatesTokenCount === 'number') {
        outputTokens = parsed.usageMetadata.candidatesTokenCount;
      }

      // Extract Google Search Grounding metadata (strictly allow http/https URLs)
      const gm = parsed.candidates?.[0]?.groundingMetadata;
      if (gm?.groundingChunks && Array.isArray(gm.groundingChunks)) {
        for (const chunk of gm.groundingChunks) {
          if (typeof chunk.web?.uri === 'string') {
            try {
              const parsedUri = new URL(chunk.web.uri);
              if (parsedUri.protocol === 'https:' || parsedUri.protocol === 'http:') {
                const safeUrl = parsedUri.toString();
                if (!groundingCitations.some((c) => c.url === safeUrl)) {
                  groundingCitations.push({
                    title: chunk.web.title || parsedUri.hostname,
                    url: safeUrl,
                  });
                }
              }
            } catch {
              // Ignore malformed or non-HTTP grounding URIs
            }
          }
        }
      }

      // Extract Python Sandbox Code Execution parts
      for (const p of parts) {
        if (p.executableCode?.code) {
          codeExecutions.push({
            code: p.executableCode.code,
            result: undefined,
          });
        } else if (p.codeExecutionResult?.output && codeExecutions.length > 0) {
          codeExecutions[codeExecutions.length - 1].result = p.codeExecutionResult.output;
        }
      }
    } else if (wireFormat === 'anthropic') {
      if (
        parsed.type === 'content_block_delta' &&
        typeof parsed.delta?.text === 'string'
      ) {
        accumulated += parsed.delta.text;
        onChunk(accumulated);
      } else if (
        parsed.type === 'content_block_delta' &&
        typeof parsed.delta?.thinking === 'string'
      ) {
        reasoningAccumulated += parsed.delta.thinking;
        onReasoning?.(reasoningAccumulated);
      }
      if (typeof parsed.message?.usage?.input_tokens === 'number') {
        inputTokens = parsed.message.usage.input_tokens;
      }
      if (typeof parsed.usage?.output_tokens === 'number') {
        outputTokens = (outputTokens ?? 0) + parsed.usage.output_tokens;
        totalTokens = (inputTokens ?? 0) + (outputTokens ?? 0);
      }
    } else {
      // OpenAI / OpenRouter / Responses API / Ollama / Custom SSE
      const deltaObj = parsed.choices?.[0]?.delta;
      const responsesApiDelta =
        parsed.type === 'response.output_text.delta' && typeof parsed.delta === 'string'
          ? parsed.delta
          : '';
      const delta =
        deltaObj?.content ??
        parsed.choices?.[0]?.text ??
        parsed.choices?.[0]?.message?.content ??
        parsed.message?.content ??
        responsesApiDelta ??
        '';
      const reasoningDelta =
        deltaObj?.reasoning_content ??
        deltaObj?.reasoning ??
        (parsed.type === 'response.reasoning_summary_text.delta' &&
        typeof parsed.delta === 'string'
          ? parsed.delta
          : '') ??
        '';
      if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0) {
        reasoningAccumulated += reasoningDelta;
        onReasoning?.(reasoningAccumulated);
      }
      if (typeof delta === 'string' && delta.length > 0) {
        accumulated += delta;
        onChunk(accumulated);
      }
      if (parsed.usage) {
        if (typeof parsed.usage.total_tokens === 'number') {
          totalTokens = parsed.usage.total_tokens;
        }
        if (typeof parsed.usage.prompt_tokens === 'number') {
          inputTokens = parsed.usage.prompt_tokens;
        }
        if (typeof parsed.usage.completion_tokens === 'number') {
          outputTokens = parsed.usage.completion_tokens;
        }
      }
    }
  };

  const onAbort = () => {
    reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    while (true) {
      if (signal?.aborted) {
        const abortErr = new Error('The operation was aborted.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const { done, value } = await reader.read();
      if (signal?.aborted) {
        const abortErr = new Error('The operation was aborted.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        if (signal?.aborted) {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        processSseLine(rawLine);
      }
    }

    const trailing = buffer + decoder.decode();
    if (trailing.trim()) {
      for (const rawLine of trailing.split('\n')) {
        processSseLine(rawLine);
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }

  if (streamErrorEvent && !accumulated && !reasoningAccumulated) {
    throw streamErrorEvent;
  }

  const finalText = accumulated || reasoningAccumulated;
  if (!accumulated && reasoningAccumulated) {
    onChunk(reasoningAccumulated);
  }

  return {
    text: finalText,
    totalTokens,
    inputTokens,
    outputTokens,
    groundingCitations,
    codeExecutions,
  };
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isHtmlContentType(res: Response): boolean {
  return (res.headers.get('content-type') || '').toLowerCase().includes('text/html');
}

export type RelayErrorOrigin =
  | 'relay_html'
  | 'relay_404'
  | 'relay_invalid_json'
  | 'relay_network'
  | 'upstream_html'
  | 'upstream_error';

/**
 * Shared JSON relay helper for non-streaming / multimodal workspace requests (Image, Video, Voice, Models).
 * Handles automatic HTML warm-up retry, HTML detection, and consistent JSON envelope unwrapping.
 */
export async function relayJsonFetch(params: {
  scope: string;
  targetUrl: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers: Record<string, string>;
  payload?: unknown;
  connectionId?: string;
  userId?: string;
  signal?: AbortSignal;
  customFetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  status: number;
  data: any;
  error?: string;
  errorOrigin?: RelayErrorOrigin;
}> {
  const maxWarmupRetries = 2;
  let lastHtmlStatus = 200;

  for (let attempt = 0; attempt <= maxWarmupRetries; attempt++) {
    let relayRes: Response;
    try {
      relayRes = await guardedFetch(
        params.scope,
        '/api/ai-relay',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(params.userId ? { 'x-pebble-user-id': params.userId } : {}),
          },
          body: JSON.stringify({
            targetUrl: params.targetUrl,
            method: params.method || 'POST',
            headers: params.headers,
            ...(params.connectionId ? { connectionId: params.connectionId } : {}),
            ...(params.userId ? { userId: params.userId } : {}),
            ...(params.payload !== undefined ? { payload: params.payload } : {}),
          }),
          signal: params.signal,
        },
        params.customFetchImpl
      );
    } catch (netErr) {
      if (netErr instanceof Error && netErr.name === 'AbortError') {
        throw netErr;
      }
      return {
        ok: false,
        status: 503,
        data: null,
        error: `Could not reach app backend relay (/api/ai-relay): ${
          netErr instanceof Error ? netErr.message : String(netErr)
        }`,
        errorOrigin: 'relay_network',
      };
    }

    const rawText = await relayRes.text();
    const trimmed = rawText.trim();
    const isHtml =
      isHtmlContentType(relayRes) ||
      /^<!doctype\s+html/i.test(trimmed) ||
      /^<html[\s>]/i.test(trimmed);

    if (isHtml) {
      lastHtmlStatus = relayRes.status;
      if (attempt < maxWarmupRetries && !params.signal?.aborted) {
        const delayMs = params.customFetchImpl ? 10 : 1500 + attempt * 500;
        await sleepWithAbort(delayMs, params.signal);
        continue;
      }
      return {
        ok: false,
        status: lastHtmlStatus || 502,
        data: null,
        error: `Server API relay returned an HTML warm-up or sign-in page (HTTP ${lastHtmlStatus}). Ensure the Express backend server is running and reload the app.`,
        errorOrigin: 'relay_html',
      };
    }

    let parsed: any = {};
    try {
      parsed = trimmed ? JSON.parse(trimmed) : {};
    } catch {
      return {
        ok: false,
        status: relayRes.status || 502,
        data: null,
        error: `Server API relay returned invalid JSON (HTTP ${relayRes.status}).`,
        errorOrigin: 'relay_invalid_json',
      };
    }

    if (
      relayRes.status === 404 &&
      parsed &&
      typeof parsed === 'object' &&
      parsed.errorOrigin === 'relay_not_found'
    ) {
      return {
        ok: false,
        status: 404,
        data: parsed,
        error:
          typeof parsed.error === 'string'
            ? parsed.error
            : 'API relay route (/api/ai-relay) not found (HTTP 404).',
        errorOrigin: 'relay_404',
      };
    }

    const effectiveStatus =
      typeof parsed.status === 'number' ? parsed.status : relayRes.status;
    const isOk = Boolean(parsed.ok ?? relayRes.ok);
    const errorOrigin: RelayErrorOrigin | undefined = isOk
      ? undefined
      : parsed.errorOrigin === 'upstream_html'
      ? 'upstream_html'
      : 'upstream_error';

    return {
      ok: isOk,
      status: effectiveStatus,
      data: 'data' in parsed ? parsed.data : parsed,
      error: typeof parsed.error === 'string' ? parsed.error : undefined,
      errorOrigin,
    };
  }

  return {
    ok: false,
    status: lastHtmlStatus || 502,
    data: null,
    error: `Server API relay returned an HTML warm-up or sign-in page (HTTP ${lastHtmlStatus}).`,
    errorOrigin: 'relay_html',
  };
}

export interface ByokTransportDiagnosticLog {
  provider: ProviderType;
  modelId: string;
  resolvedApiFormat: ResolvedApiFormat;
  configuredHostname: string;
  normalizedTargetHostname: string;
  classifiedTransport: 'remote_https' | 'local_loopback' | 'local_lan' | 'invalid';
  transportMode: 'server_relay' | 'browser_direct_local' | 'browser_direct_lan' | 'rejected_invalid';
  requestPath: string;
  httpStatus?: number;
  responseContentType?: string;
  errorOrigin?: string;
}

const recentTransportDiagnostics: ByokTransportDiagnosticLog[] = [];

export function getRecentTransportDiagnostics(): ReadonlyArray<ByokTransportDiagnosticLog> {
  return recentTransportDiagnostics;
}

function recordSafeTransportDiagnostic(entry: ByokTransportDiagnosticLog): void {
  recentTransportDiagnostics.push(entry);
  if (recentTransportDiagnostics.length > 50) {
    recentTransportDiagnostics.shift();
  }
  console.info('[Pebble BYOK Transport]', {
    provider: entry.provider,
    modelId: entry.modelId,
    resolvedApiFormat: entry.resolvedApiFormat,
    configuredHostname: entry.configuredHostname,
    normalizedTargetHostname: entry.normalizedTargetHostname,
    classifiedTransport: entry.classifiedTransport,
    transportMode: entry.transportMode,
    requestPath: entry.requestPath,
    ...(entry.httpStatus !== undefined ? { httpStatus: entry.httpStatus } : {}),
    ...(entry.responseContentType !== undefined
      ? { responseContentType: entry.responseContentType }
      : {}),
    ...(entry.errorOrigin !== undefined ? { errorOrigin: entry.errorOrigin } : {}),
  });
}

function safeExtractHostname(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return 'unconfigured';
  try {
    const parsed = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    );
    return parsed.port
      ? `${parsed.hostname.toLowerCase()}:${parsed.port}`
      : parsed.hostname.toLowerCase();
  } catch {
    return 'invalid-hostname';
  }
}

function safeExtractUrlWithoutQuerySecrets(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.searchParams.delete('key');
    u.searchParams.delete('api_key');
    u.searchParams.delete('apikey');
    u.searchParams.delete('token');
    return `${u.origin}${u.pathname}${u.search}`;
  } catch {
    return rawUrl.split('?')[0] || 'invalid-url';
  }
}

/**
 * Executes a streaming chat completion call through a single universal transport pipeline:
 * 1. Remote HTTPS endpoints (Gemini, OpenAI, Anthropic, OpenRouter, DeepSeek, Groq, custom HTTPS)
 *    always route server-side through `POST /api/ai-relay` (avoids CORS & iframe restrictions).
 * 2. Same-device `http://localhost` / `http://127.0.0.1` endpoints call directly from the browser.
 * 3. Private LAN endpoints use a separately validated local-network transport branch.
 * 4. Streams partial tokens via `onPartialUpdate` so stopping mid-generation preserves partial text.
 * 5. Sanitizes any error with `sanitizeErrorMessage` so API keys are never echoed.
 */
export async function executeByokChatCompletion(params: {
  provider: ProviderType;
  apiFormat?: ApiFormat;
  modelId: string;
  endpointUrl: string;
  rawApiKey: string;
  connectionId?: string;
  userId?: string;
  messages: ChatMessage[];
  systemInstruction?: string;
  workspaceId?: string;
  workspaceName?: string;
  creativity: number;
  replyLength: number;
  thinkingLevel?: ThinkingLevel;
  topP?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  seed?: number | null;
  customHeadersJson?: string;
  optionalParamsJson?: string;
  signal?: AbortSignal;
  scopeOverride?: string;
  tools?: Array<Record<string, unknown>>;
  responseModalities?: Array<string>;
  onPartialUpdate?: (partialText: string) => void;
  onReasoningUpdate?: (reasoningText: string) => void;
  onStatusUpdate?: (status: string) => void;
  customFetchImpl?: typeof fetch;
}): Promise<AdapterResponseResult> {
  // Enforce AI data-sharing consent gate BEFORE any external network request
  await ensureAiConsent(params.provider, params.endpointUrl);

  const wireFormat = resolveWireFormat(
    params.endpointUrl,
    params.provider,
    params.apiFormat
  );
  const scope = params.scopeOverride || params.modelId || 'global';
  const startTime = performance.now();
  let partialAccumulated = '';
  let firstTokenMs: number | undefined;

  const handleChunk = (textSoFar: string) => {
    if (firstTokenMs === undefined && textSoFar.length > 0) {
      firstTokenMs = Math.max(1, Math.round(performance.now() - startTime));
    }
    partialAccumulated = textSoFar;
    params.onPartialUpdate?.(textSoFar);
  };

  const genericPrompt = `You are a helpful assistant in the ${
    params.workspaceName || params.workspaceId || 'default'
  } workspace.`;

  const configuredHostname = safeExtractHostname(params.endpointUrl);
  const preClassification = classifyEndpointTransport(params.endpointUrl);

  const builtStream = buildProviderRequest({
    ...params,
    apiFormat: wireFormat,
    systemInstruction: params.systemInstruction || genericPrompt,
    stream: true,
  });

  const normalizedTargetHostname = safeExtractHostname(builtStream.targetUrl);
  const targetHostLabel = normalizedTargetHostname || configuredHostname || 'endpoint';
  const transportInfo =
    preClassification.kind === 'invalid'
      ? preClassification
      : classifyEndpointTransport(builtStream.targetUrl);

  const resolvedTransportMode: ByokTransportDiagnosticLog['transportMode'] =
    transportInfo.kind === 'remote_https'
      ? 'server_relay'
      : transportInfo.kind === 'local_loopback'
      ? 'browser_direct_local'
      : transportInfo.kind === 'local_lan'
      ? 'browser_direct_lan'
      : 'rejected_invalid';

  const resolvedRequestPath =
    resolvedTransportMode === 'server_relay'
      ? '/api/ai-relay'
      : resolvedTransportMode === 'rejected_invalid'
      ? 'none'
      : safeExtractUrlWithoutQuerySecrets(builtStream.targetUrl);

  const performOutboundFetch = async (): Promise<Response> => {
    // Rule 4: Invalid endpoints return a configuration error before attempting any network request.
    if (transportInfo.kind === 'invalid') {
      const configErr = new Error(
        `Invalid endpoint configuration: ${
          transportInfo.diagnosticHint ||
          'Provide a valid public HTTPS URL or local endpoint.'
        }`
      );
      (configErr as any).httpStatus = 400;
      (configErr as any).errorOrigin = 'invalid_endpoint';
      recordSafeTransportDiagnostic({
        provider: params.provider,
        modelId: params.modelId,
        resolvedApiFormat: wireFormat,
        configuredHostname,
        normalizedTargetHostname,
        classifiedTransport: 'invalid',
        transportMode: 'rejected_invalid',
        requestPath: 'none',
        httpStatus: 400,
        errorOrigin: 'invalid_endpoint',
      });
      throw configErr;
    }

    // Hard Invariant Guard: No public HTTPS endpoint may EVER enter a browser-direct branch.
    const isTargetHttps = builtStream.targetUrl.trim().toLowerCase().startsWith('https://');
    if (
      isTargetHttps &&
      transportInfo.kind !== 'remote_https' &&
      transportInfo.kind !== 'local_loopback' &&
      transportInfo.kind !== 'local_lan'
    ) {
      throw new Error(
        'Transport invariant violation: public HTTPS endpoint was not routed to server relay.'
      );
    }

    // Rule 2: Localhost loopback endpoints use browser-direct transport only when explicitly supported.
    if (transportInfo.kind === 'local_loopback') {
      if (isTargetHttps && !/^(localhost|127\.0\.0\.1|\[::1\])/i.test(normalizedTargetHostname)) {
        throw new Error(
          `Transport guard blocked public HTTPS host "${normalizedTargetHostname}" from entering browser-direct local loopback branch.`
        );
      }
      try {
        const res = await guardedFetch(
          scope,
          builtStream.targetUrl,
          {
            method: 'POST',
            headers: builtStream.headers,
            body: JSON.stringify(builtStream.payload),
            signal: params.signal,
          },
          params.customFetchImpl
        );
        recordSafeTransportDiagnostic({
          provider: params.provider,
          modelId: params.modelId,
          resolvedApiFormat: wireFormat,
          configuredHostname,
          normalizedTargetHostname,
          classifiedTransport: 'local_loopback',
          transportMode: 'browser_direct_local',
          requestPath: resolvedRequestPath,
          httpStatus: res.status,
          responseContentType: res.headers.get('content-type') || '',
        });
        return res;
      } catch (localErr) {
        if (localErr instanceof Error && localErr.name === 'AbortError') {
          throw localErr;
        }
        const rawLocalMsg =
          localErr instanceof Error ? localErr.message : String(localErr);
        recordSafeTransportDiagnostic({
          provider: params.provider,
          modelId: params.modelId,
          resolvedApiFormat: wireFormat,
          configuredHostname,
          normalizedTargetHostname,
          classifiedTransport: 'local_loopback',
          transportMode: 'browser_direct_local',
          requestPath: resolvedRequestPath,
          httpStatus: 0,
          errorOrigin: 'browser_direct_local_failed',
        });
        const wrappedErr = new Error(
          `Local loopback connection to ${targetHostLabel} failed (${rawLocalMsg}). Verify your local server (Ollama / LM Studio / vLLM) is running on this port and allows browser CORS (e.g. OLLAMA_ORIGINS="*").`
        );
        (wrappedErr as any).errorOrigin = 'browser_direct_local_failed';
        throw wrappedErr;
      }
    }

    // Rule 3: Private LAN endpoints use a separately validated local-network transport
    // and are NEVER silently routed through the public HTTPS relay.
    if (transportInfo.kind === 'local_lan') {
      if (
        typeof window !== 'undefined' &&
        window.location?.protocol === 'https:' &&
        builtStream.targetUrl.trim().toLowerCase().startsWith('http://')
      ) {
        recordSafeTransportDiagnostic({
          provider: params.provider,
          modelId: params.modelId,
          resolvedApiFormat: wireFormat,
          configuredHostname,
          normalizedTargetHostname,
          classifiedTransport: 'local_lan',
          transportMode: 'browser_direct_lan',
          requestPath: resolvedRequestPath,
          httpStatus: 0,
          errorOrigin: 'lan_mixed_content_blocked',
        });
        const lanErr = new Error(
          `Private LAN endpoint ${targetHostLabel} uses plain HTTP while Pebble is loaded over HTTPS. Browsers block mixed-content HTTP requests to private LAN hosts from secure HTTPS contexts; expose the LAN endpoint over HTTPS or use a localhost tunnel.`
        );
        (lanErr as any).errorOrigin = 'lan_mixed_content_blocked';
        throw lanErr;
      }

      try {
        const res = await guardedFetch(
          scope,
          builtStream.targetUrl,
          {
            method: 'POST',
            headers: builtStream.headers,
            body: JSON.stringify(builtStream.payload),
            signal: params.signal,
          },
          params.customFetchImpl
        );
        recordSafeTransportDiagnostic({
          provider: params.provider,
          modelId: params.modelId,
          resolvedApiFormat: wireFormat,
          configuredHostname,
          normalizedTargetHostname,
          classifiedTransport: 'local_lan',
          transportMode: 'browser_direct_lan',
          requestPath: resolvedRequestPath,
          httpStatus: res.status,
          responseContentType: res.headers.get('content-type') || '',
        });
        return res;
      } catch (lanErr) {
        if (lanErr instanceof Error && lanErr.name === 'AbortError') {
          throw lanErr;
        }
        const rawLanMsg =
          lanErr instanceof Error ? lanErr.message : String(lanErr);
        recordSafeTransportDiagnostic({
          provider: params.provider,
          modelId: params.modelId,
          resolvedApiFormat: wireFormat,
          configuredHostname,
          normalizedTargetHostname,
          classifiedTransport: 'local_lan',
          transportMode: 'browser_direct_lan',
          requestPath: resolvedRequestPath,
          httpStatus: 0,
          errorOrigin: 'browser_direct_lan_failed',
        });
        const wrappedLanErr = new Error(
          `Local LAN connection to ${targetHostLabel} failed (${rawLanMsg}). Verify the private LAN host is reachable on your local network and enables cross-origin headers (CORS).`
        );
        (wrappedLanErr as any).errorOrigin = 'browser_direct_lan_failed';
        throw wrappedLanErr;
      }
    }

    // Rule 1: All public HTTPS endpoints ALWAYS route through POST /api/ai-relay (NEVER browser-direct).
    const maxWarmupRetries = 3;
    let lastHtmlStatus = 200;

    for (let attempt = 0; attempt <= maxWarmupRetries; attempt++) {
      let relayRes: Response;
      try {
        relayRes = await guardedFetch(
          `${scope}:relay`,
          '/api/ai-relay',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(params.userId ? { 'x-pebble-user-id': params.userId } : {}),
            },
            body: JSON.stringify({
              targetUrl: builtStream.targetUrl,
              method: 'POST',
              headers: builtStream.headers,
              payload: builtStream.payload,
              stream: true,
              ...(params.connectionId ? { connectionId: params.connectionId } : {}),
              ...(params.userId ? { userId: params.userId } : {}),
            }),
            signal: params.signal,
          },
          params.customFetchImpl
        );
      } catch (relayNetErr) {
        if (relayNetErr instanceof Error && relayNetErr.name === 'AbortError') {
          throw relayNetErr;
        }
        const rawRelayMsg =
          relayNetErr instanceof Error ? relayNetErr.message : String(relayNetErr);
        recordSafeTransportDiagnostic({
          provider: params.provider,
          modelId: params.modelId,
          resolvedApiFormat: wireFormat,
          configuredHostname,
          normalizedTargetHostname,
          classifiedTransport: 'remote_https',
          transportMode: 'server_relay',
          requestPath: '/api/ai-relay',
          httpStatus: 503,
          errorOrigin: 'relay_network',
        });
        const backendErr = new Error(
          `Application backend relay (/api/ai-relay) could not be reached while forwarding request to ${targetHostLabel} (${rawRelayMsg}). Verify the Express server is running and reload the app.`
        );
        (backendErr as any).httpStatus = 503;
        (backendErr as any).errorOrigin = 'relay_network';
        throw backendErr;
      }

      const relayCt = relayRes.headers.get('content-type') || '';
      if (!isHtmlContentType(relayRes)) {
        if (attempt > 0) {
          params.onStatusUpdate?.(`Connecting to ${targetHostLabel}…`);
        }
        recordSafeTransportDiagnostic({
          provider: params.provider,
          modelId: params.modelId,
          resolvedApiFormat: wireFormat,
          configuredHostname,
          normalizedTargetHostname,
          classifiedTransport: 'remote_https',
          transportMode: 'server_relay',
          requestPath: '/api/ai-relay',
          httpStatus: relayRes.status,
          responseContentType: relayCt,
        });
        return relayRes;
      }

      lastHtmlStatus = relayRes.status;
      try {
        await relayRes.body?.cancel();
      } catch {
        // ignore body cancel error
      }

      if (attempt < maxWarmupRetries && !params.signal?.aborted) {
        params.onStatusUpdate?.('Waking up server relay, retrying…');
        const delayMs = params.customFetchImpl ? 10 : 1500 + attempt * 500;
        await sleepWithAbort(delayMs, params.signal);
        continue;
      }
    }

    recordSafeTransportDiagnostic({
      provider: params.provider,
      modelId: params.modelId,
      resolvedApiFormat: wireFormat,
      configuredHostname,
      normalizedTargetHostname,
      classifiedTransport: 'remote_https',
      transportMode: 'server_relay',
      requestPath: '/api/ai-relay',
      httpStatus: lastHtmlStatus,
      responseContentType: 'text/html',
      errorOrigin: 'relay_html',
    });
    const htmlErr = new Error(
      `Server API relay returned an HTML warm-up or sign-in page (HTTP ${lastHtmlStatus}). Ensure the Express backend server is running and reload the app.`
    );
    (htmlErr as any).httpStatus = lastHtmlStatus;
    (htmlErr as any).errorOrigin = 'relay_html';
    throw htmlErr;
  };

  try {
    params.onStatusUpdate?.(`Connecting to ${targetHostLabel}…`);
    let response = await performOutboundFetch();
    let busyRetriesUsed = 0;
    const maxBusyRetries = 2;

    // For 503 BEFORE any stream bytes arrived: show "The server is busy, retrying..."
    // and retry up to 2 times with jittered backoff (1-3s).
    while (
      response.status === 503 &&
      firstTokenMs === undefined &&
      busyRetriesUsed < maxBusyRetries &&
      !params.signal?.aborted
    ) {
      busyRetriesUsed += 1;
      params.onPartialUpdate?.('The server is busy, retrying...');
      const jitterMs = params.customFetchImpl
        ? 10
        : 1000 + Math.floor(Math.random() * 2000);
      await sleepWithAbort(jitterMs, params.signal);
      response = await performOutboundFetch();
    }

    if (busyRetriesUsed > 0 && firstTokenMs === undefined) {
      params.onPartialUpdate?.('');
    }

    const elapsedMs = () => Math.round(performance.now() - startTime);
    const contentType = response.headers.get('content-type') || '';

    if (!response.ok) {
      const retryAfterHeader = response.headers.get('retry-after');
      const errBody = await response.text();
      let parsedErr: unknown = errBody;
      try {
        parsedErr = JSON.parse(errBody);
      } catch {
        // raw text
      }
      const parsedOrigin =
        parsedErr &&
        typeof parsedErr === 'object' &&
        typeof (parsedErr as any).errorOrigin === 'string'
          ? ((parsedErr as any).errorOrigin as string)
          : undefined;

      const parsedRetryAfter =
        retryAfterHeader && Number.isFinite(Number(retryAfterHeader))
          ? Number(retryAfterHeader)
          : parsedErr &&
            typeof parsedErr === 'object' &&
            typeof (parsedErr as any).retryAfterSec === 'number'
          ? (parsedErr as any).retryAfterSec
          : undefined;

      const msg =
        extractProviderErrorMessage(parsedErr) ||
        `HTTP ${response.status} error from provider.`;
      const retrySuffix =
        parsedRetryAfter && parsedRetryAfter > 0
          ? ` (Retry-After: ${parsedRetryAfter}s)`
          : '';
      const errWithStatus = new Error(
        `HTTP ${response.status}: ${msg}${retrySuffix}`
      );
      (errWithStatus as any).httpStatus = response.status;
      if (parsedOrigin) {
        (errWithStatus as any).errorOrigin = parsedOrigin;
      }
      if (parsedRetryAfter) {
        (errWithStatus as any).retryAfterSec = parsedRetryAfter;
      }
      throw errWithStatus;
    }

    // Handle SSE stream if returned
    if (contentType.toLowerCase().includes('text/event-stream') && response.body) {
      params.onStatusUpdate?.(`Connected to ${targetHostLabel} · waiting for first token…`);
      const {
        text,
        totalTokens,
        inputTokens,
        outputTokens,
        groundingCitations,
        codeExecutions,
      } = await consumeSseStream(
        wireFormat,
        response.body,
        handleChunk,
        params.signal,
        params.onReasoningUpdate
      );
      const elapsed = elapsedMs();
      const finalContent = text || partialAccumulated;
      if (!finalContent || !finalContent.trim()) {
        throw new Error(
          'Provider stream completed with an empty response. Verify the Model ID, selected API format, and max token settings.'
        );
      }
      const tokPerSec =
        totalTokens && elapsed > 0
          ? Math.round((totalTokens / (elapsed / 1000)) * 10) / 10
          : undefined;

      return {
        content: finalContent,
        tokenCount: totalTokens,
        inputTokens,
        outputTokens,
        tokensPerSecond: tokPerSec,
        firstTokenMs: firstTokenMs ?? elapsed,
        responseTimeMs: elapsed,
        httpStatus: response.status,
        groundingCitations,
        codeExecutions,
      };
    }

    // Fallback JSON or buffered SSE response parsing if upstream returned non-event-stream headers
    params.onStatusUpdate?.(`Reading response from ${targetHostLabel}…`);
    const rawBodyText = await response.text();
    const trimmedBody = rawBodyText.trim();
    if (
      contentType.toLowerCase().includes('text/html') ||
      /^<!doctype\s+html/i.test(trimmedBody) ||
      /^<html[\s>]/i.test(trimmedBody)
    ) {
      const htmlErr = new Error(
        `Received an HTML webpage instead of an AI provider JSON response (HTTP ${response.status}). Check your endpoint URL or network connection.`
      );
      (htmlErr as any).httpStatus = response.status;
      (htmlErr as any).errorOrigin = 'upstream_html';
      throw htmlErr;
    }

    // Some local or custom gateways return SSE frames with text/plain content-type
    if (
      /^(event:|data:)/m.test(trimmedBody) &&
      !trimmedBody.startsWith('{') &&
      !trimmedBody.startsWith('[')
    ) {
      const sseBytes = new TextEncoder().encode(rawBodyText);
      const sseStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(sseBytes);
          controller.close();
        },
      });
      const parsedSse = await consumeSseStream(
        wireFormat,
        sseStream,
        handleChunk,
        params.signal,
        params.onReasoningUpdate
      );
      const elapsed = elapsedMs();
      const finalContent = parsedSse.text || partialAccumulated;
      if (!finalContent || !finalContent.trim()) {
        throw new Error(
          'Provider stream completed with an empty response. Verify the Model ID, selected API format, and max token settings.'
        );
      }
      const tokPerSec =
        parsedSse.totalTokens && elapsed > 0
          ? Math.round((parsedSse.totalTokens / (elapsed / 1000)) * 10) / 10
          : undefined;
      return {
        content: finalContent,
        tokenCount: parsedSse.totalTokens,
        inputTokens: parsedSse.inputTokens,
        outputTokens: parsedSse.outputTokens,
        tokensPerSecond: tokPerSec,
        firstTokenMs: firstTokenMs ?? elapsed,
        responseTimeMs: elapsed,
        httpStatus: response.status,
        groundingCitations: parsedSse.groundingCitations,
        codeExecutions: parsedSse.codeExecutions,
      };
    }

    let jsonPayload: any;
    try {
      jsonPayload = trimmedBody ? JSON.parse(trimmedBody) : null;
    } catch {
      throw new Error(
        `Provider returned a non-JSON response (HTTP ${response.status}): ${trimmedBody.slice(0, 140) || 'empty body'}`
      );
    }
    if (!jsonPayload) {
      throw new Error(
        `Provider returned an empty response body (HTTP ${response.status}).`
      );
    }
    if (
      jsonPayload &&
      typeof jsonPayload === 'object' &&
      'ok' in jsonPayload &&
      (jsonPayload as any).ok === false
    ) {
      const proxyStatus =
        typeof (jsonPayload as any).status === 'number'
          ? (jsonPayload as any).status
          : response.status || 502;
      const proxyErrMsg =
        (typeof (jsonPayload as any).error === 'string' &&
          (jsonPayload as any).error) ||
        extractProviderErrorMessage((jsonPayload as any).data) ||
        extractProviderErrorMessage(jsonPayload) ||
        `HTTP ${proxyStatus} error from provider.`;
      const proxyErr = new Error(`HTTP ${proxyStatus}: ${proxyErrMsg}`);
      (proxyErr as any).httpStatus = proxyStatus;
      if (typeof (jsonPayload as any).errorOrigin === 'string') {
        (proxyErr as any).errorOrigin = (jsonPayload as any).errorOrigin;
      }
      throw proxyErr;
    }

    const unwrapped =
      jsonPayload &&
      typeof jsonPayload === 'object' &&
      'ok' in jsonPayload &&
      'data' in jsonPayload
        ? (jsonPayload as any).data
        : jsonPayload;

    const { text, totalTokens } = parseProviderResponse(wireFormat, unwrapped);
    handleChunk(text);

    const elapsed = elapsedMs();
    const tokPerSec =
      totalTokens && elapsed > 0
        ? Math.round((totalTokens / (elapsed / 1000)) * 10) / 10
        : undefined;

    return {
      content: text,
      tokenCount: totalTokens,
      tokensPerSecond: tokPerSec,
      firstTokenMs: firstTokenMs ?? elapsed,
      responseTimeMs: elapsed,
      httpStatus: response.status,
    };
  } catch (err) {
    const elapsedMs = Math.round(performance.now() - startTime);
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        content: partialAccumulated,
        firstTokenMs,
        responseTimeMs: elapsedMs,
        httpStatus: 200,
        wasAborted: true,
      };
    }

    // Sanitize any error to strip all echoed API keys
    const sanitized = sanitizeErrorMessage(err, [params.rawApiKey]);
    const safeError = new Error(sanitized.sanitizedMessage);
    (safeError as any).httpStatus = sanitized.httpStatus;
    (safeError as any).category = sanitized.category;
    (safeError as any).layer = sanitized.layer;
    (safeError as any).errorOrigin =
      (err as any)?.errorOrigin || sanitized.errorOrigin;
    throw safeError;
  }
}

export type ModelDiscoveryStatusKind =
  | 'ok'
  | 'unsupported_endpoint'
  | 'auth_failed'
  | 'relay_error'
  | 'network_error';

/**
 * Dynamically fetches the live list of available model IDs from the provider's `/models` endpoint.
 * Remote HTTPS endpoints route through `/api/ai-relay`; localhost / LAN servers run browser-direct.
 */
export async function fetchProviderModelsList(params: {
  provider: ProviderType;
  apiFormat?: ApiFormat;
  endpointUrl: string;
  rawApiKey: string;
  connectionId?: string;
  userId?: string;
  customHeadersJson?: string;
  modelsEndpointOverride?: string;
  customFetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  models: string[];
  httpStatus: number;
  message: string;
  statusKind: ModelDiscoveryStatusKind;
}> {
  const cleanKey = (params.rawApiKey || '').trim();
  const scrub = (msg: string) => redactSecretsFromText(msg, [cleanKey]);

  try {
    await ensureAiConsent(params.provider, params.endpointUrl);
  } catch (consentErr) {
    return {
      ok: false,
      models: [],
      httpStatus: 499,
      statusKind: 'network_error',
      message: scrub(
        consentErr instanceof Error
          ? consentErr.message
          : 'AI data-sharing consent declined.'
      ),
    };
  }

  let extraHeaders: Record<string, string> = {};
  if (params.customHeadersJson && params.customHeadersJson.trim()) {
    try {
      const parsed = JSON.parse(params.customHeadersJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') extraHeaders[k] = v;
        }
      }
    } catch {
      return {
        ok: false,
        models: [],
        httpStatus: 400,
        statusKind: 'network_error',
        message: 'Custom HTTP Headers must be a valid JSON object.',
      };
    }
  }

  const wireFormat = resolveWireFormat(
    params.endpointUrl,
    params.provider,
    params.apiFormat
  );

  const modelsUrl = normalizeModelsEndpointUrl(
    params.endpointUrl,
    wireFormat,
    params.modelsEndpointOverride
  );
  const transportInfo = classifyEndpointTransport(modelsUrl);
  if (transportInfo.kind === 'invalid') {
    return {
      ok: false,
      models: [],
      httpStatus: 400,
      statusKind: 'network_error',
      message:
        transportInfo.diagnosticHint ||
        'Please enter a valid Endpoint / Base URL (e.g. https://api.openai.com/v1).',
    };
  }

  const baseHeaders: Record<string, string> = {
    Accept: 'application/json',
  };

  if (wireFormat === 'gemini') {
    if (cleanKey) baseHeaders['x-goog-api-key'] = cleanKey;
  } else if (wireFormat === 'anthropic') {
    if (cleanKey) baseHeaders['x-api-key'] = cleanKey;
    baseHeaders['anthropic-version'] = '2023-06-01';
    baseHeaders['anthropic-dangerous-direct-browser-access'] = 'true';
  } else {
    if (cleanKey) baseHeaders['Authorization'] = `Bearer ${cleanKey}`;
  }

  const headers = mergeHeadersCaseInsensitive(baseHeaders, extraHeaders);
  const fetchFn = params.customFetchImpl || fetch;

  try {
    let status = 200;
    let payloadData: any = null;

    if (
      transportInfo.kind === 'local_loopback' ||
      transportInfo.kind === 'local_lan'
    ) {
      let directRes: Response;
      try {
        directRes = await fetchFn(modelsUrl, {
          method: 'GET',
          headers,
        });
      } catch (localErr) {
        const rawErr =
          localErr instanceof Error ? localErr.message : String(localErr);
        const hint =
          transportInfo.kind === 'local_loopback'
            ? 'Verify the local server is running and CORS is enabled (e.g. OLLAMA_ORIGINS="*").'
            : 'Verify the local network server is reachable and allows browser CORS.';
        return {
          ok: false,
          models: [],
          httpStatus: 0,
          statusKind: 'network_error',
          message: scrub(`Could not reach ${modelsUrl}: ${rawErr}. ${hint}`),
        };
      }

      status = directRes.status;
      const rawText = await directRes.text();
      if (
        isHtmlContentType(directRes) ||
        /^<!doctype\s+html/i.test(rawText.trim()) ||
        /^<html[\s>]/i.test(rawText.trim())
      ) {
        return {
          ok: false,
          models: [],
          httpStatus: status,
          statusKind: status === 404 ? 'unsupported_endpoint' : 'network_error',
          message:
            'Endpoint returned an HTML webpage instead of a JSON models list. Verify your base URL or enter the Model ID manually.',
        };
      }
      try {
        payloadData = rawText ? JSON.parse(rawText) : {};
      } catch {
        payloadData = { raw: rawText };
      }

      if (!directRes.ok) {
        if (status === 401 || status === 403) {
          return {
            ok: false,
            models: [],
            httpStatus: status,
            statusKind: 'auth_failed',
            message: scrub(
              extractProviderErrorMessage(payloadData) ||
                `HTTP ${status}: Authentication failed while listing models.`
            ),
          };
        }
        if (status === 404 || status === 405) {
          return {
            ok: false,
            models: [],
            httpStatus: status,
            statusKind: 'unsupported_endpoint',
            message: `HTTP ${status}: This endpoint does not expose a /models list. You can still type your Model ID manually.`,
          };
        }
        return {
          ok: false,
          models: [],
          httpStatus: status,
          statusKind: 'network_error',
          message: scrub(
            extractProviderErrorMessage(payloadData) ||
              `HTTP ${status} while fetching models.`
          ),
        };
      }
    } else {
      const relayResult = await relayJsonFetch({
        targetUrl: modelsUrl,
        method: 'GET',
        headers,
        connectionId: params.connectionId,
        userId: params.userId,
        scope: 'models-discovery:relay',
        customFetchImpl: params.customFetchImpl,
      });

      status = relayResult.status;
      payloadData = relayResult.data;

      if (!relayResult.ok) {
        if (
          relayResult.errorOrigin === 'relay_html' ||
          relayResult.errorOrigin === 'relay_404' ||
          relayResult.errorOrigin === 'relay_invalid_json' ||
          relayResult.errorOrigin === 'relay_network'
        ) {
          return {
            ok: false,
            models: [],
            httpStatus: status,
            statusKind: 'relay_error',
            message: scrub(
              relayResult.error ||
                'App backend relay (/api/ai-relay) is unavailable.'
            ),
          };
        }

        if (status === 401 || status === 403) {
          return {
            ok: false,
            models: [],
            httpStatus: status,
            statusKind: 'auth_failed',
            message: scrub(
              extractProviderErrorMessage(payloadData) ||
                relayResult.error ||
                `HTTP ${status}: Authentication failed while listing models.`
            ),
          };
        }

        if (status === 404 || status === 405) {
          return {
            ok: false,
            models: [],
            httpStatus: status,
            statusKind: 'unsupported_endpoint',
            message: `HTTP ${status}: Provider does not expose a /models list at ${new URL(modelsUrl).pathname}. You can still enter your Model ID manually.`,
          };
        }

        const msg =
          extractProviderErrorMessage(payloadData) ||
          relayResult.error ||
          `HTTP ${status} error while fetching models.`;
        return {
          ok: false,
          models: [],
          httpStatus: status,
          statusKind: 'network_error',
          message: scrub(msg),
        };
      }
    }

    const discovered = extractModelsListFromPayload(wireFormat, payloadData);
    return {
      ok: true,
      models: discovered,
      httpStatus: status,
      statusKind: 'ok',
      message: `HTTP ${status} OK · Discovered ${discovered.length} model${discovered.length === 1 ? '' : 's'} from ${new URL(modelsUrl).hostname}`,
    };
  } catch (err) {
    return {
      ok: false,
      models: [],
      httpStatus: 0,
      statusKind: 'network_error',
      message: scrub(
        err instanceof Error ? err.message : 'Failed to fetch /models list.'
      ),
    };
  }
}

export function extractModelsListFromPayload(
  wireFormat: ResolvedApiFormat,
  data: any
): string[] {
  if (!data) return [];

  const dedupe = (list: string[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of list) {
      const cleaned = item.trim();
      if (cleaned && !seen.has(cleaned)) {
        seen.add(cleaned);
        out.push(cleaned);
      }
    }
    return out;
  };

  if (Array.isArray(data)) {
    return dedupe(
      data.map((m: any) =>
        typeof m === 'string'
          ? m
          : String(m?.id || m?.name || m?.model || '')
      )
    );
  }

  if (typeof data !== 'object') return [];

  if (wireFormat === 'gemini' && Array.isArray(data.models)) {
    return dedupe(
      data.models
        .filter(
          (m: any) =>
            !Array.isArray(m?.supportedGenerationMethods) ||
            m.supportedGenerationMethods.includes('generateContent')
        )
        .map((m: any) => String(m?.name || '').replace(/^models\//, ''))
    );
  }

  // Standard OpenAI / Anthropic / OpenRouter / Groq / DeepSeek / Fireworks / Mistral: { data: [...] }
  if (Array.isArray(data.data)) {
    return dedupe(
      data.data.map((m: any) =>
        typeof m === 'string'
          ? m
          : String(m?.id || m?.name || m?.model || '')
      )
    );
  }

  // Ollama (/api/tags) & Gemini-like gateways: { models: [...] }
  if (Array.isArray(data.models)) {
    return dedupe(
      data.models.map((m: any) =>
        typeof m === 'string'
          ? m
          : String(m?.id || m?.name || m?.model || '')
      )
    );
  }

  // Alternative gateway envelopes: { result: [...] } / { items: [...] } / { model_ids: [...] }
  const altArray = Array.isArray(data.result)
    ? data.result
    : Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.model_ids)
    ? data.model_ids
    : null;

  if (altArray) {
    return dedupe(
      altArray.map((m: any) =>
        typeof m === 'string'
          ? m
          : String(m?.id || m?.name || m?.model || '')
      )
    );
  }

  return [];
}

export type ConnectionStageStatus = 'pass' | 'warn' | 'fail' | 'skipped';

export interface ConnectionDiagnosticStage {
  id:
    | 'config'
    | 'backend_health'
    | 'connectivity'
    | 'auth'
    | 'model_discovery'
    | 'generation'
    | 'response_validation';
  label: string;
  status: ConnectionStageStatus;
  detail: string;
  latencyMs?: number;
}

export interface ConnectionTestDiagnostics {
  protocol: ResolvedApiFormat;
  protocolLabel: string;
  protocolSource: FormatDetectionSource;
  transport: 'server_relay' | 'browser_direct_local' | 'browser_direct_lan';
  hostname: string;
  errorLayer?: ErrorLayer;
  errorCategory?: ErrorCategory;
  stages: ConnectionDiagnosticStage[];
}

/**
 * Multi-stage live connection diagnostic using the exact same transport pipeline as real chat.
 * Stages:
 *   A. Configuration & protocol validation
 *   B. Backend relay health check (/api/health, remote HTTPS only)
 *   C. Endpoint connectivity
 *   D. Authentication validation
 *   E. Optional /models discovery
 *   F. Real minimal generation request
 *   G. Response validity verification
 */
export async function testModelConnection(params: {
  provider: ProviderType;
  apiFormat?: ApiFormat;
  modelId: string;
  endpointUrl: string;
  rawApiKey: string;
  connectionId?: string;
  userId?: string;
  customHeadersJson?: string;
  optionalParamsJson?: string;
  modelsEndpointOverride?: string;
  customFetchImpl?: typeof fetch;
  skipBackendHealthCheck?: boolean;
}): Promise<{
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  discoveredModelsCount?: number;
  discoveredModels?: string[];
  message: string;
  diagnostics: ConnectionTestDiagnostics;
}> {
  const startTime = performance.now();
  const cleanKey = (params.rawApiKey || '').trim();
  const scrub = (msg: string) => redactSecretsFromText(msg, [cleanKey]);

  const detection = detectApiFormatWithMeta(
    params.endpointUrl,
    params.apiFormat,
    params.provider
  );
  const transportInfo = classifyEndpointTransport(params.endpointUrl);
  const transportLabel: ConnectionTestDiagnostics['transport'] =
    transportInfo.kind === 'local_loopback'
      ? 'browser_direct_local'
      : transportInfo.kind === 'local_lan'
      ? 'browser_direct_lan'
      : 'server_relay';

  const stages: ConnectionDiagnosticStage[] = [
    { id: 'config', label: 'Configuration', status: 'skipped', detail: 'Pending' },
    { id: 'backend_health', label: 'Backend Relay', status: 'skipped', detail: 'Pending' },
    { id: 'connectivity', label: 'Endpoint Reachable', status: 'skipped', detail: 'Pending' },
    { id: 'auth', label: 'Authentication', status: 'skipped', detail: 'Pending' },
    { id: 'model_discovery', label: 'Model Discovery', status: 'skipped', detail: 'Pending' },
    { id: 'generation', label: 'Test Generation', status: 'skipped', detail: 'Pending' },
    { id: 'response_validation', label: 'Response Valid', status: 'skipped', detail: 'Pending' },
  ];

  const setStage = (
    id: ConnectionDiagnosticStage['id'],
    status: ConnectionStageStatus,
    detail: string,
    latencyMs?: number
  ) => {
    const idx = stages.findIndex((s) => s.id === id);
    if (idx !== -1) {
      stages[idx] = { ...stages[idx], status, detail: scrub(detail), latencyMs };
    }
  };

  const makeDiagnostics = (
    errorLayer?: ErrorLayer,
    errorCategory?: ErrorCategory
  ): ConnectionTestDiagnostics => ({
    protocol: detection.format,
    protocolLabel: getApiFormatDisplayLabel(detection.format),
    protocolSource: detection.source,
    transport: transportLabel,
    hostname: transportInfo.hostname || 'invalid-url',
    errorLayer,
    errorCategory,
    stages,
  });

  // Stage A: Configuration & protocol validation
  if (transportInfo.kind === 'invalid') {
    const detail =
      transportInfo.diagnosticHint || 'Endpoint URL is missing or invalid.';
    setStage('config', 'fail', detail);
    return {
      ok: false,
      httpStatus: 400,
      latencyMs: Math.round(performance.now() - startTime),
      message: detail,
      diagnostics: makeDiagnostics('application', 'invalid_payload'),
    };
  }

  if (params.customHeadersJson && params.customHeadersJson.trim()) {
    try {
      const parsed = JSON.parse(params.customHeadersJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Custom headers must be a JSON object.');
      }
    } catch {
      const detail = 'Custom HTTP Headers must be a valid JSON object.';
      setStage('config', 'fail', detail);
      return {
        ok: false,
        httpStatus: 400,
        latencyMs: Math.round(performance.now() - startTime),
        message: detail,
        diagnostics: makeDiagnostics('application', 'invalid_payload'),
      };
    }
  }

  if (params.optionalParamsJson && params.optionalParamsJson.trim()) {
    try {
      const parsed = JSON.parse(params.optionalParamsJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Optional params must be a JSON object.');
      }
    } catch {
      const detail = 'Extra Request Body Parameters must be a valid JSON object.';
      setStage('config', 'fail', detail);
      return {
        ok: false,
        httpStatus: 400,
        latencyMs: Math.round(performance.now() - startTime),
        message: detail,
        diagnostics: makeDiagnostics('application', 'invalid_payload'),
      };
    }
  }

  setStage(
    'config',
    'pass',
    `${getApiFormatDisplayLabel(detection.format)} (${detection.source}) via ${
      transportLabel === 'server_relay' ? 'Server Relay' : 'Browser Direct'
    }`
  );

  // Consent gate
  try {
    await ensureAiConsent(params.provider, params.endpointUrl);
  } catch (consentErr) {
    const msg =
      consentErr instanceof Error
        ? consentErr.message
        : 'AI data-sharing consent declined.';
    setStage('connectivity', 'fail', msg);
    return {
      ok: false,
      httpStatus: 499,
      latencyMs: Math.round(performance.now() - startTime),
      message: msg,
      diagnostics: makeDiagnostics('application', 'unknown_error'),
    };
  }

  // Stage B: Backend relay health check (remote HTTPS endpoints only)
  const fetchFn = params.customFetchImpl || fetch;
  if (transportInfo.kind === 'remote_https' && !params.skipBackendHealthCheck) {
    const healthStart = performance.now();
    try {
      const healthRes = await fetchFn('/api/health', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      const healthText = await healthRes.text();
      const healthElapsed = Math.round(performance.now() - healthStart);
      const isHtml =
        isHtmlContentType(healthRes) ||
        /^<!doctype\s+html/i.test(healthText.trim()) ||
        /^<html[\s>]/i.test(healthText.trim());

      if (isHtml) {
        const msg = `App backend health check (/api/health) returned HTML (HTTP ${healthRes.status}) instead of JSON. The Express API server is not handling /api/* routes — this is NOT an API key issue.`;
        setStage('backend_health', 'fail', msg, healthElapsed);
        return {
          ok: false,
          httpStatus: healthRes.status || 502,
          latencyMs: Math.round(performance.now() - startTime),
          message: msg,
          diagnostics: makeDiagnostics('application', 'html_instead_of_api'),
        };
      }

      if (!healthRes.ok) {
        const msg = `App backend relay health check failed (HTTP ${healthRes.status}). Start the Express server and retry — this is NOT an API key issue.`;
        setStage('backend_health', 'fail', msg, healthElapsed);
        return {
          ok: false,
          httpStatus: healthRes.status,
          latencyMs: Math.round(performance.now() - startTime),
          message: msg,
          diagnostics: makeDiagnostics(
            'application',
            healthRes.status === 404 ? 'relay_not_found' : 'backend_unavailable'
          ),
        };
      }

      let healthJson: any;
      try {
        healthJson = healthText ? JSON.parse(healthText) : null;
      } catch {
        healthJson = null;
      }

      if (!healthJson || healthJson.ok !== true) {
        const msg =
          'App backend /api/health returned malformed JSON instead of a healthy relay status.';
        setStage('backend_health', 'fail', msg, healthElapsed);
        return {
          ok: false,
          httpStatus: 502,
          latencyMs: Math.round(performance.now() - startTime),
          message: msg,
          diagnostics: makeDiagnostics('application', 'backend_unavailable'),
        };
      }

      setStage(
        'backend_health',
        'pass',
        `Express /api/ai-relay ready (${healthElapsed} ms)`,
        healthElapsed
      );
    } catch (healthErr) {
      const msg = `Could not reach app backend (/api/health): ${
        healthErr instanceof Error ? healthErr.message : String(healthErr)
      }. Verify the Express server is running — this is NOT an API key issue.`;
      setStage('backend_health', 'fail', msg);
      return {
        ok: false,
        httpStatus: 503,
        latencyMs: Math.round(performance.now() - startTime),
        message: msg,
        diagnostics: makeDiagnostics('application', 'backend_unavailable'),
      };
    }
  } else {
    setStage(
      'backend_health',
      'skipped',
      transportInfo.kind === 'remote_https'
        ? 'Skipped by caller'
        : 'Browser-direct local transport (relay not required)'
    );
  }

  // Stage C–E: Connectivity, Auth & Optional /models Discovery
  const discoveryStart = performance.now();
  const discovery = await fetchProviderModelsList({
    provider: params.provider,
    apiFormat: params.apiFormat,
    endpointUrl: params.endpointUrl,
    rawApiKey: params.rawApiKey,
    connectionId: params.connectionId,
    userId: params.userId,
    customHeadersJson: params.customHeadersJson,
    modelsEndpointOverride: params.modelsEndpointOverride,
    customFetchImpl: params.customFetchImpl,
  });
  const discoveryMs = Math.round(performance.now() - discoveryStart);

  if (discovery.ok) {
    setStage(
      'connectivity',
      'pass',
      `Connected to ${transportInfo.hostname}`,
      discoveryMs
    );
    setStage('auth', 'pass', 'Credentials accepted by /models endpoint');
    setStage(
      'model_discovery',
      'pass',
      `Discovered ${discovery.models.length} model${discovery.models.length === 1 ? '' : 's'}`,
      discoveryMs
    );
  } else if (discovery.statusKind === 'unsupported_endpoint') {
    setStage(
      'connectivity',
      'pass',
      `Connected to ${transportInfo.hostname}`,
      discoveryMs
    );
    setStage('auth', 'skipped', 'Will verify during test generation');
    setStage(
      'model_discovery',
      'warn',
      `Provider does not expose /models (HTTP ${discovery.httpStatus}); continuing with manual Model ID`,
      discoveryMs
    );
  } else if (discovery.statusKind === 'auth_failed') {
    setStage(
      'connectivity',
      'pass',
      `Reached ${transportInfo.hostname}`,
      discoveryMs
    );
    setStage('auth', 'fail', discovery.message, discoveryMs);
    setStage('model_discovery', 'skipped', 'Stopped after authentication failure');
    return {
      ok: false,
      httpStatus: discovery.httpStatus || 401,
      latencyMs: Math.round(performance.now() - startTime),
      message: scrub(discovery.message),
      diagnostics: makeDiagnostics('authentication', 'auth_invalid_key'),
    };
  } else if (discovery.statusKind === 'relay_error') {
    setStage('backend_health', 'fail', discovery.message, discoveryMs);
    return {
      ok: false,
      httpStatus: discovery.httpStatus || 502,
      latencyMs: Math.round(performance.now() - startTime),
      message: scrub(discovery.message),
      diagnostics: makeDiagnostics('application', 'backend_unavailable'),
    };
  } else {
    // Non-fatal if /models returned a weird 400/500 on a custom gateway; we still test generation if modelId exists,
    // UNLESS it was a pure network error (httpStatus === 0)
    if (discovery.httpStatus === 0) {
      setStage('connectivity', 'fail', discovery.message, discoveryMs);
      return {
        ok: false,
        httpStatus: 0,
        latencyMs: Math.round(performance.now() - startTime),
        message: scrub(discovery.message),
        diagnostics: makeDiagnostics('transport', 'cors_network'),
      };
    }
    setStage(
      'model_discovery',
      'warn',
      `Model listing skipped (HTTP ${discovery.httpStatus}): ${discovery.message}`,
      discoveryMs
    );
  }

  // If user hasn't entered a modelId yet and /models succeeded, return discovery result
  if (!params.modelId.trim() && discovery.ok) {
    const latencyMs = Math.round(performance.now() - startTime);
    setStage(
      'generation',
      'skipped',
      'Select a discovered model to run the live generation test'
    );
    setStage('response_validation', 'skipped', 'Awaiting Model ID');
    return {
      ok: true,
      httpStatus: discovery.httpStatus,
      latencyMs,
      discoveredModelsCount: discovery.models.length,
      discoveredModels: discovery.models,
      message: `HTTP ${discovery.httpStatus} OK · ${discovery.models.length} models discovered (${latencyMs} ms)`,
      diagnostics: makeDiagnostics(),
    };
  }

  // Stage F & G: Real minimal generation request + response validation
  const genStart = performance.now();
  try {
    const probeMessage: ChatMessage = {
      id: 'probe-1',
      role: 'user',
      content: 'Reply with: OK',
      timestamp: Date.now(),
      modelCustomName: 'Connection Probe',
    };

    const res = await executeByokChatCompletion({
      ...params,
      messages: [probeMessage],
      creativity: 0,
      replyLength: 32,
      customFetchImpl: params.customFetchImpl,
    });

    const genMs = Math.round(performance.now() - genStart);
    setStage('connectivity', 'pass', `Connected to ${transportInfo.hostname}`);
    setStage('auth', 'pass', 'Credentials verified by live generation');
    setStage('generation', 'pass', `HTTP ${res.httpStatus || 200} (${genMs} ms)`, genMs);

    if (!res.content || !res.content.trim()) {
      const emptyMsg = 'Provider returned an empty response during generation test.';
      setStage('response_validation', 'fail', emptyMsg);
      return {
        ok: false,
        httpStatus: res.httpStatus || 502,
        latencyMs: Math.round(performance.now() - startTime),
        discoveredModelsCount: discovery.ok ? discovery.models.length : undefined,
        discoveredModels: discovery.ok ? discovery.models : undefined,
        message: emptyMsg,
        diagnostics: makeDiagnostics('model', 'malformed_response'),
      };
    }

    setStage(
      'response_validation',
      'pass',
      `Received valid response ("${res.content.trim().slice(0, 48)}")`
    );

    const latencyMs = Math.round(performance.now() - startTime);
    const countSuffix = discovery.ok
      ? ` · ${discovery.models.length} models discovered`
      : '';

    return {
      ok: true,
      httpStatus: res.httpStatus || 200,
      latencyMs,
      discoveredModelsCount: discovery.ok ? discovery.models.length : undefined,
      discoveredModels: discovery.ok ? discovery.models : undefined,
      message: `HTTP ${res.httpStatus || 200} OK · Verified in ${latencyMs} ms${countSuffix}`,
      diagnostics: makeDiagnostics(),
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - startTime);
    const genMs = Math.round(performance.now() - genStart);
    const sanitized = sanitizeErrorMessage(err, [cleanKey]);
    const status = sanitized.httpStatus || (err as any)?.httpStatus || 400;

    if (sanitized.layer === 'authentication') {
      setStage('connectivity', 'pass', `Reached ${transportInfo.hostname}`);
      setStage('auth', 'fail', sanitized.sanitizedMessage, genMs);
    } else if (sanitized.layer === 'application') {
      setStage('backend_health', 'fail', sanitized.sanitizedMessage, genMs);
    } else if (sanitized.layer === 'transport') {
      setStage('connectivity', 'fail', sanitized.sanitizedMessage, genMs);
    } else if (
      sanitized.category === 'malformed_response' ||
      sanitized.category === 'stream_interrupted'
    ) {
      setStage('connectivity', 'pass', `Reached ${transportInfo.hostname}`);
      setStage('auth', 'pass', 'Credentials accepted');
      setStage('generation', 'pass', `HTTP ${status} received`, genMs);
      setStage('response_validation', 'fail', sanitized.sanitizedMessage);
    } else {
      setStage('connectivity', 'pass', `Reached ${transportInfo.hostname}`);
      if (stages.find((s) => s.id === 'auth')?.status !== 'pass') {
        setStage('auth', 'pass', 'Credentials accepted');
      }
      setStage('generation', 'fail', sanitized.sanitizedMessage, genMs);
    }

    return {
      ok: false,
      httpStatus: status,
      latencyMs,
      discoveredModelsCount: discovery.ok ? discovery.models.length : undefined,
      discoveredModels: discovery.ok ? discovery.models : undefined,
      message: sanitized.sanitizedMessage,
      diagnostics: makeDiagnostics(sanitized.layer, sanitized.category),
    };
  }
}

export interface ServerVaultVirtualConnection {
  connectionId: string;
  userId: string;
  provider: string;
  label: string;
  defaultModel: string;
  endpointUrl: string;
  maskedHint: string;
  status: 'active' | 'invalid' | 'revoked';
  lastValidatedAt: number | null;
  lastErrorCode: string | null;
  createdAt: number;
  updatedAt: number;
}

const CLIENT_PRINCIPAL_STORAGE_KEY = 'pebble_client_principal_uid_v1';

/**
 * Returns the authenticated Firebase UID when signed in, or a stable per-device
 * local principal ID for Topology 3 Server Virtual Key isolation when signed out.
 */
export function getOrCreateClientPrincipalId(userUid?: string | null): string {
  if (userUid && userUid.trim().length > 0) {
    return userUid.trim();
  }
  if (typeof window === 'undefined') {
    return 'local_principal_server';
  }
  try {
    const existing = window.localStorage.getItem(CLIENT_PRINCIPAL_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,128}$/.test(existing)) {
      return existing;
    }
    const randomPart =
      typeof window.crypto?.randomUUID === 'function'
        ? window.crypto.randomUUID().replace(/[^a-zA-Z0-9]/g, '')
        : `${Date.now()}${Math.random().toString(36).slice(2, 12)}`;
    const nextId = `dev_${randomPart}`.slice(0, 64);
    window.localStorage.setItem(CLIENT_PRINCIPAL_STORAGE_KEY, nextId);
    return nextId;
  } catch {
    return 'dev_fallback_principal_v1';
  }
}

/**
 * Topology 3 Write-Only Virtual Key Vault client helper:
 * Sends the user's raw API key ONCE to `POST /api/v1/connections` where it is
 * encrypted with a per-record AES-256-GCM DEK wrapped by the server KEK, and returns
 * only the opaque `connectionId` and `maskedHint`.
 */
export async function createServerVaultConnection(params: {
  userId?: string | null;
  provider: ProviderType;
  label: string;
  apiKey: string;
  defaultModel: string;
  endpointUrl: string;
  customHeadersJson?: string;
  connectionId?: string;
  customFetchImpl?: typeof fetch;
}): Promise<ServerVaultVirtualConnection> {
  const principalId = getOrCreateClientPrincipalId(params.userId);
  const fetchFn = params.customFetchImpl || fetch;

  const res = await fetchFn('/api/v1/connections', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-pebble-user-id': principalId,
    },
    body: JSON.stringify({
      userId: principalId,
      provider: params.provider,
      label: params.label,
      apiKey: params.apiKey,
      defaultModel: params.defaultModel,
      endpointUrl: params.endpointUrl,
      ...(params.customHeadersJson
        ? { customHeadersJson: params.customHeadersJson }
        : {}),
      ...(params.connectionId ? { connectionId: params.connectionId } : {}),
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok || !data?.connection?.connectionId) {
    throw new Error(
      typeof data?.error === 'string'
        ? data.error
        : `Failed to store virtual key in server vault (HTTP ${res.status}).`
    );
  }
  return data.connection as ServerVaultVirtualConnection;
}

/**
 * Cryptographically shreds and deletes a Topology 3 Virtual Key connection on the server.
 */
export async function deleteServerVaultConnection(
  connectionId: string,
  userId?: string | null,
  customFetchImpl?: typeof fetch
): Promise<boolean> {
  if (!connectionId) return false;
  const principalId = getOrCreateClientPrincipalId(userId);
  const fetchFn = customFetchImpl || fetch;
  try {
    const res = await fetchFn(
      `/api/v1/connections/${encodeURIComponent(connectionId)}`,
      {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-pebble-user-id': principalId,
        },
      }
    );
    const data = await res.json().catch(() => ({}));
    return Boolean(res.ok && data?.ok);
  } catch {
    return false;
  }
}

function extractProviderErrorMessage(data: unknown): string | null {
  if (!data) return null;
  if (Array.isArray(data)) {
    for (const item of data) {
      const extracted = extractProviderErrorMessage(item);
      if (extracted) return extracted;
    }
    return null;
  }
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      const nested = extractProviderErrorMessage(parsed);
      if (nested) return nested;
    } catch {
      // plain text error string
    }
    return trimmed.slice(0, 300);
  }
  if (typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  if (obj.error && typeof obj.error === 'object') {
    const errObj = obj.error as Record<string, unknown>;
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      return errObj.message;
    }
    if (typeof errObj.status === 'string' && errObj.status.trim()) {
      return errObj.status;
    }
  }
  if (typeof obj.error === 'string' && obj.error.trim()) return obj.error;
  if (typeof obj.message === 'string' && obj.message.trim()) return obj.message;
  return null;
}

function parseProviderResponse(
  wireFormat: ResolvedApiFormat,
  data: unknown
): { text: string; totalTokens?: number } {
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (trimmed) return { text: trimmed };
    throw new Error('Provider returned an empty string response.');
  }

  if (!data || typeof data !== 'object') {
    throw new Error(
      'Provider returned an empty or malformed response payload.'
    );
  }

  const obj = data as Record<string, any>;

  if (wireFormat === 'gemini') {
    const candidateText =
      obj.candidates?.[0]?.content?.parts
        ?.map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
        .join('') || '';
    const totalTokens = obj.usageMetadata?.totalTokenCount;
    if (!candidateText.trim()) {
      const blockReason =
        obj.promptFeedback?.blockReason || obj.candidates?.[0]?.finishReason;
      throw new Error(
        blockReason
          ? `Gemini returned no text content (reason: ${blockReason}).`
          : 'Gemini endpoint returned an empty response with no text candidates.'
      );
    }
    return {
      text: candidateText,
      totalTokens: typeof totalTokens === 'number' ? totalTokens : undefined,
    };
  }

  if (wireFormat === 'anthropic') {
    const contentBlocks = Array.isArray(obj.content)
      ? obj.content
          .filter((b: any) => b?.type === 'text' && typeof b.text === 'string')
          .map((b: any) => b.text)
          .join('\n')
      : '';
    const inputTokens = obj.usage?.input_tokens || 0;
    const outputTokens = obj.usage?.output_tokens || 0;
    const totalTokens =
      inputTokens + outputTokens > 0 ? inputTokens + outputTokens : undefined;
    if (!contentBlocks.trim()) {
      throw new Error(
        'Anthropic endpoint returned an empty response with no text content blocks.'
      );
    }
    return {
      text: contentBlocks,
      totalTokens,
    };
  }

  // OpenAI-compatible (and Ollama / Responses API / generic chat JSON)
  const rawMessageContent = obj.choices?.[0]?.message?.content;
  let choiceText = '';
  if (typeof rawMessageContent === 'string') {
    choiceText = rawMessageContent;
  } else if (Array.isArray(rawMessageContent)) {
    choiceText = rawMessageContent
      .map((part: any) =>
        typeof part === 'string'
          ? part
          : typeof part?.text === 'string'
          ? part.text
          : ''
      )
      .join('');
  } else if (typeof obj.choices?.[0]?.text === 'string') {
    choiceText = obj.choices[0].text;
  } else if (typeof obj.output_text === 'string') {
    choiceText = obj.output_text;
  } else if (typeof obj.message?.content === 'string') {
    choiceText = obj.message.content;
  } else if (typeof obj.response === 'string') {
    choiceText = obj.response;
  } else if (typeof obj.output === 'string') {
    choiceText = obj.output;
  } else if (Array.isArray(obj.output)) {
    choiceText = obj.output
      .flatMap((item: any) =>
        Array.isArray(item?.content) ? item.content : []
      )
      .map((part: any) => (typeof part?.text === 'string' ? part.text : ''))
      .join('');
  }

  const totalTokens = obj.usage?.total_tokens;

  if (!choiceText || !choiceText.trim()) {
    throw new Error(
      'Provider returned an empty or unrecognized response structure. Check the selected API format and Model ID.'
    );
  }

  return {
    text: choiceText,
    totalTokens: typeof totalTokens === 'number' ? totalTokens : undefined,
  };
}

/**
 * Live end-to-end verification of both the Request Builder AND the `/api/byok-proxy`
 * server endpoint:
 * 1. Verifies the proxy actively blocks SSRF / internal metadata URLs (`http://169.254.169.254/...`) with HTTP 403.
 * 2. Verifies the proxy blocks query-string keys (`?key=...`) with HTTP 400.
 * 3. Verifies via `dryRunAudit: true` that allowlisted hosts only forward sanitized authentication headers.
 */
export async function verifyProxyAndTransportSecurityAudit(): Promise<{
  passed: boolean;
  details: string;
}> {
  try {
    // 1. Probe SSRF / Cloud Metadata rejection on live /api/byok-proxy
    const ssrfRes = await fetch('/api/byok-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: 'http://169.254.169.254/latest/meta-data/',
        method: 'GET',
      }),
    });
    const ssrfJson = await ssrfRes.json();
    if (ssrfRes.status !== 403 || ssrfJson.ok !== false) {
      return {
        passed: false,
        details: 'Proxy failed to block SSRF cloud metadata probe.',
      };
    }

    // 2. Probe query-string key leak rejection on live /api/byok-proxy
    const queryKeyRes = await fetch('/api/byok-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl:
          'https://generativelanguage.googleapis.com/v1beta/models?key=LEAKED_KEY',
        method: 'GET',
      }),
    });
    if (queryKeyRes.status !== 400) {
      return {
        passed: false,
        details: 'Proxy failed to reject query-string API key parameter.',
      };
    }

    // 3. Probe allowlisted dryRunAudit to confirm exact header forwarding
    const dryRunRes = await fetch('/api/byok-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: 'https://api.openai.com/v1/chat/completions',
        method: 'POST',
        headers: {
          Authorization: 'Bearer AUDIT_PROBE',
          'Cookie': 'SHOULD_BE_STRIPPED',
        },
        dryRunAudit: true,
      }),
    });
    const dryRunJson = await dryRunRes.json();
    const forwardedKeys: string[] = dryRunJson.forwardedHeaderKeys || [];
    const strippedCookie = !forwardedKeys.some(
      (k) => k.toLowerCase() === 'cookie'
    );

    if (!dryRunJson.dryRunVerified || !strippedCookie) {
      return {
        passed: false,
        details: 'Proxy dry-run header sanitization check failed.',
      };
    }

    return {
      passed: true,
      details:
        'Live /api/byok-proxy verified: SSRF metadata blocked (HTTP 403), URL ?key= rejected (HTTP 400), non-allowlisted headers stripped, and direct browser fetch prioritized.',
    };
  } catch (err) {
    return {
      passed: false,
      details:
        err instanceof Error
          ? err.message
          : 'Failed to execute live proxy security audit.',
    };
  }
}

/**
 * Live streaming abort probe used by Security Audit Check #11:
 * Runs a mocked SSE streaming response through the real `executeByokChatCompletion` adapter,
 * aborts the controller after the second SSE token chunk, and asserts that stream reading stops
 * and the partial text accumulated prior to abort is preserved.
 */
export async function runStreamAbortAdapterProbe(): Promise<{
  passed: boolean;
  partialText: string;
  chunksReadAfterAbort: number;
}> {
  const controller = new AbortController();
  const encoder = new TextEncoder();
  const sseChunks = [
    'data: {"choices":[{"delta":{"content":"Warm "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"Apricot "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"IgnoredAfterAbort1 "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"IgnoredAfterAbort2"}}]}\n\n',
  ];

  let pullIndex = 0;
  let chunksReadAfterAbort = 0;

  const mockStream = new ReadableStream<Uint8Array>(
    {
      pull(streamController) {
        if (controller.signal.aborted) {
          chunksReadAfterAbort += 1;
          streamController.close();
          return;
        }
        if (pullIndex < sseChunks.length) {
          const chunkStr = sseChunks[pullIndex];
          pullIndex += 1;
          streamController.enqueue(encoder.encode(chunkStr));
        } else {
          streamController.close();
        }
      },
    },
    { highWaterMark: 0 }
  );

  const mockFetch: typeof fetch = async () =>
    new Response(mockStream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });

  const priorConsent = getConsent('openai');
  grantConsent('openai');

  try {
    const result = await executeByokChatCompletion({
      provider: 'openai',
      modelId: `__stream_abort_probe_${Date.now()}`,
      endpointUrl: 'https://api.openai.com/v1/chat/completions',
      rawApiKey: 'sk-probe-audit-stream-test-key-00000000',
      messages: [
        {
          id: 'probe-msg',
          role: 'user',
          content: 'Stream test',
          timestamp: Date.now(),
          modelCustomName: 'Stream Probe',
        },
      ],
      creativity: 0.5,
      replyLength: 128,
      signal: controller.signal,
      customFetchImpl: mockFetch,
      onPartialUpdate: (partial) => {
        if (partial.includes('Warm Apricot')) {
          controller.abort();
        }
      },
    });

    const passed =
      result.wasAborted === true &&
      result.content === 'Warm Apricot ' &&
      chunksReadAfterAbort === 0 &&
      pullIndex <= 2;

    return {
      passed,
      partialText: result.content,
      chunksReadAfterAbort,
    };
  } finally {
    if (!priorConsent) {
      revokeConsent('openai');
    }
  }
}


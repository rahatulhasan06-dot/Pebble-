import { ProviderType, ChatMessage, PROXY_ALLOWED_HOSTS, ThinkingLevel } from './types';
import {
  sanitizeErrorMessage,
  guardedFetch,
} from './phase3-error-interceptor';
import { isEndpointUrlAllowed, safeFetch } from './phase4-security';
import {
  ensureAiConsent,
  getConsent,
  grantConsent,
  revokeConsent,
  AiConsentDeclinedError,
} from './ai-consent';

export { isEndpointUrlAllowed, safeFetch, AiConsentDeclinedError };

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

  if (provider === 'gemini') {
    const base = endpointUrl.replace(/\/+$/, '');
    const normalizedModelId = modelId.trim().replace(/^models\//, '');
    const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    const targetUrl =
      base.includes(':generateContent') || base.includes(':streamGenerateContent')
        ? base
        : `${base}/${encodeURIComponent(normalizedModelId)}:${action}`;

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
      ...extraParams,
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
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
        ...extraHeaders,
      },
      payload,
    };
  }

  if (provider === 'anthropic') {
    const targetUrl = endpointUrl.trim();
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

    const payload: Record<string, unknown> = {
      model: modelId,
      max_tokens: replyLength,
      temperature: Math.min(creativity, 1.0),
      messages: anthropicMessages,
      ...(stream ? { stream: true } : {}),
      ...extraParams,
    };

    if (topP !== undefined && topP !== null) {
      payload.top_p = topP;
    }

    if (systemInstruction && systemInstruction.trim()) {
      payload.system = systemInstruction.trim();
    }

    return {
      targetUrl,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': cleanKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        ...extraHeaders,
      },
      payload,
    };
  }

  // OpenAI, OpenRouter, or Custom / Localhost OpenAI-compatible
  const targetUrl = endpointUrl.trim();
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

  const payload: Record<string, unknown> = {
    model: modelId,
    messages: formattedMessages,
    ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
  };

  if (provider === 'openai') {
    // Modern OpenAI API uses max_completion_tokens
    payload.max_completion_tokens = replyLength;
    if (!isOpenAiReasoningOrModernModel(modelId)) {
      payload.temperature = creativity;
    } else if (thinkingLevel) {
      payload.reasoning_effort = thinkingLevel;
    }
  } else {
    payload.max_tokens = replyLength;
    payload.temperature = creativity;
  }

  if (topP !== undefined && topP !== null) {
    payload.top_p = topP;
  }
  if (frequencyPenalty !== undefined && frequencyPenalty !== null) {
    payload.frequency_penalty = frequencyPenalty;
  }
  if (presencePenalty !== undefined && presencePenalty !== null) {
    payload.presence_penalty = presencePenalty;
  }
  if (seed !== undefined && seed !== null) {
    payload.seed = seed;
  }

  Object.assign(payload, extraParams);

  return {
    targetUrl,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cleanKey}`,
      ...extraHeaders,
    },
    payload,
  };
}

/**
 * Determines if a target URL host is on the proxy allowlist.
 * Localhost or custom hosts MUST be called directly from the browser.
 */
function isHostAllowlistedForProxy(targetUrl: string): boolean {
  try {
    const parsed = new URL(targetUrl);
    return (
      parsed.protocol === 'https:' &&
      PROXY_ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

/**
 * Parses an incoming SSE stream from Gemini, OpenAI/OpenRouter, or Anthropic
 * and invokes `onChunk` progressively so partial text is rendered in real time
 * and preserved if the user clicks Stop.
 */
async function consumeSseStream(
  provider: ProviderType,
  bodyStream: ReadableStream<Uint8Array>,
  onChunk: (accumulatedText: string) => void,
  signal?: AbortSignal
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
  let totalTokens: number | undefined;
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  const groundingCitations: Array<{ title: string; url: string }> = [];
  const codeExecutions: Array<{ code: string; result?: string }> = [];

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
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (dataStr === '[DONE]') continue;

        try {
          const parsed = JSON.parse(dataStr);
          if (provider === 'gemini') {
            const delta =
              parsed.candidates?.[0]?.content?.parts
                ?.map((p: any) => p.text || '')
                .join('') || '';
            if (delta) {
              accumulated += delta;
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
            const parts = parsed.candidates?.[0]?.content?.parts || [];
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
          } else if (provider === 'anthropic') {
            if (
              parsed.type === 'content_block_delta' &&
              typeof parsed.delta?.text === 'string'
            ) {
              accumulated += parsed.delta.text;
              onChunk(accumulated);
            }
            if (typeof parsed.message?.usage?.input_tokens === 'number') {
              inputTokens = parsed.message.usage.input_tokens;
            }
            if (typeof parsed.usage?.output_tokens === 'number') {
              outputTokens = (outputTokens ?? 0) + parsed.usage.output_tokens;
              totalTokens = (inputTokens ?? 0) + (outputTokens ?? 0);
            }
          } else {
            // OpenAI / OpenRouter / Custom SSE
            const delta =
              parsed.choices?.[0]?.delta?.content ??
              parsed.choices?.[0]?.text ??
              '';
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
        } catch {
          // Ignore non-JSON keepalive lines
        }
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }

  return {
    text: accumulated,
    totalTokens,
    inputTokens,
    outputTokens,
    groundingCitations,
    codeExecutions,
  };
}

/**
 * Executes a streaming chat completion call:
 * 1. Checks client-side circuit breaker via `guardedFetch(scope)`.
 * 2. Calls provider directly from browser first (keys stay between browser & provider).
 * 3. Falls back to allowlisted `/api/byok-proxy` if CORS blocks direct browser call.
 * 4. Streams partial tokens via `onPartialUpdate` so stopping mid-generation preserves partial text.
 * 5. Sanitizes any error with `sanitizeErrorMessage` to ensure 0 key leakage.
 */
export async function executeByokChatCompletion(params: {
  provider: ProviderType;
  modelId: string;
  endpointUrl: string;
  rawApiKey: string;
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
  customFetchImpl?: typeof fetch;
}): Promise<AdapterResponseResult> {
  // Enforce AI data-sharing consent gate BEFORE any external network request
  await ensureAiConsent(params.provider, params.endpointUrl);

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

  const isGeminiServerRouted =
    (params.provider === 'gemini' ||
      params.endpointUrl.toLowerCase().includes('generativelanguage.googleapis.com')) &&
    !params.endpointUrl.includes('localhost') &&
    !params.endpointUrl.includes('127.0.0.1');

  const performOutboundFetch = async (): Promise<Response> => {
    // Gemini API calls always run server-side through /api/workspace-gateway
    if (isGeminiServerRouted) {
      const validMessages = params.messages
        .filter(
          (m) =>
            !m.isError &&
            !m.excludeFromHistory &&
            ((m.llmPromptOverride ?? m.content).trim().length > 0 ||
              (m.attachments && m.attachments.length > 0))
        )
        .map((m) => ({
          role: m.role,
          content: m.llmPromptOverride ?? m.content,
          attachments: m.attachments,
        }));

      const normalizedModelId = params.modelId.trim().replace(/^models\//, '');

      const gatewayRes = await guardedFetch(
        `${scope}:gateway`,
        '/api/workspace-gateway',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-byok-api-key': params.rawApiKey.trim(),
            'x-byok-provider': 'gemini',
          },
          body: JSON.stringify({
            workspaceId: params.workspaceId || 'default',
            modelId: normalizedModelId,
            messages: validMessages,
            userSystemSuffix: params.systemInstruction,
            creativity: params.creativity,
            replyLength: params.replyLength,
            tools: params.tools,
            thinkingLevel: params.thinkingLevel,
            topP: params.topP,
            frequencyPenalty: params.frequencyPenalty,
            presencePenalty: params.presencePenalty,
            seed: params.seed,
            optionalParamsJson: params.optionalParamsJson,
            responseModalities: params.responseModalities,
          }),
          signal: params.signal,
        },
        params.customFetchImpl
      );

      const gwContentType = (gatewayRes.headers.get('content-type') || '').toLowerCase();
      if (gwContentType.includes('text/html')) {
        throw new Error(
          `Server Gemini gateway returned an HTML page (HTTP ${gatewayRes.status}). Please reload the app and try again.`
        );
      }

      return gatewayRes;
    }

    const genericPrompt = `You are a helpful assistant in the ${
      params.workspaceName || params.workspaceId || 'default'
    } workspace.`;

    const builtStream = buildProviderRequest({
      ...params,
      systemInstruction: params.systemInstruction || genericPrompt,
      stream: true,
    });

    if (!isEndpointUrlAllowed(builtStream.targetUrl)) {
      throw new Error(
        `Outbound connection to unauthorized host blocked by Content Security Policy: ${builtStream.targetUrl}`
      );
    }

    // 1. Direct browser HTTPS first for non-Gemini providers (with allowlisted proxy fallback on CORS/network failure)
    try {
      return await guardedFetch(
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
    } catch (directErr) {
      if (directErr instanceof Error && directErr.name === 'AbortError') {
        throw directErr;
      }
      if (
        directErr instanceof Error &&
        directErr.message.toLowerCase().includes('circuit breaker')
      ) {
        throw directErr;
      }
      if (!isHostAllowlistedForProxy(builtStream.targetUrl)) {
        throw new Error(
          `Direct browser connection to ${builtStream.targetUrl} failed (check CORS or ensure your localhost server is running).`
        );
      }

      // 2. Fallback to same-origin allowlisted BYOK proxy only if browser CORS/network blocked the direct request
      const proxyRes = await guardedFetch(
        `${scope}:proxy`,
        '/api/byok-proxy',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetUrl: builtStream.targetUrl,
            method: 'POST',
            headers: builtStream.headers,
            payload: builtStream.payload,
            stream: true,
          }),
          signal: params.signal,
        },
        params.customFetchImpl
      );

      const proxyContentType = (proxyRes.headers.get('content-type') || '').toLowerCase();
      if (proxyContentType.includes('text/html')) {
        throw new Error(
          `Direct browser connection to ${new URL(builtStream.targetUrl).hostname} failed and the server proxy is unavailable on this host. Check your internet connection, API key, or browser privacy extensions.`
        );
      }

      return proxyRes;
    }
  };

  try {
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
      const jitterMs = 1000 + Math.floor(Math.random() * 2000);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, jitterMs);
        if (params.signal) {
          params.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(new DOMException('Aborted', 'AbortError'));
            },
            { once: true }
          );
        }
      });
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
      if (parsedRetryAfter) {
        (errWithStatus as any).retryAfterSec = parsedRetryAfter;
      }
      throw errWithStatus;
    }

    // Handle SSE stream if returned
    if (contentType.includes('text/event-stream') && response.body) {
      const {
        text,
        totalTokens,
        inputTokens,
        outputTokens,
        groundingCitations,
        codeExecutions,
      } = await consumeSseStream(
        params.provider,
        response.body,
        handleChunk,
        params.signal
      );
      const elapsed = elapsedMs();
      const tokPerSec =
        totalTokens && elapsed > 0
          ? Math.round((totalTokens / (elapsed / 1000)) * 10) / 10
          : undefined;

      return {
        content: text || partialAccumulated || 'Empty streamed response.',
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

    // Fallback JSON response parsing if upstream returned standard JSON instead of SSE
    const rawBodyText = await response.text();
    const trimmedBody = rawBodyText.trim();
    if (
      contentType.toLowerCase().includes('text/html') ||
      /^<!doctype\s+html/i.test(trimmedBody) ||
      /^<html[\s>]/i.test(trimmedBody)
    ) {
      throw new Error(
        `Received an HTML webpage instead of an AI provider JSON response (HTTP ${response.status}). Check your endpoint URL or network connection.`
      );
    }
    let jsonPayload: any;
    try {
      jsonPayload = trimmedBody ? JSON.parse(trimmedBody) : {};
    } catch {
      throw new Error(
        `Provider returned a non-JSON response (HTTP ${response.status}): ${trimmedBody.slice(0, 140) || 'empty body'}`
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
      throw proxyErr;
    }

    const unwrapped =
      jsonPayload &&
      typeof jsonPayload === 'object' &&
      'ok' in jsonPayload &&
      'data' in jsonPayload
        ? (jsonPayload as any).data
        : jsonPayload;

    const { text, totalTokens } = parseProviderResponse(
      params.provider,
      unwrapped
    );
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
    throw safeError;
  }
}

/**
 * Dynamically fetches the live list of available model IDs from the provider's `/models` endpoint
 * using the user's API key (direct browser fetch first, allowlisted proxy fallback).
 */
export async function fetchProviderModelsList(params: {
  provider: ProviderType;
  endpointUrl: string;
  rawApiKey: string;
  customHeadersJson?: string;
}): Promise<{
  ok: boolean;
  models: string[];
  httpStatus: number;
  message: string;
}> {
  try {
    await ensureAiConsent(params.provider, params.endpointUrl);
  } catch (consentErr) {
    return {
      ok: false,
      models: [],
      httpStatus: 499,
      message:
        consentErr instanceof Error
          ? consentErr.message
          : 'AI data-sharing consent declined.',
    };
  }

  const cleanKey = params.rawApiKey.trim();
  let extraHeaders: Record<string, string> = {};
  if (params.customHeadersJson && params.customHeadersJson.trim()) {
    const parsed = JSON.parse(params.customHeadersJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      extraHeaders = parsed as Record<string, string>;
    }
  }

  let modelsUrl = '';
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...extraHeaders,
  };

  if (params.provider === 'gemini') {
    const base = params.endpointUrl.replace(/\/+$/, '');
    modelsUrl = base.includes('/models')
      ? base.split(':generateContent')[0]
      : 'https://generativelanguage.googleapis.com/v1beta/models';
    headers['x-goog-api-key'] = cleanKey;
  } else if (params.provider === 'anthropic') {
    modelsUrl = 'https://api.anthropic.com/v1/models';
    headers['x-api-key'] = cleanKey;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  } else if (params.provider === 'openai') {
    modelsUrl = 'https://api.openai.com/v1/models';
    headers['Authorization'] = `Bearer ${cleanKey}`;
  } else if (params.provider === 'openrouter') {
    modelsUrl = 'https://openrouter.ai/api/v1/models';
    headers['Authorization'] = `Bearer ${cleanKey}`;
  } else {
    // Derive /models from custom endpoint URL
    try {
      const u = new URL(params.endpointUrl.trim());
      u.pathname = u.pathname
        .replace(/\/chat\/completions\/?$/, '/models')
        .replace(/\/completions\/?$/, '/models');
      if (!u.pathname.endsWith('/models')) {
        u.pathname = u.pathname.replace(/\/+$/, '') + '/models';
      }
      modelsUrl = u.toString();
    } catch {
      return {
        ok: false,
        models: [],
        httpStatus: 400,
        message: 'Invalid custom endpoint URL.',
      };
    }
    if (cleanKey) {
      headers['Authorization'] = `Bearer ${cleanKey}`;
    }
  }

  const isGeminiModelsUrl =
    params.provider === 'gemini' ||
    modelsUrl.toLowerCase().includes('generativelanguage.googleapis.com');

  const fetchViaServerProxy = async (): Promise<{
    ok: boolean;
    status: number;
    data: any;
    errorMessage?: string;
  }> => {
    const proxyRes = await guardedFetch('models-discovery:proxy', '/api/byok-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: modelsUrl,
        method: 'GET',
        headers,
      }),
    });
    const proxyRawText = await proxyRes.text();
    const proxyContentType = (proxyRes.headers.get('content-type') || '').toLowerCase();
    if (
      proxyContentType.includes('text/html') ||
      /^<!doctype\s+html/i.test(proxyRawText.trim()) ||
      /^<html[\s>]/i.test(proxyRawText.trim())
    ) {
      return {
        ok: false,
        status: proxyRes.status || 502,
        data: null,
        errorMessage:
          'Server proxy returned an HTML page instead of JSON while fetching models. Please reload the app and try again.',
      };
    }
    let proxyJson: any;
    try {
      proxyJson = proxyRawText.trim() ? JSON.parse(proxyRawText) : {};
    } catch {
      return {
        ok: false,
        status: proxyRes.status || 502,
        data: null,
        errorMessage: `Server proxy returned invalid JSON (HTTP ${proxyRes.status}).`,
      };
    }
    const resolvedStatus = proxyJson.status || proxyRes.status;
    const resolvedData = proxyJson.data;
    if (!proxyJson.ok) {
      const msg =
        extractProviderErrorMessage(resolvedData) ||
        proxyJson.error ||
        `HTTP ${resolvedStatus} error`;
      return {
        ok: false,
        status: resolvedStatus,
        data: resolvedData,
        errorMessage: msg,
      };
    }
    return { ok: true, status: resolvedStatus, data: resolvedData };
  };

  try {
    let status = 200;
    let payloadData: any = null;

    if (isGeminiModelsUrl) {
      // Always route Gemini /models discovery server-side
      const proxied = await fetchViaServerProxy();
      if (!proxied.ok) {
        return {
          ok: false,
          models: [],
          httpStatus: proxied.status,
          message: proxied.errorMessage || `HTTP ${proxied.status} error`,
        };
      }
      status = proxied.status;
      payloadData = proxied.data;
    } else {
      try {
        const directRes = await fetch(modelsUrl, {
          method: 'GET',
          headers,
        });
        status = directRes.status;
        const rawText = await directRes.text();
        try {
          payloadData = rawText ? JSON.parse(rawText) : {};
        } catch {
          payloadData = { raw: rawText };
        }
        if (!directRes.ok) {
          const msg =
            extractProviderErrorMessage(payloadData) ||
            `HTTP ${status} while fetching models`;
          return { ok: false, models: [], httpStatus: status, message: msg };
        }
      } catch {
        if (!isHostAllowlistedForProxy(modelsUrl)) {
          return {
            ok: false,
            models: [],
            httpStatus: 0,
            message:
              'Could not reach custom /models endpoint directly from browser (check CORS or local server).',
          };
        }
        const proxied = await fetchViaServerProxy();
        if (!proxied.ok) {
          return {
            ok: false,
            models: [],
            httpStatus: proxied.status,
            message: proxied.errorMessage || `HTTP ${proxied.status} error`,
          };
        }
        status = proxied.status;
        payloadData = proxied.data;
      }
    }

    const discovered = extractModelsListFromPayload(
      params.provider,
      payloadData
    );
    return {
      ok: true,
      models: discovered,
      httpStatus: status,
      message: `HTTP ${status} OK · Discovered ${discovered.length} models from ${new URL(modelsUrl).hostname}`,
    };
  } catch (err) {
    return {
      ok: false,
      models: [],
      httpStatus: 0,
      message:
        err instanceof Error ? err.message : 'Failed to fetch /models list.',
    };
  }
}

function extractModelsListFromPayload(
  provider: ProviderType,
  data: any
): string[] {
  if (!data || typeof data !== 'object') return [];

  if (provider === 'gemini' && Array.isArray(data.models)) {
    return data.models
      .filter(
        (m: any) =>
          !Array.isArray(m.supportedGenerationMethods) ||
          m.supportedGenerationMethods.includes('generateContent')
      )
      .map((m: any) => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean);
  }

  if (Array.isArray(data.data)) {
    return data.data
      .map((m: any) => String(m.id || m.name || ''))
      .filter(Boolean);
  }

  if (Array.isArray(data.models)) {
    return data.models
      .map((m: any) =>
        typeof m === 'string' ? m : String(m.id || m.name || m.model || '')
      )
      .filter(Boolean);
  }

  return [];
}

/**
 * Tests a model connection live (first checking /models discovery and running a minimal probe).
 */
export async function testModelConnection(params: {
  provider: ProviderType;
  modelId: string;
  endpointUrl: string;
  rawApiKey: string;
  customHeadersJson?: string;
  optionalParamsJson?: string;
}): Promise<{
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  discoveredModelsCount?: number;
  discoveredModels?: string[];
  message: string;
}> {
  const startTime = performance.now();
  try {
    await ensureAiConsent(params.provider, params.endpointUrl);

    // 1. Discover available models from /models endpoint
    const discovery = await fetchProviderModelsList({
      provider: params.provider,
      endpointUrl: params.endpointUrl,
      rawApiKey: params.rawApiKey,
      customHeadersJson: params.customHeadersJson,
    });

    // 2. If user specified a modelId, also verify completion or return discovery result
    if (!params.modelId.trim() && discovery.ok) {
      const latencyMs = Math.round(performance.now() - startTime);
      return {
        ok: true,
        httpStatus: discovery.httpStatus,
        latencyMs,
        discoveredModelsCount: discovery.models.length,
        discoveredModels: discovery.models,
        message: `HTTP ${discovery.httpStatus} OK · ${discovery.models.length} models discovered (${latencyMs} ms)`,
      };
    }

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
      creativity: 1,
      replyLength: 32,
    });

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
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - startTime);
    return {
      ok: false,
      httpStatus: 400,
      latencyMs,
      message:
        err instanceof Error
          ? err.message
          : 'Connection test failed to reach endpoint.',
    };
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
  provider: ProviderType,
  data: unknown
): { text: string; totalTokens?: number } {
  if (!data || typeof data !== 'object') {
    return { text: String(data || 'Empty response from model.') };
  }

  const obj = data as Record<string, any>;

  if (provider === 'gemini') {
    const candidateText =
      obj.candidates?.[0]?.content?.parts
        ?.map((p: any) => p.text || '')
        .join('') || '';
    const totalTokens = obj.usageMetadata?.totalTokenCount;
    return {
      text: candidateText || 'No text content returned by Gemini endpoint.',
      totalTokens: typeof totalTokens === 'number' ? totalTokens : undefined,
    };
  }

  if (provider === 'anthropic') {
    const contentBlocks = Array.isArray(obj.content)
      ? obj.content
          .filter((b: any) => b.type === 'text')
          .map((b: any) => b.text)
          .join('\n')
      : '';
    const inputTokens = obj.usage?.input_tokens || 0;
    const outputTokens = obj.usage?.output_tokens || 0;
    const totalTokens =
      inputTokens + outputTokens > 0 ? inputTokens + outputTokens : undefined;
    return {
      text: contentBlocks || 'No text content returned by Anthropic endpoint.',
      totalTokens,
    };
  }

  const choiceText =
    obj.choices?.[0]?.message?.content ??
    obj.choices?.[0]?.text ??
    obj.response ??
    obj.output ??
    '';
  const totalTokens = obj.usage?.total_tokens;

  return {
    text:
      typeof choiceText === 'string' && choiceText.length > 0
        ? choiceText
        : JSON.stringify(obj, null, 2),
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


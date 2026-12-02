import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectApiFormat,
  detectApiFormatWithMeta,
  classifyEndpointTransport,
  getProviderCapabilities,
  inferProviderType,
  isLocalhostEndpointUrl,
  normalizeChatEndpointUrl,
  normalizeModelsEndpointUrl,
  extractEndpointHostname,
  UNIVERSAL_PROVIDER_CATALOG,
} from './universal-provider';

describe('universal-provider URL detection, transport classification, and normalization', () => {
  it('follows strict priority order for protocol detection without false-positive /messages matching', () => {
    // 1. Manual override always wins over URL host or path
    assert.equal(
      detectApiFormat('https://api.openai.com/v1', 'anthropic'),
      'anthropic'
    );
    assert.equal(
      detectApiFormat('https://my-gateway.example.com/v1', 'gemini'),
      'gemini'
    );
    const manualMeta = detectApiFormatWithMeta(
      'https://api.openai.com/v1',
      'anthropic'
    );
    assert.equal(manualMeta.format, 'anthropic');
    assert.equal(manualMeta.source, 'manual');

    // 2. Official provider hosts
    assert.equal(detectApiFormat('https://api.openai.com/v1'), 'openai');
    assert.equal(detectApiFormat('https://api.deepseek.com/v1'), 'openai');
    assert.equal(detectApiFormat('https://api.groq.com/openai/v1'), 'openai');
    assert.equal(detectApiFormat('https://openrouter.ai/api/v1'), 'openai');
    assert.equal(detectApiFormat('https://api.mistral.ai/v1'), 'openai');
    assert.equal(detectApiFormat('https://api.x.ai/v1'), 'openai');
    assert.equal(detectApiFormat('https://api.perplexity.ai'), 'openai');
    assert.equal(
      detectApiFormat('https://generativelanguage.googleapis.com/v1beta/openai'),
      'openai'
    );
    assert.equal(
      detectApiFormat('https://generativelanguage.googleapis.com/v1beta/models'),
      'gemini'
    );
    assert.equal(detectApiFormat('https://api.anthropic.com/v1'), 'anthropic');

    // 3. Arbitrary unknown host with /messages must NOT falsely force Anthropic
    const unknownMessagesMeta = detectApiFormatWithMeta(
      'https://my-proxy.example.com/v1/messages'
    );
    assert.equal(unknownMessagesMeta.format, 'openai');
    assert.equal(unknownMessagesMeta.source, 'fallback');

    // But explicit Anthropic/Claude proxy path or provider hint DOES resolve to Anthropic
    assert.equal(
      detectApiFormat('https://claude-proxy.example.com/v1/messages'),
      'anthropic'
    );
    assert.equal(
      detectApiFormat('https://my-proxy.example.com/v1/messages', 'auto', 'anthropic'),
      'anthropic'
    );

    // 4. Gemini-specific action paths on custom proxies
    assert.equal(
      detectApiFormat(
        'https://my-proxy.example.com/v1beta/models/gemini-2.5-flash:generateContent'
      ),
      'gemini'
    );
  });

  it('classifies remote HTTPS, localhost loopback, LAN addresses, and invalid URLs (Regression Cases 1–7)', () => {
    assert.equal(isLocalhostEndpointUrl('http://localhost:11434/v1'), true);
    assert.equal(isLocalhostEndpointUrl('http://127.0.0.1:1234/v1'), true);
    assert.equal(isLocalhostEndpointUrl('http://[::1]:8000/v1'), true);
    assert.equal(isLocalhostEndpointUrl('https://api.deepseek.com/v1'), false);
    assert.equal(isLocalhostEndpointUrl('not-a-url'), false);

    // 1. https://generativelanguage.googleapis.com/... selects remote relay
    const geminiTransport = classifyEndpointTransport(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse'
    );
    assert.equal(geminiTransport.kind, 'remote_https');
    assert.equal(geminiTransport.usesBrowserDirect, false);

    // Also bare hostname without https:// prefix resolves to remote_https (never local_loopback/local_lan)
    const bareGeminiTransport = classifyEndpointTransport(
      'generativelanguage.googleapis.com/v1beta/models'
    );
    assert.equal(bareGeminiTransport.kind, 'remote_https');
    assert.equal(bareGeminiTransport.usesBrowserDirect, false);

    // 2. https://api.openai.com/... selects remote relay
    const openaiTransport = classifyEndpointTransport(
      'https://api.openai.com/v1/chat/completions'
    );
    assert.equal(openaiTransport.kind, 'remote_https');
    assert.equal(openaiTransport.usesBrowserDirect, false);

    // 3. https://api.anthropic.com/... selects remote relay
    const anthropicTransport = classifyEndpointTransport(
      'https://api.anthropic.com/v1/messages'
    );
    assert.equal(anthropicTransport.kind, 'remote_https');
    assert.equal(anthropicTransport.usesBrowserDirect, false);

    // 4. https://openrouter.ai/... selects remote relay
    const openrouterTransport = classifyEndpointTransport(
      'https://openrouter.ai/api/v1/chat/completions'
    );
    assert.equal(openrouterTransport.kind, 'remote_https');
    assert.equal(openrouterTransport.usesBrowserDirect, false);

    // 5. http://localhost:11434/... selects browser-direct loopback
    const localhostTransport = classifyEndpointTransport('http://localhost:11434/v1');
    assert.equal(localhostTransport.kind, 'local_loopback');
    assert.equal(localhostTransport.usesBrowserDirect, true);

    // 6. http://127.0.0.1:1234/... selects browser-direct loopback
    const loopbackIpTransport = classifyEndpointTransport('http://127.0.0.1:1234/v1');
    assert.equal(loopbackIpTransport.kind, 'local_loopback');
    assert.equal(loopbackIpTransport.usesBrowserDirect, true);

    // 7. Private LAN endpoints select local_lan transport (not remote_https relay)
    const lanIpTransport = classifyEndpointTransport('http://192.168.1.42:11434/v1');
    assert.equal(lanIpTransport.kind, 'local_lan');
    assert.equal(lanIpTransport.usesBrowserDirect, true);

    const lanMdnsTransport = classifyEndpointTransport('http://macstudio.local:1234/v1');
    assert.equal(lanMdnsTransport.kind, 'local_lan');
    assert.equal(lanMdnsTransport.usesBrowserDirect, true);

    // Non-HTTPS remote public URL is rejected
    assert.equal(
      classifyEndpointTransport('http://api.openai.com/v1').kind,
      'invalid'
    );
    assert.equal(classifyEndpointTransport('ftp://example.com').kind, 'invalid');
    assert.equal(classifyEndpointTransport('not-a-url').kind, 'invalid');
  });

  it('normalizes OpenAI-compatible base URLs, full URLs, query params, and Perplexity cleanly', () => {
    assert.equal(
      normalizeChatEndpointUrl({
        endpointUrl: 'https://api.deepseek.com/v1',
        format: 'openai',
        modelId: 'deepseek-chat',
      }),
      'https://api.deepseek.com/v1/chat/completions'
    );
    assert.equal(
      normalizeChatEndpointUrl({
        endpointUrl: 'https://api.deepseek.com',
        format: 'openai',
        modelId: 'deepseek-chat',
      }),
      'https://api.deepseek.com/v1/chat/completions'
    );
    assert.equal(
      normalizeChatEndpointUrl({
        endpointUrl: 'https://api.perplexity.ai',
        format: 'openai',
        modelId: 'sonar',
      }),
      'https://api.perplexity.ai/chat/completions'
    );
    assert.equal(
      normalizeChatEndpointUrl({
        endpointUrl: 'https://api.groq.com/openai/v1/',
        format: 'openai',
        modelId: 'llama-3.3-70b-versatile',
      }),
      'https://api.groq.com/openai/v1/chat/completions'
    );
    assert.equal(
      normalizeChatEndpointUrl({
        endpointUrl: 'https://api.openai.com/v1/chat/completions',
        format: 'openai',
        modelId: 'gpt-4o',
      }),
      'https://api.openai.com/v1/chat/completions'
    );
    // Preserves non-credential query params while stripping credential query params
    assert.equal(
      normalizeChatEndpointUrl({
        endpointUrl:
          'https://my-resource.openai.azure.com/openai/deployments/gpt4/chat/completions?api-version=2024-02-01&api_key=SECRET',
        format: 'openai',
        modelId: 'gpt-4o',
      }),
      'https://my-resource.openai.azure.com/openai/deployments/gpt4/chat/completions?api-version=2024-02-01'
    );
    assert.equal(
      normalizeModelsEndpointUrl('https://api.deepseek.com/v1/chat/completions', 'openai'),
      'https://api.deepseek.com/v1/models'
    );
    assert.equal(
      normalizeModelsEndpointUrl('https://api.groq.com/openai/v1', 'openai'),
      'https://api.groq.com/openai/v1/models'
    );
    assert.equal(
      normalizeModelsEndpointUrl(
        'https://custom.example.com/v1',
        'openai',
        'https://custom.example.com/catalog/models'
      ),
      'https://custom.example.com/catalog/models'
    );
  });

  it('normalizes Gemini Native and Anthropic Native URLs for chat and /models without segment duplication', () => {
    assert.equal(
      normalizeChatEndpointUrl({
        endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
        format: 'gemini',
        modelId: 'models/gemini-2.5-flash',
        stream: true,
      }),
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse'
    );
    assert.equal(
      normalizeChatEndpointUrl({
        endpointUrl: 'https://generativelanguage.googleapis.com/v1beta',
        format: 'gemini',
        modelId: 'gemini-2.5-pro',
        stream: false,
      }),
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent'
    );
    assert.equal(
      normalizeChatEndpointUrl({
        endpointUrl:
          'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent',
        format: 'gemini',
        modelId: 'gemini-2.5-flash',
        stream: true,
      }),
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:streamGenerateContent?alt=sse'
    );
    assert.equal(
      normalizeModelsEndpointUrl(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
        'gemini'
      ),
      'https://generativelanguage.googleapis.com/v1beta/models'
    );
    assert.equal(
      normalizeChatEndpointUrl({
        endpointUrl: 'https://api.anthropic.com/v1',
        format: 'anthropic',
        modelId: 'claude-3-7-sonnet-20250219',
      }),
      'https://api.anthropic.com/v1/messages'
    );
    assert.equal(
      normalizeModelsEndpointUrl('https://api.anthropic.com/v1/messages', 'anthropic'),
      'https://api.anthropic.com/v1/models'
    );
  });

  it('infers internal provider types, capabilities, and catalog coverage cleanly', () => {
    assert.ok(UNIVERSAL_PROVIDER_CATALOG.length >= 15);
    assert.equal(inferProviderType('https://generativelanguage.googleapis.com/v1beta/models'), 'gemini');
    assert.equal(inferProviderType('https://api.anthropic.com/v1'), 'anthropic');
    assert.equal(inferProviderType('https://api.openai.com/v1'), 'openai');
    assert.equal(inferProviderType('https://openrouter.ai/api/v1'), 'openrouter');
    assert.equal(inferProviderType('https://api.deepseek.com/v1'), 'custom');
    assert.equal(extractEndpointHostname('http://localhost:11434/v1'), 'localhost:11434');
    assert.equal(extractEndpointHostname('https://api.deepseek.com/v1'), 'api.deepseek.com');

    const openAiCaps = getProviderCapabilities('https://api.openai.com/v1', 'openai', 'o3-mini');
    assert.equal(openAiCaps.usesMaxCompletionTokensForReasoning, true);
    assert.equal(openAiCaps.supportsTemperatureOnReasoning, false);
    assert.equal(openAiCaps.supportsStreamUsageOption, true);

    const customCaps = getProviderCapabilities('https://my-gateway.example.com/v1', 'openai', 'custom-7b');
    assert.equal(customCaps.supportsStreamUsageOption, false);
    assert.equal(customCaps.usesMaxCompletionTokensForReasoning, false);
  });
});

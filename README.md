# Pebble — Universal BYOK AI Studio

Pebble is a Bring-Your-Own-Key (BYOK) multi-workspace AI studio. You connect your own API keys, base URLs, custom headers, and model IDs directly inside the app — no provider-specific server environment keys are required.

## Universal Provider Support

Pebble uses a single protocol-based API pipeline rather than hardcoded vendor-only integrations:

- **OpenAI-Compatible**: OpenAI, OpenRouter, DeepSeek, Groq, Mistral, xAI, Together AI, Fireworks AI, Cerebras, Cohere, Perplexity, LiteLLM, reverse proxies, and custom HTTPS gateways.
- **Google Gemini Native**: `generativelanguage.googleapis.com` and compatible Gemini Native endpoints (Gemini is optional, not mandatory).
- **Anthropic Native**: `api.anthropic.com` and compatible Anthropic `/v1/messages` endpoints.
- **Local Inference**: Ollama, LM Studio, vLLM, and other local OpenAI-compatible servers (`http://localhost:...`, `http://127.0.0.1:...`, `http://[::1]:...`).

Keys are stored locally on your device (with optional AES-256-GCM Vault Passphrase encryption or session-only RAM mode).

## Architecture

- **Express Backend (`server.ts`)**: Authoritative server in both development and production. Serves the frontend (via Vite middleware in dev and `dist/` in production) and exposes all `/api/*` endpoints, including the universal public-HTTPS relay (`POST /api/ai-relay`) with DNS-level private-network protection.
- **Same-Device Local Models**: Localhost / loopback / LAN endpoints bypass the cloud server relay and connect directly from your browser. Your local inference server must allow browser CORS origins (for example, `OLLAMA_ORIGINS=*` for Ollama, or enabling CORS in LM Studio / vLLM).

## Running Locally

### Development

```bash
npm install
npm run dev
```

Starts Express + Vite middleware together on `http://localhost:3000`.

### Production Build & Preview

```bash
npm run build
npm run preview
```

Or:

```bash
npm run build
npm start
```

Both `npm run preview` and `npm start` serve the compiled `dist/` directory through Express (`NODE_ENV=production tsx server.ts`) so `/api/health`, `/api/ai-relay`, and all backend endpoints remain active. Do not serve `dist/` with a static-only file server or standalone `vite preview` if you need remote HTTPS API relay support.

## Verifying the Backend & Test Suite

```bash
# TypeScript type-check
npm run lint

# Full unit & backend integration test suite
npm test

# Live backend health check (while server is running on port 3000)
curl http://localhost:3000/api/health
```

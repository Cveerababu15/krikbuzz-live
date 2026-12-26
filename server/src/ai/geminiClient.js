// Calls the Gemini generateContent REST endpoint with Node's global fetch, so
// no SDK is needed. Every call asks for JSON that follows a schema, has its own
// timeout, and fails with an AiError whose kind says what went wrong:
//
//   timeout          no answer within timeoutMs
//   rateLimited      HTTP 429 (retryAfterMs is set when Gemini says how long)
//   unavailable      no API key, a network failure or any other HTTP error
//   blocked          Gemini refused the prompt or the answer (safety filters)
//   invalidResponse  the answer was not JSON
//
// Callers decide what each kind means for their feature (template line, 503,
// refusal). The client never retries on its own.

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

export class AiError extends Error {
  constructor(kind, message, { retryAfterMs = null } = {}) {
    super(message);
    this.name = 'AiError';
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

// "30s" or "1.5s" (google.rpc.RetryInfo) to milliseconds.
function parseRetryDelay(value) {
  const match = typeof value === 'string' ? value.match(/^(\d+(?:\.\d+)?)s$/) : null;
  return match ? Math.round(Number(match[1]) * 1000) : null;
}

function retryAfterFrom(response, body) {
  const header = Number(response.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) {
    return header * 1000;
  }
  const details = body?.error?.details ?? [];
  for (const detail of details) {
    const delay = parseRetryDelay(detail?.retryDelay);
    if (delay !== null) {
      return delay;
    }
  }
  return null;
}

// Gemini's own error status and message (never the request or the key),
// shortened, so logs show why a call was refused.
function describeApiError(body) {
  const error = body?.error;
  if (!error) return '';
  const message = typeof error.message === 'string' ? error.message.slice(0, 200) : '';
  return `: ${error.status ?? 'error'}${message ? ` (${message})` : ''}`;
}

// The request body for generateContent. Kept in one place because the
// structured-output field names are the part most likely to change between
// API revisions.
export function buildRequestBody({ system, parts, schema, temperature, maxOutputTokens, thinkingLevel }) {
  const generationConfig = {
    temperature,
    maxOutputTokens,
    responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } },
  };
  if (thinkingLevel) {
    generationConfig.thinkingConfig = { thinkingLevel };
  }
  return {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: parts.map((text) => ({ text })) }],
    generationConfig,
  };
}

// The JSON text of the first candidate; thought parts are skipped.
function readAnswerJson(body) {
  if (body?.promptFeedback?.blockReason) {
    throw new AiError('blocked', `prompt blocked: ${body.promptFeedback.blockReason}`);
  }
  const candidate = body?.candidates?.[0];
  if (!candidate) {
    throw new AiError('invalidResponse', 'response has no candidates');
  }
  if (candidate.finishReason === 'SAFETY' || candidate.finishReason === 'PROHIBITED_CONTENT') {
    throw new AiError('blocked', `answer blocked: ${candidate.finishReason}`);
  }
  const text = (candidate.content?.parts ?? [])
    .filter((part) => !part.thought && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
  try {
    return JSON.parse(text);
  } catch {
    throw new AiError('invalidResponse', 'answer is not valid JSON');
  }
}

export function createGeminiClient({
  apiKey,
  model,
  thinkingLevel = '',
  baseUrl = GEMINI_BASE_URL,
  fetchImpl = globalThis.fetch,
}) {
  const available = Boolean(apiKey && model);

  async function generateJson({ system, parts, schema, temperature = 0, maxOutputTokens = 1024, timeoutMs }) {
    if (!available) {
      throw new AiError('unavailable', 'Gemini is not configured (GEMINI_API_KEY is not set)');
    }
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(buildRequestBody({ system, parts, schema, temperature, maxOutputTokens, thinkingLevel })),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error.name === 'TimeoutError' || error.name === 'AbortError') {
        throw new AiError('timeout', `Gemini did not answer within ${timeoutMs} ms`);
      }
      throw new AiError('unavailable', `Gemini request failed: ${error.message}`);
    }

    let body = null;
    try {
      body = await response.json();
    } catch (error) {
      if (error.name === 'TimeoutError' || error.name === 'AbortError') {
        throw new AiError('timeout', `Gemini did not answer within ${timeoutMs} ms`);
      }
      body = null;
    }

    if (response.status === 429) {
      throw new AiError('rateLimited', `Gemini rate limit reached${describeApiError(body)}`, { retryAfterMs: retryAfterFrom(response, body) });
    }
    if (!response.ok) {
      throw new AiError('unavailable', `Gemini returned HTTP ${response.status}${describeApiError(body)}`);
    }
    return readAnswerJson(body);
  }

  return { available, model, generateJson };
}

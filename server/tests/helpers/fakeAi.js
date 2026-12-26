// A stand-in for the Gemini client: tests decide every answer, so the suite
// never calls a real AI provider. handler(request, callNumber) returns the
// parsed JSON answer, or throws (for example an AiError).
export function createFakeAi(handler = () => ({})) {
  const calls = [];
  let currentHandler = handler;
  return {
    available: true,
    model: 'fake-model',
    calls,
    setHandler(nextHandler) {
      currentHandler = nextHandler;
    },
    async generateJson(request) {
      calls.push(request);
      return currentHandler(request, calls.length);
    },
  };
}

export const silentLogger = { info() {}, warn() {}, error() {} };

export function createRecordingLogger() {
  const lines = [];
  const record = (...parts) => lines.push(parts.join(' '));
  return { lines, info: record, warn: record, error: record };
}

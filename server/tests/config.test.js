// The AI settings in src/config/env.js: defaults, and that the environment
// overrides them. Each case loads the config in a fresh process, because the
// config is read once at import time. No real key is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const envModule = fileURLToPath(new URL('../src/config/env.js', import.meta.url));

function loadConfig(overrides) {
  const env = { ...process.env };
  for (const name of ['GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_THINKING_LEVEL', 'COMMENTARY_AI_ENABLED']) delete env[name];
  Object.assign(env, overrides);
  const script = `const { config } = await import(${JSON.stringify(`file://${envModule.replace(/\\/g, '/')}`)});
    console.log(JSON.stringify({ model: config.geminiModel, thinking: config.geminiThinkingLevel, commentaryAi: config.commentaryAiEnabled, keySet: config.geminiApiKey.length > 0 }));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env }).toString());
}

test('the default Gemini model is gemini-3.5-flash-lite', () => {
  assert.deepEqual(loadConfig({}), { model: 'gemini-3.5-flash-lite', thinking: '', commentaryAi: true, keySet: false });
  assert.equal(loadConfig({ GEMINI_MODEL: '' }).model, 'gemini-3.5-flash-lite');
});

test('GEMINI_MODEL, GEMINI_THINKING_LEVEL and COMMENTARY_AI_ENABLED come from the environment', () => {
  const config = loadConfig({ GEMINI_MODEL: 'gemini-3.1-flash-lite', GEMINI_THINKING_LEVEL: 'minimal', COMMENTARY_AI_ENABLED: 'false', GEMINI_API_KEY: 'placeholder-not-a-key' });
  assert.deepEqual(config, { model: 'gemini-3.1-flash-lite', thinking: 'minimal', commentaryAi: false, keySet: true });
  assert.equal(loadConfig({ COMMENTARY_AI_ENABLED: 'no' }).commentaryAi, true, 'only the exact value "false" turns it off');
});

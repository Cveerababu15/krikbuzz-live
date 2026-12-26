// The only file that reads process.env; everything else imports `config`.

function parseOriginList(rawValue) {
  return rawValue
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export const config = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongodbUri: process.env.MONGODB_URI || '',
  jwtSecret: process.env.JWT_SECRET || '',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  clientOrigins: parseOriginList(process.env.CLIENT_ORIGIN || 'http://localhost:5173'),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  // Any generateContent model with structured output; see docs/AI_INTEGRATION.md.
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  // Optional, for example "minimal". Left unset, the model's default is used.
  geminiThinkingLevel: process.env.GEMINI_THINKING_LEVEL || '',
  // Only the exact value "false" turns AI commentary off (every line is then a template).
  commentaryAiEnabled: process.env.COMMENTARY_AI_ENABLED !== 'false',
  // Only the exact value "true" starts simulations automatically at startup.
  simulatorEnabled: process.env.SIMULATOR_ENABLED === 'true',
};

const REQUIRED_SETTINGS = {
  MONGODB_URI: config.mongodbUri,
  JWT_SECRET: config.jwtSecret,
};

export function assertRequiredConfig() {
  const missingNames = Object.entries(REQUIRED_SETTINGS)
    .filter(([, value]) => !value)
    .map(([name]) => name);

  if (missingNames.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missingNames.join(', ')}. ` +
        'Copy server/.env.example to server/.env and fill them in.'
    );
  }
}

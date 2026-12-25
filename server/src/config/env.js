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

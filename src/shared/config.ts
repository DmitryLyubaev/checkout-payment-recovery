export type AppConfig = {
  databaseUrl: string;
  apiPort: number;
  providerPort: number;
  providerUrl: string;
  providerClientTimeoutMs: number;
  providerTimeoutDelayMs: number;
  demoRoutes: boolean;
};

let envLoaded = false;
function loadDotEnv(): void {
  if (envLoaded) return;
  envLoaded = true;
  try {
    process.loadEnvFile();
  } catch {
    // no .env file: defaults apply
  }
}

function int(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) ? n : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (env === process.env) loadDotEnv();
  const config: AppConfig = {
    databaseUrl:
      env.DATABASE_URL ?? 'postgres://checkout:checkout@localhost:55433/checkout_recovery',
    apiPort: int(env.API_PORT, 3310),
    providerPort: int(env.PROVIDER_PORT, 3320),
    providerUrl: env.PROVIDER_URL ?? 'http://localhost:3320',
    providerClientTimeoutMs: int(env.PROVIDER_CLIENT_TIMEOUT_MS, 2000),
    providerTimeoutDelayMs: int(env.PROVIDER_TIMEOUT_DELAY_MS, 8000),
    demoRoutes: env.DEMO_ROUTES !== 'off',
  };
  if (config.providerTimeoutDelayMs <= config.providerClientTimeoutMs) {
    console.warn(
      `config: PROVIDER_TIMEOUT_DELAY_MS (${config.providerTimeoutDelayMs}) should be longer than ` +
        `PROVIDER_CLIENT_TIMEOUT_MS (${config.providerClientTimeoutMs}); the demo would never show a timeout.`,
    );
  }
  return config;
}

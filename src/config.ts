export interface Config {
  port: number;
  databasePath: string;
  /** `Secure` attribute of the session cookie. */
  cookieSecure: boolean;
  /** Trust `X-Forwarded-For` for the client IP (Express `trust proxy`). */
  trustProxy: boolean;
}

const DEFAULT_PORT = 3000;
const DEFAULT_DATABASE_PATH = "./data/inventory.db";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: parsePort(env.PORT),
    databasePath: env.DATABASE_PATH || DEFAULT_DATABASE_PATH,
    cookieSecure: parseBoolean("COOKIE_SECURE", env.COOKIE_SECURE, true),
    trustProxy: parseBoolean("TRUST_PROXY", env.TRUST_PROXY, false),
  };
}

function parsePort(value: string | undefined): number {
  if (value === undefined || value === "") {
    return DEFAULT_PORT;
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `Invalid PORT: "${value}". Expected an integer from 1 to 65535.`,
    );
  }
  return port;
}

function parseBoolean(
  name: string,
  value: string | undefined,
  defaultValue: boolean,
): boolean {
  if (value === undefined || value === "") return defaultValue;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`Invalid ${name}: "${value}". Expected "true" or "false".`);
}

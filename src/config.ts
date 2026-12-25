export interface Config {
  port: number;
  databasePath: string;
}

const DEFAULT_PORT = 3000;
const DEFAULT_DATABASE_PATH = "./data/inventory.db";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: parsePort(env.PORT),
    databasePath: env.DATABASE_PATH || DEFAULT_DATABASE_PATH,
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

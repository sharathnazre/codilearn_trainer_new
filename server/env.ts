import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

export type EnvVarPresence = 'configured' | 'missing';

export interface MysqlEnvStatus {
  MYSQL_HOST: EnvVarPresence;
  MYSQL_PORT: EnvVarPresence;
  MYSQL_DATABASE: EnvVarPresence;
  MYSQL_USER: EnvVarPresence;
  MYSQL_PASSWORD: EnvVarPresence;
}

export interface MysqlEnvValidation {
  isProduction: boolean;
  valid: boolean;
  envStatus: MysqlEnvStatus;
  missingRequired: string[];
  allMissing: string[];
  invalidFields: string[];
  legacyDbVarsDetected: string[];
}

export const isProductionRuntime = process.env.NODE_ENV === 'production';

// Support local .env files for local development only.
// In production, read environment variables directly from the Hostinger Node.js runtime.
if (!isProductionRuntime) {
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }
}

const MYSQL_VAR_KEYS = [
  'MYSQL_HOST',
  'MYSQL_PORT',
  'MYSQL_DATABASE',
  'MYSQL_USER',
  'MYSQL_PASSWORD',
] as const;

const LEGACY_DB_VAR_KEYS = ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'] as const;

export function getMysqlEnvStatus(): MysqlEnvStatus {
  return {
    MYSQL_HOST: process.env.MYSQL_HOST?.trim() ? 'configured' : 'missing',
    MYSQL_PORT: process.env.MYSQL_PORT?.trim() ? 'configured' : 'missing',
    MYSQL_DATABASE: process.env.MYSQL_DATABASE?.trim() ? 'configured' : 'missing',
    MYSQL_USER: process.env.MYSQL_USER?.trim() ? 'configured' : 'missing',
    MYSQL_PASSWORD:
      process.env.MYSQL_PASSWORD !== undefined && process.env.MYSQL_PASSWORD.length > 0
        ? 'configured'
        : 'missing',
  };
}

export function validateMysqlEnv(): MysqlEnvValidation {
  const isProd = process.env.NODE_ENV === 'production';
  const envStatus = getMysqlEnvStatus();

  const requiredKeys: Array<keyof MysqlEnvStatus> = isProd
    ? ['MYSQL_HOST', 'MYSQL_PORT', 'MYSQL_DATABASE', 'MYSQL_USER', 'MYSQL_PASSWORD']
    : ['MYSQL_DATABASE', 'MYSQL_USER'];

  const missingRequired = requiredKeys.filter((key) => envStatus[key] === 'missing');
  const allMissing = MYSQL_VAR_KEYS.filter((key) => envStatus[key] === 'missing');

  const invalidFields: string[] = [];
  if (envStatus.MYSQL_PORT === 'configured') {
    const parsedPort = Number(process.env.MYSQL_PORT);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      invalidFields.push('MYSQL_PORT');
    }
  }

  const legacyDbVarsDetected = LEGACY_DB_VAR_KEYS.filter((key) => Boolean(process.env[key]?.trim()));

  return {
    isProduction: isProd,
    valid: missingRequired.length === 0 && invalidFields.length === 0,
    envStatus,
    missingRequired,
    allMissing: [...allMissing],
    invalidFields,
    legacyDbVarsDetected: [...legacyDbVarsDetected],
  };
}

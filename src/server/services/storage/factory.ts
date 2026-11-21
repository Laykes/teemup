import fs from 'node:fs';
import path from 'node:path';
import { InMemoryStorageRepository } from './inMemoryRepository.js';
import {
  PostgresStorageRepository,
  resolvePostgresConnectionConfig,
} from './postgresRepository.js';
import { SqliteStorageRepository } from './sqliteRepository.js';
import type {
  IStorageRepository,
  ResolvedPostgresUrlConfig,
} from './types.js';

let dotenvLoaded = false;
export function ensureEnvLoaded(): void {
  if (dotenvLoaded || process.env.VITEST) return;
  dotenvLoaded = true;
  if (
    typeof process.loadEnvFile === 'function' &&
    fs.existsSync(path.resolve(process.cwd(), '.env'))
  ) {
    try {
      process.loadEnvFile(path.resolve(process.cwd(), '.env'));
    } catch {
      // Ignore if .env cannot be parsed
    }
  }
}

export type ResolvedStorageConfig =
  | { driver: 'memory'; postgresConfig: ResolvedPostgresUrlConfig | null }
  | {
      driver: 'sqlite';
      sqlitePath: string;
      postgresConfig: ResolvedPostgresUrlConfig | null;
    }
  | { driver: 'postgres'; postgresConfig: ResolvedPostgresUrlConfig };

function tryResolvePostgresFromEnv(
  env: NodeJS.ProcessEnv
): ResolvedPostgresUrlConfig | null {
  const dbUrl = (env.DATABASE_URL ?? env.DIRECT_URL ?? '').trim();
  const password = (env.SUPABASE_PASSWORD ?? '').trim();
  const hasPassword =
    Boolean(password) ||
    (!dbUrl.includes('[YOUR-PASSWORD]') && !dbUrl.includes('[password]'));

  if (!dbUrl || !hasPassword) {
    return null;
  }

  return resolvePostgresConnectionConfig(dbUrl, password, env.DIRECT_URL, env);
}

export function resolveStorageConfig(
  env: NodeJS.ProcessEnv = process.env
): ResolvedStorageConfig {
  if (env.VITEST) {
    return { driver: 'memory', postgresConfig: null };
  }

  const isProd = env.NODE_ENV === 'production';
  const driver = (env.STORAGE_DRIVER ?? '').trim().toLowerCase();
  const postgresConfig = tryResolvePostgresFromEnv(env);
  const sqlitePath =
    (env.SQLITE_DB_PATH ?? 'data/game.db').trim() || 'data/game.db';

  if (driver === 'supabase') {
    throw new Error(
      'STORAGE_DRIVER=supabase has been removed. Use STORAGE_DRIVER=postgres with DATABASE_URL (and optionally DIRECT_URL).'
    );
  }

  if (driver === 'memory') {
    if (isProd) {
      throw new Error(
        'STORAGE_DRIVER=memory is not allowed in production. Configure STORAGE_DRIVER=postgres with DATABASE_URL.'
      );
    }
    return { driver: 'memory', postgresConfig };
  }

  if (driver === 'sqlite') {
    return { driver: 'sqlite', sqlitePath, postgresConfig };
  }

  if (driver === 'postgres') {
    return {
      driver: 'postgres',
      postgresConfig:
        postgresConfig ??
        resolvePostgresConnectionConfig(
          env.DATABASE_URL ?? env.DIRECT_URL ?? '',
          env.SUPABASE_PASSWORD ?? '',
          env.DIRECT_URL,
          env
        ),
    };
  }

  if (driver !== '') {
    throw new Error(
      `Unsupported STORAGE_DRIVER '${driver}'. Supported values: 'postgres', 'sqlite', 'memory'.`
    );
  }

  if (postgresConfig) {
    return { driver: 'postgres', postgresConfig };
  }

  if (isProd) {
    throw new Error(
      'Database configuration missing in production. Set DATABASE_URL (and optionally DIRECT_URL) for Postgres, or explicitly set STORAGE_DRIVER=sqlite.'
    );
  }

  return { driver: 'sqlite', sqlitePath, postgresConfig: null };
}

export function createStorageRepositoryFromEnv(
  env: NodeJS.ProcessEnv = process.env
): IStorageRepository {
  if (!env.VITEST) {
    ensureEnvLoaded();
  }

  const config = resolveStorageConfig(env);
  switch (config.driver) {
    case 'memory':
      return new InMemoryStorageRepository();
    case 'sqlite':
      return new SqliteStorageRepository(config.sqlitePath);
    case 'postgres':
      return new PostgresStorageRepository({
        postgresConfig: config.postgresConfig,
        env,
      });
  }
}

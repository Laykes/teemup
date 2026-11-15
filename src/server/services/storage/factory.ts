import fs from 'node:fs';
import path from 'node:path';
import { CachedWriteBehindRepository } from './cachedRepository.js';
import { InMemoryStorageRepository } from './inMemoryRepository.js';
import {
  PostgresPort,
  resolvePostgresConnectionConfig,
} from './postgresPort.js';
import { SqlitePort } from './sqlitePort.js';
import { SupabasePort } from './supabasePort.js';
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
  | { driver: 'postgres'; postgresConfig: ResolvedPostgresUrlConfig }
  | {
      driver: 'supabase';
      supabaseUrl: string;
      supabaseKey: string;
      postgresConfig: ResolvedPostgresUrlConfig | null;
    };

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

  return resolvePostgresConnectionConfig(dbUrl, password);
}

export function resolveStorageConfig(
  env: NodeJS.ProcessEnv = process.env
): ResolvedStorageConfig {
  if (env.VITEST) {
    return { driver: 'memory', postgresConfig: null };
  }

  const driver = (env.STORAGE_DRIVER ?? '').trim().toLowerCase();
  const postgresConfig = tryResolvePostgresFromEnv(env);
  const sqlitePath =
    (env.SQLITE_DB_PATH ?? 'data/game.db').trim() || 'data/game.db';
  const supabaseUrl = (env.SUPABASE_URL ?? '').trim();
  const supabaseKey = (
    env.SUPABASE_SECRET_KEY ??
    env.SUPABASE_SERVICE_ROLE_KEY ??
    ''
  ).trim();

  if (driver === 'memory') {
    return { driver: 'memory', postgresConfig };
  }

  if (driver === 'sqlite') {
    return { driver: 'sqlite', sqlitePath, postgresConfig };
  }

  if (driver === 'supabase') {
    return { driver: 'supabase', supabaseUrl, supabaseKey, postgresConfig };
  }

  if (driver === 'postgres') {
    return {
      driver: 'postgres',
      postgresConfig:
        postgresConfig ??
        resolvePostgresConnectionConfig(
          env.DATABASE_URL ?? env.DIRECT_URL ?? '',
          env.SUPABASE_PASSWORD ?? ''
        ),
    };
  }

  if (postgresConfig) {
    return { driver: 'postgres', postgresConfig };
  }

  if (supabaseUrl && supabaseKey) {
    return { driver: 'supabase', supabaseUrl, supabaseKey, postgresConfig: null };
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
      return new CachedWriteBehindRepository(new SqlitePort(config.sqlitePath));
    case 'postgres':
      return new CachedWriteBehindRepository(
        new PostgresPort({
          connectionUrl: config.postgresConfig.connectionUrl,
        })
      );
    case 'supabase':
      return new CachedWriteBehindRepository(
        new SupabasePort({
          supabaseUrl: config.supabaseUrl || undefined,
          supabaseKey: config.supabaseKey || undefined,
        })
      );
  }
}

/**
 * Minimal zero-dependency read-only SQLite wrapper that works in both:
 * - Node.js (DSH host runtime, Node >= 22.5 via built-in `node:sqlite`)
 * - Bun (`bun test` via built-in `bun:sqlite`)
 *
 * The `bun:sqlite` specifier is built dynamically so `Bun.build({ target: 'node' })`
 * never attempts to resolve or bundle Bun-only intrinsics into `dist/index.js`.
 */

export interface ReadOnlySqliteDb {
  queryAll<T extends Record<string, unknown>>(sql: string, ...params: unknown[]): T[];
  close(): void;
}

interface SqliteStatementLike {
  all(...params: unknown[]): unknown[];
}

interface SqliteDatabaseLike {
  prepare(sql: string): SqliteStatementLike;
  close(): void;
}

const BUN_SQLITE_SPECIFIER = ['bun', 'sqlite'].join(':');

function isBunRuntime(): boolean {
  return typeof process !== 'undefined' && Boolean((process.versions as Record<string, string | undefined>)?.bun);
}

export async function openReadOnlySqlite(dbPath: string): Promise<ReadOnlySqliteDb> {
  let db: SqliteDatabaseLike;

  if (isBunRuntime()) {
    const mod = (await import(BUN_SQLITE_SPECIFIER)) as {
      Database: new (path: string, options?: { readonly?: boolean }) => SqliteDatabaseLike;
    };
    db = new mod.Database(dbPath, { readonly: true });
  } else {
    const mod = (await import('node:sqlite')) as {
      DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => SqliteDatabaseLike;
    };
    db = new mod.DatabaseSync(dbPath, { readOnly: true });
  }

  return {
    queryAll<T extends Record<string, unknown>>(sql: string, ...params: unknown[]): T[] {
      return db.prepare(sql).all(...params) as T[];
    },
    close(): void {
      db.close();
    },
  };
}

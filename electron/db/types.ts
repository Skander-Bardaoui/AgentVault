import type Database from 'better-sqlite3';

export type SqliteDatabase = Database.Database;
export type SqliteStatement<Bind extends unknown[], Result> = Database.Statement<Bind, Result>;

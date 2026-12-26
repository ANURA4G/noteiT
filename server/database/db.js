import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const serverDirectory = path.resolve(currentDirectory, '..');
const configuredPath = process.env.DATABASE_PATH || './database/notedones.db';
const databasePath = path.isAbsolute(configuredPath)
  ? configuredPath
  : path.resolve(serverDirectory, configuredPath);

fs.mkdirSync(path.dirname(databasePath), { recursive: true });

const db = new Database(databasePath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

const schema = fs.readFileSync(path.join(currentDirectory, 'schema.sql'), 'utf8');
db.exec(schema);

const migrationsDirectory = path.join(currentDirectory, 'migrations');
const migrations = fs.readdirSync(migrationsDirectory)
  .filter((fileName) => fileName.endsWith('.sql'))
  .sort();

for (const migration of migrations) {
  db.exec(fs.readFileSync(path.join(migrationsDirectory, migration), 'utf8'));
}

export default db;

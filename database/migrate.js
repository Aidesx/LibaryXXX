import { readdir, readFile } from 'node:fs/promises';
import { makePool } from '../server/db/index.js';

const pool = makePool();
await pool.query(`CREATE TABLE IF NOT EXISTS SchemaMigration (
  filename VARCHAR(255) PRIMARY KEY,
  appliedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB`);

const files = (await readdir(new URL('.', import.meta.url)))
  .filter(name => /^\d{2}_.*\.sql$/.test(name))
  .sort();

for (const file of files) {
  const [[existing]] = await pool.execute('SELECT filename FROM SchemaMigration WHERE filename=?', [file]);
  if (existing) {
    console.log('Skip (already applied):', file);
    continue;
  }
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const statements = source.replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
  for (const sql of statements) {
    try {
      await pool.query(sql.replace(/^CREATE TABLE (?!IF NOT EXISTS)/i, 'CREATE TABLE IF NOT EXISTS '));
    } catch (error) {
      if (!['ER_DUP_FIELDNAME', 'ER_DUP_KEYNAME', 'ER_CANT_CREATE_TABLE', 'ER_FK_DUP_NAME'].includes(error?.code)) throw error;
    }
  }
  await pool.execute('INSERT INTO SchemaMigration(filename) VALUES (?)', [file]);
  console.log('Applied:', file);
}
await pool.end();
console.log('Migration complete.');
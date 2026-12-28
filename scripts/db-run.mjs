// Runs a command against a throwaway-but-persistent Postgres cluster that ships
// with the project (embedded-postgres), then stops the cluster.
//   node scripts/db-run.mjs npx prisma migrate deploy
import EmbeddedPostgres from 'embedded-postgres';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const PORT = Number(process.env.PG_PORT ?? 55433);
const DIR = process.env.PG_DIR ?? '.pgdata';
const DATABASE = process.env.PG_DATABASE ?? 'teamdesk';
const url = `postgresql://postgres:postgres@localhost:${PORT}/${DATABASE}?schema=public`;

const pg = new EmbeddedPostgres({
  databaseDir: DIR,
  user: 'postgres',
  password: 'postgres',
  port: PORT,
  persistent: true,
  autoRehydrateSymlinks: true,
});

if (!existsSync(`${DIR}/PG_VERSION`)) await pg.initialise();
await pg.start();
try {
  await pg.createDatabase(DATABASE);
} catch {
  // already there
}

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.log(url);
  await pg.stop();
  process.exit(0);
}

const child = spawn(command, args, {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: url },
});
const code = await new Promise((resolve) => child.on('exit', (value) => resolve(value ?? 1)));
await pg.stop();
process.exit(code);

// Creates the integration database and its read-only account, then seeds it.
import mysql from 'mysql2/promise';
import { seed } from './fixtures';
import { DATABASE, DB_HOST, DB_PORT, READONLY_PASSWORD, READONLY_USER, ROOT_PASSWORD } from './env';

async function connectWithRetry(options: mysql.ConnectionOptions): Promise<mysql.Connection> {
  // A CI service container may still be initializing.
  for (let attempt = 1; ; attempt++) {
    try {
      return await mysql.createConnection(options);
    } catch (error) {
      if (attempt >= 60) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

export default async function setup(): Promise<void> {
  // Root logs in once with key retrieval: MySQL 8.4's default auth needs it without TLS.
  const root = await connectWithRetry({
    host: DB_HOST, port: DB_PORT, user: 'root', password: ROOT_PASSWORD, allowPublicKeyRetrieval: true,
  });
  await root.query(`DROP DATABASE IF EXISTS \`${DATABASE}\``);
  await root.query(`CREATE DATABASE \`${DATABASE}\` CHARACTER SET utf8mb4`);
  // SELECT only, like the production account the README documents.
  await root.query(`CREATE USER IF NOT EXISTS '${READONLY_USER}'@'%' IDENTIFIED BY '${READONLY_PASSWORD}'`);
  await root.query(`GRANT SELECT ON \`${DATABASE}\`.* TO '${READONLY_USER}'@'%'`);
  await root.changeUser({ database: DATABASE });
  await seed(root);
  await root.end();

  // MySQL caches a caching_sha2 login after one full authentication; this one does it, so the
  // app's pool (which has no key-retrieval option) can then log in without TLS.
  const primed = await mysql.createConnection({
    host: DB_HOST, port: DB_PORT, user: READONLY_USER, password: READONLY_PASSWORD, database: DATABASE,
    allowPublicKeyRetrieval: true,
  });
  await primed.end();
}

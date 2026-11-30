import pg from "pg";
import { Redis } from "ioredis";
export default async function () {
  const target = new URL(process.env.DATABASE_URL!);
  const name = target.pathname.slice(1);
  if (!/^[a-zA-Z0-9_]+_test$/.test(name))
    throw new Error("Unsafe test database name");
  target.pathname = "/postgres";
  const pool = new pg.Pool({ connectionString: target.toString() });
  try {
    const exists = await pool.query(
      "SELECT 1 FROM pg_database WHERE datname=$1",
      [name],
    );
    if (!exists.rowCount) await pool.query(`CREATE DATABASE "${name}"`);
  } finally {
    await pool.end();
  }
  const isolated = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const lock = await isolated.connect();
  await lock.query("SELECT pg_advisory_lock(72841999)");
  // This database is explicitly disposable and suffix-checked above. Start clean
  // after interrupted runs, including fixture provider configuration and circuits.
  await lock.query("DROP SCHEMA public CASCADE");
  await lock.query("CREATE SCHEMA public");
  const redis = new Redis(process.env.REDIS_URL!);
  let cursor = "0";
  do {
    const [next, keys] = await redis.scan(
      cursor,
      "MATCH",
      "tkt-test:*",
      "COUNT",
      500,
    );
    cursor = next;
    if (keys.length) await redis.del(...keys);
  } while (cursor !== "0");
  await redis.quit();
  return async () => {
    await lock.query("SELECT pg_advisory_unlock(72841999)");
    lock.release();
    await isolated.end();
  };
}

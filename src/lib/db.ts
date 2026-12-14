import { createPool, type Pool } from "mysql2/promise";

declare global {
  var __mbPool: Pool | undefined;
}

/**
 * One shared MySQL connection pool; reused across hot reloads in development.
 * DATABASE_URL format: mysql://USER:PASSWORD@HOST:3306/DATABASE
 */
export const pool: Pool =
  globalThis.__mbPool ??
  createPool({
    uri: process.env.DATABASE_URL,
    connectionLimit: Number(process.env.DATABASE_POOL_MAX ?? 10),
    // Store and read all dates as UTC, whatever the server's time zone is.
    timezone: "Z",
    charset: "utf8mb4",
  });

if (process.env.NODE_ENV !== "production") globalThis.__mbPool = pool;

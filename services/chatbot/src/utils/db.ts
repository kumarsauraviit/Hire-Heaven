import { Pool } from "pg";
import dotenv from "dotenv";

dotenv.config();

const connectionString = process.env.DB_URL as string;
const useSsl = connectionString?.includes("sslmode=require");

export const pool = new Pool({
  connectionString,
  max: 5,
  ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
});

type SqlTag = {
  (strings: TemplateStringsArray, ...values: unknown[]): Promise<any[]>;
  query: (text: string, params?: unknown[]) => Promise<any[]>;
};

const sql: SqlTag = async (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => {
  let text = strings[0] ?? "";
  for (let i = 0; i < values.length; i++) {
    text += `$${i + 1}${strings[i + 1] ?? ""}`;
  }
  const result = await pool.query(text, values);
  return result.rows;
};

sql.query = async (text: string, params: unknown[] = []) => {
  const result = await pool.query(text, params);
  return result.rows;
};

export { sql };

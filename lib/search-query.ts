import 'server-only';
import type { RowDataPacket } from 'mysql2';
import pool from '@/lib/db';
import { getErrorCode } from './errors';

/** Rows of a `LIKE` search. A term with letters the column's charset can't store (Cyrillic in a
 * latin1 `name`) makes the server refuse the comparison; nothing can match it, so that is no rows. */
export async function searchRows<T extends RowDataPacket>(sql: string, params: unknown[]): Promise<T[]> {
  try {
    const [rows] = await pool.query<T[]>(sql, params);
    return rows;
  } catch (error) {
    if (getErrorCode(error) === 'ER_CANT_AGGREGATE_2COLLATIONS') return [];
    throw error;
  }
}

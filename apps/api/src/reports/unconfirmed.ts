import { schema } from '@sesizo/db';
import { sql } from 'drizzle-orm';

const { reports } = schema;

/**
 * Sesizare în așteptarea confirmării emailului: trimisă fără cod, încă nevalidată de operator.
 * Nu e înregistrată, deci termenul nu curge (fără alerte, fără „depășit”). Se respinge automat
 * după 72 de ore dacă nimeni nu o confirmă.
 */
export const pendingConfirmation = sql`(${reports.emailConfirmedAt} IS NULL AND ${reports.status} = 'new')`;
export const notPendingConfirmation = sql`NOT ${pendingConfirmation}`;

export function isPendingConfirmation(status: string, emailConfirmedAt: Date | null): boolean {
  return status === 'new' && emailConfirmedAt === null;
}

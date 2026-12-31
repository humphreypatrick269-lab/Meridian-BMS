import crypto from 'node:crypto';
import type { SubscriptionAuditLog } from '../../src/lib/saas.ts';
import {
  defaultBillingRepo,
  type BackupRecordMeta,
  type OrgAiGovernanceConfig,
  type SaasDatabaseStateV2,
  type StorageBackendStatus,
  type SupportOrDataRequest,
} from './repository.ts';

export type SaasDatabaseState = SaasDatabaseStateV2;
export type {
  BackupRecordMeta,
  OrgAiGovernanceConfig,
  StorageBackendStatus,
  SupportOrDataRequest,
};

export { defaultBillingRepo };

export function loadSaasState(): SaasDatabaseState {
  return defaultBillingRepo.load();
}

export function saveSaasState(state: SaasDatabaseState): void {
  defaultBillingRepo.persist(state);
}

export function withBillingTransaction<T>(
  fn: (state: SaasDatabaseState) => T | Promise<T>,
  options?: { commit?: boolean },
): Promise<T> {
  return defaultBillingRepo.withTransaction(fn, options);
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function appendSubscriptionAudit(
  state: SaasDatabaseState,
  entry: Omit<SubscriptionAuditLog, 'id' | 'createdAt'>,
): void {
  state.auditLogs.unshift({
    id: newId('saud'),
    ...entry,
    createdAt: new Date().toISOString(),
  });
  if (state.auditLogs.length > 1000) {
    state.auditLogs = state.auditLogs.slice(0, 1000);
  }
}

export function nextInvoiceNumber(state: SaasDatabaseState): string {
  const year = new Date().getUTCFullYear();
  const seq = String(state.invoices.length + 1).padStart(5, '0');
  return `MBMS-${year}-${seq}`;
}

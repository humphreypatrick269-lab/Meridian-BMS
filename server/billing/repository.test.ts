import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CURRENT_SCHEMA_VERSION,
  migrateSaasState,
  TransactionalBillingRepository,
} from './repository.ts';

test('migrates v1 billing state to v2 preserving existing records and webhooks', () => {
  const legacyV1 = {
    version: 1,
    subscriptions: { org_1: { orgId: 'org_1', orgName: 'Acme', planId: 'trial', status: 'trialing' } },
    webhookEvents: [{ id: 'wh_1', txRef: 'TX-1', processedStatus: 'rejected' }],
    invoices: [{ id: 'inv_1', invoiceNumber: 'MBMS-2026-00001' }],
  };
  const { state, migrated, fromVersion } = migrateSaasState(legacyV1);
  assert.equal(migrated, true);
  assert.equal(fromVersion, 1);
  assert.equal(state.version, CURRENT_SCHEMA_VERSION);
  assert.ok(state.subscriptions.org_1);
  assert.equal(state.webhookEvents.length, 1);
  assert.equal(state.invoices.length, 1);
  assert.ok(Array.isArray(state.supportRequests));
  assert.ok(Array.isArray(state.backupsMeta));
  assert.deepEqual(state.orgAiConfigs, {});
});

test('rolls back in-memory state when a transaction throws', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-repo-'));
  try {
    const repo = new TransactionalBillingRepository(tmpDir);
    repo.load();
    await assert.rejects(
      () =>
        repo.withTransaction((state) => {
          state.supportRequests.push({
            id: 'req_fail',
            orgId: 'org_x',
            orgName: 'Fail Org',
            userEmail: 'a@b.com',
            userUid: 'u1',
            type: 'support',
            subject: 'Should rollback',
            details: 'Rollback verification',
            status: 'open',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          throw new Error('simulated failure');
        }),
      /simulated failure/,
    );
    assert.equal(repo.load().supportRequests.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('creates SHA-256 checksummed backup, detects tampering, and restores cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-bkp-'));
  try {
    const repo = new TransactionalBillingRepository(tmpDir);
    const s = repo.load();
    s.supportRequests.push({
      id: 'req_keep',
      orgId: 'org_1',
      orgName: 'Acme',
      userEmail: 'owner@acme.test',
      userUid: 'uid_1',
      type: 'data_export',
      subject: 'Export request',
      details: 'Please prepare export',
      status: 'open',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    repo.persist(s);

    const meta = repo.createBackup('admin@meridian.test');
    assert.equal(meta.sha256.length, 64);

    // Mutate live state then restore from clean backup
    s.supportRequests = [];
    repo.persist(s);
    assert.equal(repo.load().supportRequests.length, 0);

    const restored = repo.restoreBackup(meta.filename);
    assert.equal(restored.supportRequests.length, 1);
    assert.equal(restored.supportRequests[0].id, 'req_keep');

    // Tamper with backup file and verify integrity check blocks restore
    const backupFile = path.join(tmpDir, 'backups', meta.filename);
    fs.writeFileSync(backupFile, '{"version":2,"tampered":true}', 'utf-8');
    assert.throws(() => repo.restoreBackup(meta.filename), /SHA-256 mismatch/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('serializes concurrent transactions safely without losing updates', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-mtx-'));
  try {
    const repo = new TransactionalBillingRepository(tmpDir);
    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        repo.withTransaction(async (state) => {
          await new Promise((r) => setTimeout(r, 5));
          state.supportRequests.push({
            id: `req_${idx}`,
            orgId: 'org_1',
            orgName: 'Acme',
            userEmail: 'u@acme.test',
            userUid: 'u1',
            type: 'support',
            subject: `Ticket ${idx}`,
            details: 'Concurrency test',
            status: 'open',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        }),
      ),
    );
    assert.equal(repo.load().supportRequests.length, 10);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

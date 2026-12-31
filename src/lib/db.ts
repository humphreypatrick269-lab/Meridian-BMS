import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type QueryConstraint,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { ROLE_PERMISSION_TEMPLATES } from './permissions';
import type {
  EmployeePrivate,
  LineItem,
  Organization,
  OrgMember,
  Product,
  PurchaseOrder,
  SaleOrder,
  UserProfile,
} from './types';

export function makeId(prefix = 'rec'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

export function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== '') {
      out[k] = v;
    } else if (v === '') {
      // Keep explicit empty strings only omitted for optional fields
    }
  }
  return out as Partial<T>;
}

export async function logAudit(
  orgId: string,
  action: string,
  moduleName: string,
  summary: string,
  entityId?: string,
): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const logId = makeId('log');
  const path = `organizations/${orgId}/auditLogs/${logId}`;
  try {
    const payload: Record<string, unknown> = {
      actorId: user.uid,
      actorEmail: (user.email || 'unknown@local').slice(0, 200),
      action: action.slice(0, 80),
      module: moduleName.slice(0, 40),
      summary: summary.slice(0, 300),
      createdAt: serverTimestamp(),
    };
    if (entityId) payload.entityId = entityId.slice(0, 128);
    await setDoc(doc(db, path), payload);
  } catch (error) {
    // Non-blocking audit logging should still report structured error without breaking primary workflow
    console.error('Audit log error:', error);
  }
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, path));
    return snap.exists() ? (snap.data() as UserProfile) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function upsertUserProfile(profile: {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  orgId?: string;
}): Promise<void> {
  const path = `users/${profile.uid}`;
  try {
    const existing = await getDoc(doc(db, path));
    if (!existing.exists()) {
      const payload: Record<string, unknown> = {
        uid: profile.uid,
        email: profile.email.slice(0, 200),
        displayName: (profile.displayName || profile.email.split('@')[0] || 'User').slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (profile.photoURL) payload.photoURL = profile.photoURL.slice(0, 500);
      if (profile.orgId) payload.orgId = profile.orgId.slice(0, 128);
      await setDoc(doc(db, path), payload);
    } else {
      const update: Record<string, unknown> = {
        displayName: (profile.displayName || existing.data().displayName || 'User').slice(0, 120),
        updatedAt: serverTimestamp(),
      };
      if (profile.photoURL) update.photoURL = profile.photoURL.slice(0, 500);
      if (profile.orgId !== undefined) update.orgId = profile.orgId.slice(0, 128);
      await updateDoc(doc(db, path), update);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createOrganizationWithAdmin(params: {
  name: string;
  industry: string;
  currency: string;
  fiscalYearStart: number;
  taxRate: number;
}): Promise<{ orgId: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const orgId = makeId('org');
  const batch = writeBatch(db);

  const orgRef = doc(db, `organizations/${orgId}`);
  batch.set(orgRef, {
    name: params.name.trim().slice(0, 140),
    industry: params.industry.trim().slice(0, 80),
    currency: params.currency.toUpperCase().slice(0, 3),
    fiscalYearStart: Math.max(1, Math.min(12, Math.round(params.fiscalYearStart))),
    taxRate: Math.max(0, Math.min(100, Number(params.taxRate) || 0)),
    ownerId: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const memberRef = doc(db, `organizations/${orgId}/members/${user.uid}`);
  batch.set(memberRef, {
    uid: user.uid,
    email: (user.email || '').slice(0, 200),
    displayName: (user.displayName || user.email?.split('@')[0] || 'Administrator').slice(0, 120),
    role: 'admin',
    department: 'Executive',
    status: 'active',
    permissions: ROLE_PERMISSION_TEMPLATES.admin,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const userRef = doc(db, `users/${user.uid}`);
  batch.update(userRef, {
    orgId,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${orgId}`);
  }

  await logAudit(orgId, 'create_organization', 'settings', `Created organization "${params.name}"`, orgId);
  return { orgId };
}

export async function getOrganization(orgId: string): Promise<Organization | null> {
  const path = `organizations/${orgId}`;
  try {
    const snap = await getDoc(doc(db, path));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as Organization) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function getOrgMember(orgId: string, uid: string): Promise<OrgMember | null> {
  const path = `organizations/${orgId}/members/${uid}`;
  try {
    const snap = await getDoc(doc(db, path));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as OrgMember) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listOrgCollection<T>(
  orgId: string,
  subcollection: string,
  maxItems = 200,
  orderField = 'createdAt',
): Promise<T[]> {
  const path = `organizations/${orgId}/${subcollection}`;
  try {
    const constraints: QueryConstraint[] = [orderBy(orderField, 'desc'), limit(maxItems)];
    const q = query(collection(db, path), ...constraints);
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createOrgRecord(
  orgId: string,
  subcollection: string,
  data: Record<string, unknown>,
  options?: { idPrefix?: string; customId?: string; module?: string; auditSummary?: string; includeUpdatedAt?: boolean; createdByField?: string | null },
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const id = options?.customId || makeId(options?.idPrefix || subcollection.slice(0, 4));
  const path = `organizations/${orgId}/${subcollection}/${id}`;
  const payload: Record<string, unknown> = { ...stripUndefined(data) };
  if (options?.createdByField !== null) {
    payload[options?.createdByField || 'createdBy'] = user.uid;
  }
  payload.createdAt = serverTimestamp();
  if (options?.includeUpdatedAt !== false) {
    payload.updatedAt = serverTimestamp();
  }
  try {
    await setDoc(doc(db, path), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
  if (options?.module && options?.auditSummary) {
    await logAudit(orgId, `create_${subcollection}`, options.module, options.auditSummary, id);
  }
  return id;
}

export async function updateOrgRecord(
  orgId: string,
  subcollection: string,
  id: string,
  updates: Record<string, unknown>,
  options?: { module?: string; auditSummary?: string; includeUpdatedAt?: boolean },
): Promise<void> {
  const path = `organizations/${orgId}/${subcollection}/${id}`;
  const payload: Record<string, unknown> = { ...updates };
  if (options?.includeUpdatedAt !== false) {
    payload.updatedAt = serverTimestamp();
  }
  try {
    await updateDoc(doc(db, path), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
  if (options?.module && options?.auditSummary) {
    await logAudit(orgId, `update_${subcollection}`, options.module, options.auditSummary, id);
  }
}

export async function deleteOrgRecord(
  orgId: string,
  subcollection: string,
  id: string,
  options?: { module?: string; auditSummary?: string },
): Promise<void> {
  const path = `organizations/${orgId}/${subcollection}/${id}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
  if (options?.module && options?.auditSummary) {
    await logAudit(orgId, `delete_${subcollection}`, options.module, options.auditSummary, id);
  }
}

export async function adjustProductStockAtomic(params: {
  orgId: string;
  product: Product;
  changeQty: number;
  reason: 'sale' | 'purchase' | 'adjustment' | 'return';
  reference?: string;
  note?: string;
}): Promise<number> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const previousQty = params.product.stockQty;
  const newQty = Math.max(0, previousQty + params.changeQty);
  const actualChange = newQty - previousQty;

  const batch = writeBatch(db);
  batch.update(doc(db, `organizations/${params.orgId}/products/${params.product.id}`), {
    stockQty: newQty,
    updatedAt: serverTimestamp(),
  });
  const mvId = makeId('mov');
  const movement: Record<string, unknown> = {
    productId: params.product.id,
    productName: params.product.name.slice(0, 140),
    changeQty: actualChange,
    previousQty,
    newQty,
    reason: params.reason,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
  };
  if (params.reference) movement.reference = params.reference.slice(0, 80);
  if (params.note) movement.note = params.note.slice(0, 300);
  batch.set(doc(db, `organizations/${params.orgId}/stockMovements/${mvId}`), movement);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/products/${params.product.id}`);
  }
  await logAudit(
    params.orgId,
    'stock_adjustment',
    'inventory',
    `Adjusted ${params.product.name} (${previousQty} -> ${newQty}, ${params.reason})`,
    params.product.id,
  );
  return newQty;
}

export async function recordSaleOrderAtomic(params: {
  orgId: string;
  orderNumber: string;
  customerId?: string;
  customerName: string;
  date: string;
  items: LineItem[];
  subtotal: number;
  taxAmount: number;
  total: number;
  status: SaleOrder['status'];
  products: Product[];
  createInvoice: boolean;
  createTransaction: boolean;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const batch = writeBatch(db);
  const saleId = makeId('sale');
  let invoiceId: string | undefined;

  if (params.createInvoice) {
    invoiceId = makeId('inv');
    const dueDate = params.date;
    const invPayload: Record<string, unknown> = {
      invoiceNumber: `INV-${params.orderNumber.replace(/^SO-/, '')}`.slice(0, 40),
      docType: 'invoice',
      customerName: params.customerName.slice(0, 140),
      issueDate: params.date,
      dueDate,
      subtotal: params.subtotal,
      taxAmount: params.taxAmount,
      total: params.total,
      amountPaid: params.status === 'completed' ? params.total : 0,
      status: params.status === 'completed' ? 'paid' : 'sent',
      items: params.items.slice(0, 50),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.customerId) invPayload.customerId = params.customerId;
    batch.set(doc(db, `organizations/${params.orgId}/invoices/${invoiceId}`), invPayload);
  }

  const salePayload: Record<string, unknown> = {
    orderNumber: params.orderNumber.slice(0, 40),
    customerName: params.customerName.slice(0, 140),
    date: params.date,
    items: params.items.slice(0, 50),
    subtotal: params.subtotal,
    taxAmount: params.taxAmount,
    total: params.total,
    status: params.status,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.customerId) salePayload.customerId = params.customerId;
  if (invoiceId) salePayload.invoiceId = invoiceId;
  batch.set(doc(db, `organizations/${params.orgId}/sales/${saleId}`), salePayload);

  if (params.status === 'completed') {
    for (const item of params.items) {
      if (!item.productId) continue;
      const product = params.products.find((p) => p.id === item.productId);
      if (!product || product.type !== 'product') continue;
      const prev = product.stockQty;
      const next = Math.max(0, prev - item.quantity);
      batch.update(doc(db, `organizations/${params.orgId}/products/${product.id}`), {
        stockQty: next,
        updatedAt: serverTimestamp(),
      });
      const mvId = makeId('mov');
      batch.set(doc(db, `organizations/${params.orgId}/stockMovements/${mvId}`), {
        productId: product.id,
        productName: product.name.slice(0, 140),
        changeQty: next - prev,
        previousQty: prev,
        newQty: next,
        reason: 'sale',
        reference: params.orderNumber.slice(0, 80),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
    }

    if (params.createTransaction) {
      const txId = makeId('tx');
      batch.set(doc(db, `organizations/${params.orgId}/transactions/${txId}`), {
        type: 'income',
        category: 'Sales Revenue',
        amount: params.total,
        date: params.date,
        description: `Sales Order ${params.orderNumber} — ${params.customerName}`.slice(0, 300),
        reference: params.orderNumber.slice(0, 80),
        status: 'cleared',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/sales/${saleId}`);
  }
  await logAudit(params.orgId, 'create_sale', 'sales', `Recorded sale ${params.orderNumber} (${params.total})`, saleId);
  return saleId;
}

export async function receivePurchaseOrderAtomic(params: {
  orgId: string;
  po: PurchaseOrder;
  products: Product[];
  logExpense: boolean;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const batch = writeBatch(db);
  batch.update(doc(db, `organizations/${params.orgId}/purchaseOrders/${params.po.id}`), {
    status: 'received',
    updatedAt: serverTimestamp(),
  });

  for (const item of params.po.items) {
    if (!item.productId) continue;
    const product = params.products.find((p) => p.id === item.productId);
    if (!product || product.type !== 'product') continue;
    const prev = product.stockQty;
    const next = prev + item.quantity;
    batch.update(doc(db, `organizations/${params.orgId}/products/${product.id}`), {
      stockQty: next,
      updatedAt: serverTimestamp(),
    });
    const mvId = makeId('mov');
    batch.set(doc(db, `organizations/${params.orgId}/stockMovements/${mvId}`), {
      productId: product.id,
      productName: product.name.slice(0, 140),
      changeQty: item.quantity,
      previousQty: prev,
      newQty: next,
      reason: 'purchase',
      reference: params.po.poNumber.slice(0, 80),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
    });
  }

  if (params.logExpense && params.po.total > 0) {
    const txId = makeId('tx');
    batch.set(doc(db, `organizations/${params.orgId}/transactions/${txId}`), {
      type: 'expense',
      category: 'Procurement',
      amount: params.po.total,
      date: new Date().toISOString().slice(0, 10),
      description: `Purchase Order ${params.po.poNumber} — ${params.po.supplierName}`.slice(0, 300),
      reference: params.po.poNumber.slice(0, 80),
      status: 'cleared',
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/purchaseOrders/${params.po.id}`);
  }
  await logAudit(params.orgId, 'receive_po', 'procurement', `Received PO ${params.po.poNumber} and updated stock`, params.po.id);
}

export async function getEmployeePrivate(orgId: string, employeeId: string): Promise<EmployeePrivate | null> {
  const path = `organizations/${orgId}/employees/${employeeId}/private/payroll`;
  try {
    const snap = await getDoc(doc(db, path));
    return snap.exists() ? (snap.data() as EmployeePrivate) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveEmployeePrivate(
  orgId: string,
  employeeId: string,
  data: Omit<EmployeePrivate, 'updatedAt'>,
): Promise<void> {
  const path = `organizations/${orgId}/employees/${employeeId}/private/payroll`;
  try {
    await setDoc(doc(db, path), {
      ...stripUndefined(data as Record<string, unknown>),
      baseSalary: Number(data.baseSalary) || 0,
      payFrequency: data.payFrequency,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
  await logAudit(orgId, 'update_employee_private', 'employees', 'Updated confidential employee compensation record', employeeId);
}

export async function recordInvoicePaymentAtomic(params: {
  orgId: string;
  invoiceId: string;
  invoiceNumber: string;
  customerName: string;
  newAmountPaid: number;
  newStatus: 'partial' | 'paid';
  paymentAmount: number;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const batch = writeBatch(db);
  batch.update(doc(db, `organizations/${params.orgId}/invoices/${params.invoiceId}`), {
    amountPaid: params.newAmountPaid,
    status: params.newStatus,
    updatedAt: serverTimestamp(),
  });
  const txId = makeId('tx');
  batch.set(doc(db, `organizations/${params.orgId}/transactions/${txId}`), {
    type: 'income',
    category: 'Invoice Payment',
    amount: params.paymentAmount,
    date: new Date().toISOString().slice(0, 10),
    description: `Payment for ${params.invoiceNumber} — ${params.customerName}`.slice(0, 300),
    reference: params.invoiceNumber.slice(0, 80),
    status: 'cleared',
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/invoices/${params.invoiceId}`);
  }
  await logAudit(
    params.orgId,
    'record_invoice_payment',
    'finance',
    `Atomically recorded payment of ${params.paymentAmount} on ${params.invoiceNumber}`,
    params.invoiceId,
  );
}

export async function reverseJournalEntryAtomic(params: {
  orgId: string;
  entryId: string;
  entryNumber: string;
  description: string;
  lines: { accountId: string; accountCode: string; accountName: string; debit: number; credit: number; memo?: string }[];
  totalDebit: number;
  totalCredit: number;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const revId = makeId('je');
  const today = new Date().toISOString().slice(0, 10);
  const batch = writeBatch(db);
  batch.update(doc(db, `organizations/${params.orgId}/journalEntries/${params.entryId}`), {
    status: 'reversed',
    reversedById: revId,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, `organizations/${params.orgId}/journalEntries/${revId}`), {
    entryNumber: `REV-${params.entryNumber}`.slice(0, 40),
    date: today,
    description: `Reversal of ${params.entryNumber}: ${params.description}`.slice(0, 300),
    reference: params.entryNumber.slice(0, 80),
    status: 'posted',
    lines: params.lines.slice(0, 40),
    totalDebit: params.totalDebit,
    totalCredit: params.totalCredit,
    reversalOfId: params.entryId,
    postedAt: today,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/journalEntries/${params.entryId}`);
  }
  await logAudit(
    params.orgId,
    'reverse_journal_entry',
    'finance',
    `Reversed posted journal entry ${params.entryNumber} via REV-${params.entryNumber}`,
    revId,
  );
  return revId;
}

export async function seedDefaultChartOfAccounts(
  orgId: string,
  accounts: { code: string; name: string; type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'; description?: string }[],
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const batch = writeBatch(db);
  for (const acc of accounts) {
    const id = `acc_${acc.code}`;
    batch.set(doc(db, `organizations/${orgId}/accounts/${id}`), {
      code: acc.code,
      name: acc.name,
      type: acc.type,
      description: (acc.description || '').slice(0, 200),
      isSystem: true,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${orgId}/accounts`);
  }
  await logAudit(orgId, 'setup_chart_of_accounts', 'finance', `Initialized ${accounts.length} standard Chart of Accounts codes`);
}

export function triggerFileDownload(filename: string, content: string, mimeType = 'text/csv;charset=utf-8;'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

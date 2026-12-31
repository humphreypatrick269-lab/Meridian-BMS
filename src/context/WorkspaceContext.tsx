import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as firebaseSignOut, type User } from 'firebase/auth';
import {
  auth,
  getFriendlyError,
  googleProvider,
  testConnection,
} from '../lib/firebase';
import {
  createOrganizationWithAdmin,
  getOrganization,
  getOrgMember,
  getUserProfile,
  listOrgCollection,
  upsertUserProfile,
} from '../lib/db';
import { hasPermission, isOrgAdmin } from '../lib/permissions';
import type {
  AiLogEntry,
  AiProposal,
  AttendanceRecord,
  AuditLog,
  Budget,
  Communication,
  Customer,
  Department,
  DocumentRecord,
  Employee,
  FinancialTransaction,
  Invoice,
  JournalEntry,
  Lead,
  LeaveRequest,
  LedgerAccount,
  ModuleKey,
  Organization,
  OrgMember,
  PayrollRun,
  PerformanceReview,
  Product,
  Project,
  PurchaseOrder,
  RoleDefinition,
  SaleOrder,
  StockMovement,
  Supplier,
  TaskItem,
  WorkflowExecution,
  WorkflowRule,
  WorkspaceData,
} from '../lib/types';

function createEmptyWorkspace(): WorkspaceData {
  return {
    transactions: [],
    budgets: [],
    invoices: [],
    accounts: [],
    journalEntries: [],
    products: [],
    stockMovements: [],
    customers: [],
    communications: [],
    leads: [],
    sales: [],
    suppliers: [],
    purchaseOrders: [],
    departments: [],
    employees: [],
    attendance: [],
    leaveRequests: [],
    payrollRuns: [],
    performanceReviews: [],
    projects: [],
    tasks: [],
    documents: [],
    workflows: [],
    workflowExecutions: [],
    members: [],
    roles: [],
    auditLogs: [],
    aiProposals: [],
    aiLogs: [],
  };
}

interface WorkspaceContextValue {
  authReady: boolean;
  user: User | null;
  organization: Organization | null;
  member: OrgMember | null;
  data: WorkspaceData;
  loadingData: boolean;
  error: string | null;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  createOrg: (params: {
    name: string;
    industry: string;
    currency: string;
    fiscalYearStart: number;
    taxRate: number;
  }) => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  canRead: (mod: ModuleKey) => boolean;
  canWrite: (mod: ModuleKey) => boolean;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [member, setMember] = useState<OrgMember | null>(null);
  const [data, setData] = useState<WorkspaceData>(createEmptyWorkspace);
  const [loadingData, setLoadingData] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAuthorizedCollections = useCallback(async (orgId: string, activeMember: OrgMember) => {
    const empty = createEmptyWorkspace();
    const canR = (m: ModuleKey) => hasPermission(activeMember, m, 'read');
    const admin = isOrgAdmin(activeMember);
    const managerOrAdmin = admin || activeMember.role === 'manager';

    const safeList = async <T,>(sub: string, max = 200, orderField = 'createdAt'): Promise<T[]> => {
      try {
        return await listOrgCollection<T>(orgId, sub, max, orderField);
      } catch (e) {
        console.warn(`Skipped loading ${sub}:`, e);
        return [];
      }
    };

    const tasks: Promise<void>[] = [];
    tasks.push(safeList<OrgMember>('members', 100).then((r) => { empty.members = r; }));
    tasks.push(safeList<RoleDefinition>('roles', 50).then((r) => { empty.roles = r; }));

    if (canR('finance')) {
      tasks.push(safeList<FinancialTransaction>('transactions', 250).then((r) => { empty.transactions = r; }));
      tasks.push(safeList<Budget>('budgets', 100).then((r) => { empty.budgets = r; }));
      tasks.push(safeList<LedgerAccount>('accounts', 150).then((r) => { empty.accounts = r; }));
      tasks.push(safeList<JournalEntry>('journalEntries', 200).then((r) => { empty.journalEntries = r; }));
    }
    if (canR('finance') || canR('sales')) {
      tasks.push(safeList<Invoice>('invoices', 200).then((r) => { empty.invoices = r; }));
    }
    if (canR('inventory')) {
      tasks.push(safeList<Product>('products', 250).then((r) => { empty.products = r; }));
      tasks.push(safeList<StockMovement>('stockMovements', 200).then((r) => { empty.stockMovements = r; }));
    }
    if (canR('customers') || canR('sales')) {
      tasks.push(safeList<Customer>('customers', 250).then((r) => { empty.customers = r; }));
      tasks.push(safeList<Lead>('leads', 200).then((r) => { empty.leads = r; }));
    }
    if (canR('customers')) {
      tasks.push(safeList<Communication>('communications', 200).then((r) => { empty.communications = r; }));
    }
    if (canR('sales')) {
      tasks.push(safeList<SaleOrder>('sales', 250).then((r) => { empty.sales = r; }));
    }
    if (canR('procurement')) {
      tasks.push(safeList<Supplier>('suppliers', 150).then((r) => { empty.suppliers = r; }));
      tasks.push(safeList<PurchaseOrder>('purchaseOrders', 200).then((r) => { empty.purchaseOrders = r; }));
    }
    if (canR('employees')) {
      tasks.push(safeList<Department>('departments', 100).then((r) => { empty.departments = r; }));
      tasks.push(safeList<Employee>('employees', 200).then((r) => { empty.employees = r; }));
      tasks.push(safeList<AttendanceRecord>('attendance', 250).then((r) => { empty.attendance = r; }));
      tasks.push(safeList<LeaveRequest>('leaveRequests', 200).then((r) => { empty.leaveRequests = r; }));
    }
    if (admin) {
      tasks.push(safeList<PayrollRun>('payrollRuns', 200).then((r) => { empty.payrollRuns = r; }));
      tasks.push(safeList<AuditLog>('auditLogs', 200).then((r) => { empty.auditLogs = r; }));
    }
    if (managerOrAdmin) {
      tasks.push(safeList<PerformanceReview>('performanceReviews', 150).then((r) => { empty.performanceReviews = r; }));
      tasks.push(safeList<WorkflowRule>('workflows', 100).then((r) => { empty.workflows = r; }));
      tasks.push(safeList<WorkflowExecution>('workflowExecutions', 150).then((r) => { empty.workflowExecutions = r; }));
    }
    if (canR('projects')) {
      tasks.push(safeList<Project>('projects', 150).then((r) => { empty.projects = r; }));
      tasks.push(safeList<TaskItem>('tasks', 250).then((r) => { empty.tasks = r; }));
    }
    if (canR('documents')) {
      tasks.push(safeList<DocumentRecord>('documents', 200).then((r) => { empty.documents = r; }));
    }
    if (canR('ai')) {
      tasks.push(safeList<AiProposal>('aiProposals', 100).then((r) => { empty.aiProposals = r; }));
      tasks.push(safeList<AiLogEntry>('aiLogs', 100).then((r) => { empty.aiLogs = r; }));
    }

    await Promise.all(tasks);
    setData(empty);
  }, []);

  const hydrateUser = useCallback(
    async (firebaseUser: User | null) => {
      setError(null);
      if (!firebaseUser) {
        setOrganization(null);
        setMember(null);
        setData(createEmptyWorkspace());
        return;
      }

      setLoadingData(true);
      try {
        await upsertUserProfile({
          uid: firebaseUser.uid,
          email: firebaseUser.email || '',
          displayName: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'User',
          photoURL: firebaseUser.photoURL || undefined,
        });
        const profile = await getUserProfile(firebaseUser.uid);
        if (!profile?.orgId) {
          setOrganization(null);
          setMember(null);
          setData(createEmptyWorkspace());
          return;
        }
        const [org, mem] = await Promise.all([
          getOrganization(profile.orgId),
          getOrgMember(profile.orgId, firebaseUser.uid),
        ]);
        if (!org || !mem) {
          setOrganization(null);
          setMember(null);
          setData(createEmptyWorkspace());
          return;
        }
        setOrganization(org);
        setMember(mem);
        await loadAuthorizedCollections(org.id, mem);
      } catch (err) {
        setError(getFriendlyError(err));
      } finally {
        setLoadingData(false);
      }
    },
    [loadAuthorizedCollections],
  );

  useEffect(() => {
    void testConnection();
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
      void hydrateUser(fbUser);
    });
    return unsub;
  }, [hydrateUser]);

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(getFriendlyError(err));
      throw err;
    }
  }, []);

  const signOut = useCallback(async () => {
    await firebaseSignOut(auth);
  }, []);

  const createOrg = useCallback(
    async (params: {
      name: string;
      industry: string;
      currency: string;
      fiscalYearStart: number;
      taxRate: number;
    }) => {
      setError(null);
      setLoadingData(true);
      try {
        await createOrganizationWithAdmin(params);
        if (auth.currentUser) {
          await hydrateUser(auth.currentUser);
        }
      } catch (err) {
        const msg = getFriendlyError(err);
        setError(msg);
        throw new Error(msg);
      } finally {
        setLoadingData(false);
      }
    },
    [hydrateUser],
  );

  const refreshWorkspace = useCallback(async () => {
    if (!organization || !member) return;
    setLoadingData(true);
    setError(null);
    try {
      const [freshOrg, freshMember] = await Promise.all([
        getOrganization(organization.id),
        getOrgMember(organization.id, member.uid),
      ]);
      if (freshOrg) setOrganization(freshOrg);
      if (freshMember) {
        setMember(freshMember);
        await loadAuthorizedCollections(organization.id, freshMember);
      }
    } catch (err) {
      setError(getFriendlyError(err));
    } finally {
      setLoadingData(false);
    }
  }, [organization, member, loadAuthorizedCollections]);

  const canRead = useCallback((mod: ModuleKey) => hasPermission(member, mod, 'read'), [member]);
  const canWrite = useCallback((mod: ModuleKey) => hasPermission(member, mod, 'write'), [member]);

  return (
    <WorkspaceContext.Provider
      value={{
        authReady,
        user,
        organization,
        member,
        data,
        loadingData,
        error,
        signInWithGoogle,
        signOut,
        createOrg,
        refreshWorkspace,
        canRead,
        canWrite,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}

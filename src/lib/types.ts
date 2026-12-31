export type ModuleKey =
  | 'dashboard'
  | 'finance'
  | 'inventory'
  | 'sales'
  | 'customers'
  | 'employees'
  | 'procurement'
  | 'projects'
  | 'documents'
  | 'workflows'
  | 'reports'
  | 'ai'
  | 'integrations'
  | 'settings'
  | 'billing'
  | 'platform_admin';

export type AccessLevel = 'none' | 'read' | 'write';

export type PermissionsMap = Record<ModuleKey, AccessLevel>;

export type OrgRole = 'admin' | 'manager' | 'employee' | 'custom';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  orgId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Organization {
  id: string;
  name: string;
  industry: string;
  currency: string;
  fiscalYearStart: number;
  taxRate: number;
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrgMember {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: OrgRole;
  customRoleName?: string;
  department?: string;
  status: 'active' | 'invited' | 'suspended';
  permissions: PermissionsMap;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RoleDefinition {
  id: string;
  name: string;
  description?: string;
  permissions: PermissionsMap;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LineItem {
  productId?: string;
  name: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface FinancialTransaction {
  id: string;
  type: 'income' | 'expense';
  category: string;
  amount: number;
  date: string;
  description: string;
  reference?: string;
  status: 'cleared' | 'pending' | 'void';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Budget {
  id: string;
  name: string;
  category: string;
  limitAmount: number;
  period: 'monthly' | 'quarterly' | 'annual';
  startDate: string;
  endDate: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  docType: 'invoice' | 'quotation';
  customerId?: string;
  customerName: string;
  issueDate: string;
  dueDate: string;
  subtotal: number;
  taxAmount: number;
  total: number;
  amountPaid: number;
  status: 'draft' | 'sent' | 'partial' | 'paid' | 'overdue' | 'cancelled';
  items: LineItem[];
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  type: 'product' | 'service';
  category: string;
  unitPrice: number;
  costPrice: number;
  stockQty: number;
  reorderLevel: number;
  unit: string;
  supplierId?: string;
  description?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  changeQty: number;
  previousQty: number;
  newQty: number;
  reason: 'sale' | 'purchase' | 'adjustment' | 'return';
  reference?: string;
  note?: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface Customer {
  id: string;
  name: string;
  company?: string;
  email?: string;
  phone?: string;
  address?: string;
  segment?: string;
  status: 'active' | 'inactive' | 'lead';
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Communication {
  id: string;
  customerId: string;
  customerName?: string;
  channel: 'email' | 'phone' | 'meeting' | 'note';
  subject: string;
  summary: string;
  followUpDate?: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface Lead {
  id: string;
  title: string;
  customerName: string;
  company?: string;
  email?: string;
  estimatedValue: number;
  stage: 'new' | 'qualified' | 'proposal' | 'negotiation' | 'won' | 'lost';
  probability: number;
  expectedCloseDate?: string;
  assignedTo?: string;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SaleOrder {
  id: string;
  orderNumber: string;
  customerId?: string;
  customerName: string;
  date: string;
  items: LineItem[];
  subtotal: number;
  taxAmount: number;
  total: number;
  status: 'completed' | 'pending' | 'cancelled';
  invoiceId?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Supplier {
  id: string;
  name: string;
  contactName?: string;
  email?: string;
  phone?: string;
  address?: string;
  category?: string;
  rating: number;
  paymentTerms?: string;
  status: 'active' | 'inactive';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  supplierId?: string;
  supplierName: string;
  orderDate: string;
  expectedDate?: string;
  items: LineItem[];
  total: number;
  status: 'draft' | 'ordered' | 'received' | 'cancelled';
  paymentStatus: 'unpaid' | 'partial' | 'paid';
  amountPaid: number;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Department {
  id: string;
  name: string;
  headName?: string;
  budget: number;
  description?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Employee {
  id: string;
  fullName: string;
  department: string;
  position: string;
  status: 'active' | 'on_leave' | 'terminated';
  hireDate: string;
  managerName?: string;
  workEmail?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EmployeePrivate {
  personalEmail?: string;
  phone?: string;
  address?: string;
  baseSalary: number;
  payFrequency: 'monthly' | 'biweekly' | 'weekly' | 'annual';
  bankReference?: string;
  taxIdLast4?: string;
  emergencyContact?: string;
  updatedAt?: unknown;
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  date: string;
  status: 'present' | 'absent' | 'late' | 'remote';
  hoursWorked: number;
  note?: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  leaveType: 'annual' | 'sick' | 'personal' | 'unpaid';
  startDate: string;
  endDate: string;
  days: number;
  status: 'pending' | 'approved' | 'rejected';
  reason?: string;
  reviewedBy?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PayrollRun {
  id: string;
  period: string;
  payDate: string;
  employeeId: string;
  employeeName: string;
  grossPay: number;
  deductions: number;
  netPay: number;
  status: 'draft' | 'approved' | 'paid';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PerformanceReview {
  id: string;
  employeeId: string;
  employeeName: string;
  period: string;
  rating: number;
  summary: string;
  goals?: string;
  reviewerName?: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  status: 'planned' | 'active' | 'on_hold' | 'completed' | 'cancelled';
  budget: number;
  spent: number;
  startDate: string;
  endDate?: string;
  ownerName?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TaskItem {
  id: string;
  projectId?: string;
  projectName?: string;
  title: string;
  description?: string;
  assigneeName?: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'todo' | 'in_progress' | 'review' | 'done';
  dueDate?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorEmail: string;
  action: string;
  module: string;
  entityId?: string;
  summary: string;
  createdAt?: unknown;
}

export interface AiProposal {
  id: string;
  title: string;
  rationale: string;
  actionType: 'create_task' | 'restock_alert' | 'expense_review' | 'create_budget' | 'custom';
  targetModule: string;
  payloadSummary?: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedBy: string;
  reviewedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LedgerAccount {
  id: string;
  code: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  description?: string;
  isSystem?: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface JournalLine {
  accountId: string;
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  memo?: string;
}

export interface JournalEntry {
  id: string;
  entryNumber: string;
  date: string;
  description: string;
  reference?: string;
  status: 'draft' | 'posted' | 'reversed';
  lines: JournalLine[];
  totalDebit: number;
  totalCredit: number;
  reversalOfId?: string;
  reversedById?: string;
  postedAt?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DocumentRecord {
  id: string;
  title: string;
  category: 'contract' | 'invoice' | 'policy' | 'hr' | 'procurement' | 'report' | 'other';
  version: string;
  status: 'draft' | 'active' | 'archived';
  linkedModule?: string;
  linkedEntityName?: string;
  externalUrl?: string;
  contentNotes?: string;
  ownerName?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowRule {
  id: string;
  name: string;
  triggerType: 'overdue_invoice' | 'low_stock' | 'overdue_task' | 'pending_leave' | 'budget_exceeded';
  thresholdValue?: number;
  actionSummary: string;
  targetModule: string;
  requiresApproval: boolean;
  enabled: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowExecution {
  id: string;
  ruleId: string;
  ruleName: string;
  triggerType: WorkflowRule['triggerType'];
  matchedCount: number;
  status: 'completed' | 'needs_review' | 'no_match';
  summary: string;
  executedBy: string;
  createdAt?: unknown;
}

export interface AiLogEntry {
  id: string;
  question: string;
  specialist: string;
  model: string;
  durationMs: number;
  summary: string;
  toolCount: number;
  status: 'ok' | 'error';
  feedback?: 'up' | 'down';
  createdBy: string;
  createdAt?: unknown;
}

export interface WorkspaceData {
  transactions: FinancialTransaction[];
  budgets: Budget[];
  invoices: Invoice[];
  accounts: LedgerAccount[];
  journalEntries: JournalEntry[];
  products: Product[];
  stockMovements: StockMovement[];
  customers: Customer[];
  communications: Communication[];
  leads: Lead[];
  sales: SaleOrder[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  departments: Department[];
  employees: Employee[];
  attendance: AttendanceRecord[];
  leaveRequests: LeaveRequest[];
  payrollRuns: PayrollRun[];
  performanceReviews: PerformanceReview[];
  projects: Project[];
  tasks: TaskItem[];
  documents: DocumentRecord[];
  workflows: WorkflowRule[];
  workflowExecutions: WorkflowExecution[];
  members: OrgMember[];
  roles: RoleDefinition[];
  auditLogs: AuditLog[];
  aiProposals: AiProposal[];
  aiLogs: AiLogEntry[];
}


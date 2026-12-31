import type {
  AccessLevel,
  ModuleKey,
  OrgMember,
  OrgRole,
  PermissionsMap,
} from './types';

export const ALL_MODULES: { key: ModuleKey; label: string; description: string }[] = [
  { key: 'dashboard', label: 'Dashboard', description: 'Executive KPI overview and activity summary' },
  { key: 'finance', label: 'Finance', description: 'Ledger transactions, accounting, budgets, invoices, and cash flow' },
  { key: 'inventory', label: 'Inventory', description: 'Products, services, stock levels, and movement history' },
  { key: 'sales', label: 'Sales', description: 'Sales orders, leads, pipeline stages, and quotations' },
  { key: 'customers', label: 'Customers', description: 'CRM directory, profiles, and communication logs' },
  { key: 'employees', label: 'Employees', description: 'HR directory, attendance, leave, and reviews' },
  { key: 'procurement', label: 'Procurement', description: 'Suppliers, purchase orders, and vendor payments' },
  { key: 'projects', label: 'Projects', description: 'Projects, deadlines, budgets, and assigned tasks' },
  { key: 'documents', label: 'Documents', description: 'Document registry, categories, versions, and entity links' },
  { key: 'workflows', label: 'Workflows', description: 'Configurable automation rules and execution history' },
  { key: 'reports', label: 'Reports', description: 'Cross-module analytics and PDF/CSV exports' },
  { key: 'ai', label: 'AI Copilot', description: 'Specialist intelligence workspace, tool logs, and approvals' },
  { key: 'integrations', label: 'Integrations', description: 'Connected services and runtime configuration status' },
  { key: 'settings', label: 'Settings', description: 'Organization config, roles, audit trail, and backups' },
];

export const ROLE_PERMISSION_TEMPLATES: Record<Exclude<OrgRole, 'custom'>, PermissionsMap> = {
  admin: {
    dashboard: 'write',
    finance: 'write',
    inventory: 'write',
    sales: 'write',
    customers: 'write',
    employees: 'write',
    procurement: 'write',
    projects: 'write',
    documents: 'write',
    workflows: 'write',
    reports: 'write',
    ai: 'write',
    integrations: 'write',
    settings: 'write',
    billing: 'write',
    platform_admin: 'none',
  },
  manager: {
    dashboard: 'read',
    finance: 'write',
    inventory: 'write',
    sales: 'write',
    customers: 'write',
    employees: 'write',
    procurement: 'write',
    projects: 'write',
    documents: 'write',
    workflows: 'write',
    reports: 'read',
    ai: 'write',
    integrations: 'none',
    settings: 'none',
    billing: 'read',
    platform_admin: 'none',
  },
  employee: {
    dashboard: 'read',
    finance: 'none',
    inventory: 'read',
    sales: 'read',
    customers: 'read',
    employees: 'read',
    procurement: 'none',
    projects: 'write',
    documents: 'read',
    workflows: 'none',
    reports: 'none',
    ai: 'read',
    integrations: 'none',
    settings: 'none',
    billing: 'none',
    platform_admin: 'none',
  },
};

export function hasPermission(
  member: OrgMember | null | undefined,
  moduleKey: ModuleKey,
  required: Exclude<AccessLevel, 'none'> = 'read',
): boolean {
  if (!member || member.status !== 'active') return false;
  if (member.role === 'admin') return true;

  // Backward-compatible defaults for newly added modules on existing Firestore member documents
  const explicit = member.permissions?.[moduleKey];
  if (explicit === undefined) {
    if (moduleKey === 'documents') {
      return required === 'read' || member.role === 'manager';
    }
    if (moduleKey === 'workflows') {
      return member.role === 'manager';
    }
    if (moduleKey === 'integrations') {
      return false;
    }
    return false;
  }

  if (required === 'read') return explicit === 'read' || explicit === 'write';
  return explicit === 'write';
}

export function isOrgAdmin(member: OrgMember | null | undefined): boolean {
  return Boolean(member && member.status === 'active' && member.role === 'admin');
}

export function isOrgManagerOrAdmin(member: OrgMember | null | undefined): boolean {
  return Boolean(
    member &&
      member.status === 'active' &&
      (member.role === 'admin' || member.role === 'manager'),
  );
}

/**
 * Strips newer module keys before persisting to Firestore so member/role documents stay
 * 100% compatible with deployed security rules and existing org records.
 */
export function toFirestorePermissions(p: PermissionsMap): Record<string, AccessLevel> {
  const coreKeys: ModuleKey[] = [
    'dashboard', 'finance', 'inventory', 'sales', 'customers',
    'employees', 'procurement', 'projects', 'reports', 'ai', 'settings',
  ];
  const out: Record<string, AccessLevel> = {};
  for (const k of coreKeys) {
    out[k] = p[k] ?? 'none';
  }
  return out;
}

export const CURRENCIES = [
  { code: 'USD', label: 'US Dollar ($)' },
  { code: 'UGX', label: 'Ugandan Shilling (UGX)' },
  { code: 'EUR', label: 'Euro (€)' },
  { code: 'GBP', label: 'British Pound (£)' },
  { code: 'CAD', label: 'Canadian Dollar (CA$)' },
  { code: 'AUD', label: 'Australian Dollar (A$)' },
  { code: 'JPY', label: 'Japanese Yen (¥)' },
  { code: 'CHF', label: 'Swiss Franc (CHF)' },
  { code: 'SGD', label: 'Singapore Dollar (S$)' },
  { code: 'ZAR', label: 'South African Rand (R)' },
  { code: 'KES', label: 'Kenyan Shilling (KSh)' },
  { code: 'NGN', label: 'Nigerian Naira (₦)' },
  { code: 'INR', label: 'Indian Rupee (₹)' },
];

export const INDUSTRIES = [
  'Technology & Software',
  'Manufacturing & Distribution',
  'Retail & E-Commerce',
  'Professional Services',
  'Construction & Engineering',
  'Healthcare & Life Sciences',
  'Logistics & Supply Chain',
  'Hospitality & Food Service',
  'Energy & Utilities',
  'Education & Training',
  'General Enterprise',
];

import React, { useMemo, useState } from 'react';
import { Lock, Plus } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  createOrgRecord,
  deleteOrgRecord,
  getEmployeePrivate,
  saveEmployeePrivate,
  updateOrgRecord,
} from '../lib/db';
import { getFriendlyError } from '../lib/firebase';
import { computeHrSummary, formatCurrencyExact, round2 } from '../lib/calculations';
import { isOrgAdmin, isOrgManagerOrAdmin } from '../lib/permissions';
import type { AttendanceRecord, Employee, EmployeePrivate, LeaveRequest, PayrollRun } from '../lib/types';
import {
  Button,
  ConfirmButton,
  EmptyState,
  Field,
  inputClass,
  Modal,
  PageHeader,
  StatMetric,
  StatusText,
  TabBar,
  TableShell,
  textareaClass,
  useToast,
} from '../components/ui';

type HrTab = 'directory' | 'departments' | 'attendance' | 'leave' | 'payroll' | 'reviews';

export function EmployeesView() {
  const { organization, member, data, canWrite, refreshWorkspace } = useWorkspace();
  const { notify } = useToast();
  const orgId = organization!.id;
  const currency = organization!.currency || 'USD';
  const admin = isOrgAdmin(member);
  const managerOrAdmin = isOrgManagerOrAdmin(member);
  const writable = canWrite('employees');

  const [tab, setTab] = useState<HrTab>('directory');
  const [busy, setBusy] = useState(false);

  // Employee modal
  const [empModal, setEmpModal] = useState(false);
  const [empForm, setEmpForm] = useState({
    fullName: '',
    department: '',
    position: '',
    status: 'active' as Employee['status'],
    hireDate: new Date().toISOString().slice(0, 10),
    managerName: '',
    workEmail: '',
  });

  // Admin-only private PII & compensation modal
  const [privEmp, setPrivEmp] = useState<Employee | null>(null);
  const [privForm, setPrivForm] = useState<Omit<EmployeePrivate, 'updatedAt'>>({
    personalEmail: '',
    phone: '',
    address: '',
    baseSalary: 0,
    payFrequency: 'monthly',
    bankReference: '',
    taxIdLast4: '',
    emergencyContact: '',
  });

  // Dept modal
  const [deptModal, setDeptModal] = useState(false);
  const [deptForm, setDeptForm] = useState({ name: '', headName: '', budget: '', description: '' });

  // Attendance modal
  const [attModal, setAttModal] = useState(false);
  const [attForm, setAttForm] = useState({
    employeeId: '',
    date: new Date().toISOString().slice(0, 10),
    status: 'present' as AttendanceRecord['status'],
    hoursWorked: '8',
    note: '',
  });

  // Leave modal
  const [leaveModal, setLeaveModal] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    employeeId: '',
    leaveType: 'annual' as LeaveRequest['leaveType'],
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date().toISOString().slice(0, 10),
    days: '1',
    reason: '',
  });

  // Payroll modal (Admin only)
  const [payModal, setPayModal] = useState(false);
  const [payForm, setPayForm] = useState({
    period: new Date().toISOString().slice(0, 7),
    payDate: new Date().toISOString().slice(0, 10),
    employeeId: '',
    grossPay: '',
    deductions: '0',
    status: 'draft' as PayrollRun['status'],
  });

  // Review modal (Manager/Admin)
  const [revModal, setRevModal] = useState(false);
  const [revForm, setRevForm] = useState({
    employeeId: '',
    period: '',
    rating: '4',
    summary: '',
    goals: '',
  });

  const summary = useMemo(
    () =>
      computeHrSummary(
        data.employees,
        data.attendance,
        data.leaveRequests,
        admin ? data.payrollRuns : [],
        managerOrAdmin ? data.performanceReviews : [],
      ),
    [data.employees, data.attendance, data.leaveRequests, data.payrollRuns, data.performanceReviews, admin, managerOrAdmin],
  );

  const openPrivateRecord = async (emp: Employee) => {
    if (!admin) return;
    setPrivEmp(emp);
    try {
      const existing = await getEmployeePrivate(orgId, emp.id);
      setPrivForm({
        personalEmail: existing?.personalEmail || '',
        phone: existing?.phone || '',
        address: existing?.address || '',
        baseSalary: existing?.baseSalary || 0,
        payFrequency: existing?.payFrequency || 'monthly',
        bankReference: existing?.bankReference || '',
        taxIdLast4: existing?.taxIdLast4 || '',
        emergencyContact: existing?.emergencyContact || '',
      });
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    }
  };

  const savePrivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!privEmp) return;
    setBusy(true);
    try {
      await saveEmployeePrivate(orgId, privEmp.id, privForm);
      setPrivEmp(null);
      notify('Confidential record saved.');
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const tabs: { id: HrTab; label: string; count?: number }[] = [
    { id: 'directory', label: 'Employees', count: data.employees.length },
    { id: 'departments', label: 'Departments', count: data.departments.length },
    { id: 'attendance', label: 'Attendance', count: data.attendance.length },
    { id: 'leave', label: 'Leave Requests', count: data.leaveRequests.length },
    ...(managerOrAdmin ? [{ id: 'reviews' as HrTab, label: 'Reviews', count: data.performanceReviews.length }] : []),
    ...(admin ? [{ id: 'payroll' as HrTab, label: 'Payroll', count: data.payrollRuns.length }] : []),
  ];

  const handlePrimaryAction = () => {
    if (tab === 'departments') setDeptModal(true);
    else if (tab === 'attendance') setAttModal(true);
    else if (tab === 'leave') setLeaveModal(true);
    else if (tab === 'payroll') setPayModal(true);
    else if (tab === 'reviews') setRevModal(true);
    else setEmpModal(true);
  };

  const showPrimaryAction =
    (tab === 'directory' && managerOrAdmin) ||
    (tab === 'departments' && managerOrAdmin) ||
    (tab === 'attendance' && writable) ||
    tab === 'leave' ||
    (tab === 'reviews' && managerOrAdmin) ||
    (tab === 'payroll' && admin);

  const primaryLabel =
    tab === 'departments'
      ? 'Add department'
      : tab === 'attendance'
        ? 'Log attendance'
        : tab === 'leave'
          ? 'Request leave'
          : tab === 'payroll'
            ? 'New payroll entry'
            : tab === 'reviews'
              ? 'New review'
              : 'Add employee';

  return (
    <div>
      <PageHeader
        title="Human Resources"
        subtitle="Employee directory, departments, attendance, leave approvals, and restricted payroll"
        actions={
          showPrimaryAction ? (
            <Button variant="primary" size="sm" onClick={handlePrimaryAction}>
              <Plus className="w-3.5 h-3.5" />
              {primaryLabel}
            </Button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatMetric label="Active Employees" value={String(summary.activeCount)} meta={`${summary.onLeaveCount} on leave`} />
        <StatMetric label="Attendance Rate" value={`${summary.attendanceRatePct}%`} meta={`${data.attendance.length} logs`} />
        <StatMetric label="Pending Leave" value={String(summary.pendingLeaveCount)} tone={summary.pendingLeaveCount > 0 ? 'warning' : 'neutral'} />
        {admin ? (
          <StatMetric label="Total Payroll Paid" value={formatCurrencyExact(summary.totalPayrollPaid, currency)} meta="Admin only" />
        ) : (
          <StatMetric label="Departments" value={String(data.departments.length)} />
        )}
      </div>

      <div className="mb-5">
        <TabBar active={tab} onChange={setTab} tabs={tabs} />
      </div>

      {/* Directory */}
      {tab === 'directory' && (
        data.employees.length === 0 ? (
          <EmptyState
            title="No employees registered"
            description="Add employees to manage departments, attendance, leave approvals, and administrator-restricted payroll."
            actionLabel={managerOrAdmin ? 'Add first employee' : undefined}
            onAction={managerOrAdmin ? () => setEmpModal(true) : undefined}
          />
        ) : (
          <TableShell>
            <table className="w-full text-sm">
              <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
                <tr>
                  <th className="text-left px-4 py-2.5">Employee</th>
                  <th className="text-left px-4 py-2.5">Department</th>
                  <th className="text-left px-4 py-2.5">Position</th>
                  <th className="text-left px-4 py-2.5">Hire Date</th>
                  <th className="text-left px-4 py-2.5">Status</th>
                  {admin && <th className="text-right px-4 py-2.5">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EEE9]">
                {data.employees.map((e) => (
                  <tr key={e.id} className="hover:bg-[#FAF9F7]">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#141416]">{e.fullName}</div>
                      {e.workEmail && <div className="text-xs text-zinc-500">{e.workEmail}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-zinc-700">{e.department}</td>
                    <td className="px-4 py-2.5 text-zinc-700">{e.position}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-zinc-600">{e.hireDate}</td>
                    <td className="px-4 py-2.5"><StatusText status={e.status} /></td>
                    {admin && (
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void openPrivateRecord(e)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-800 px-2 py-1 cursor-pointer"
                        >
                          <Lock className="w-3 h-3" />
                          PII / Salary
                        </button>
                        <ConfirmButton
                          label="Delete"
                          onConfirm={async () => {
                            await deleteOrgRecord(orgId, 'employees', e.id, { module: 'employees', auditSummary: `Deleted employee ${e.fullName}` });
                            notify('Employee removed.');
                            await refreshWorkspace();
                          }}
                        />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableShell>
        )
      )}

      {/* Departments */}
      {tab === 'departments' && (
        data.departments.length === 0 ? (
          <EmptyState
            title="No departments configured"
            description="Organize your workforce and allocate department budgets."
            actionLabel={managerOrAdmin ? 'Create department' : undefined}
            onAction={managerOrAdmin ? () => setDeptModal(true) : undefined}
          />
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {data.departments.map((d) => (
              <div key={d.id} className="bg-white border border-[#E6E3DC] rounded-lg p-5">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-[#141416]">{d.name}</h3>
                    <p className="text-xs text-zinc-500 mt-0.5">{d.headName ? `Lead: ${d.headName}` : 'No lead assigned'}</p>
                  </div>
                  <span className="font-mono text-xs text-[#141416] tabular-nums">{formatCurrencyExact(d.budget, currency)}</span>
                </div>
                {d.description && <p className="mt-3 text-xs text-zinc-600">{d.description}</p>}
              </div>
            ))}
          </div>
        )
      )}

      {/* Attendance */}
      {tab === 'attendance' && (
        data.attendance.length === 0 ? (
          <EmptyState title="No attendance records" description="Log daily attendance, remote work, and hours worked." actionLabel={writable ? 'Log attendance' : undefined} onAction={writable ? () => setAttModal(true) : undefined} />
        ) : (
          <TableShell>
            <table className="w-full text-sm">
              <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
                <tr>
                  <th className="text-left px-4 py-2.5">Date</th>
                  <th className="text-left px-4 py-2.5">Employee</th>
                  <th className="text-left px-4 py-2.5">Status</th>
                  <th className="text-right px-4 py-2.5">Hours</th>
                  <th className="text-left px-4 py-2.5">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EEE9]">
                {data.attendance.map((a) => (
                  <tr key={a.id} className="hover:bg-[#FAF9F7]">
                    <td className="px-4 py-2.5 font-mono text-xs text-zinc-600">{a.date}</td>
                    <td className="px-4 py-2.5 font-medium text-[#141416]">{a.employeeName}</td>
                    <td className="px-4 py-2.5"><StatusText status={a.status} /></td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{a.hoursWorked}h</td>
                    <td className="px-4 py-2.5 text-xs text-zinc-500">{a.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableShell>
        )
      )}

      {/* Leave Requests */}
      {tab === 'leave' && (
        data.leaveRequests.length === 0 ? (
          <EmptyState title="No leave requests" description="Employees can submit leave requests and managers can approve or reject them here." actionLabel="Request leave" onAction={() => setLeaveModal(true)} />
        ) : (
          <TableShell>
            <table className="w-full text-sm">
              <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
                <tr>
                  <th className="text-left px-4 py-2.5">Employee</th>
                  <th className="text-left px-4 py-2.5">Type</th>
                  <th className="text-left px-4 py-2.5">Dates</th>
                  <th className="text-right px-4 py-2.5">Days</th>
                  <th className="text-left px-4 py-2.5">Status</th>
                  {managerOrAdmin && <th className="text-right px-4 py-2.5">Decision</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EEE9]">
                {data.leaveRequests.map((lv) => (
                  <tr key={lv.id} className="hover:bg-[#FAF9F7]">
                    <td className="px-4 py-2.5 font-medium text-[#141416]">
                      {lv.employeeName}
                      {lv.reason && <div className="text-xs font-normal text-zinc-500">{lv.reason}</div>}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-zinc-700">{lv.leaveType}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-zinc-600">{lv.startDate} → {lv.endDate}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{lv.days}</td>
                    <td className="px-4 py-2.5"><StatusText status={lv.status} /></td>
                    {managerOrAdmin && (
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {lv.status === 'pending' ? (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                await updateOrgRecord(orgId, 'leaveRequests', lv.id, { status: 'approved', reviewedBy: member?.displayName || 'Manager' }, { module: 'employees', auditSummary: `Approved leave for ${lv.employeeName}` });
                                notify('Leave approved.');
                                await refreshWorkspace();
                              }}
                              className="text-xs font-medium text-emerald-700 hover:underline px-2 py-1 cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await updateOrgRecord(orgId, 'leaveRequests', lv.id, { status: 'rejected', reviewedBy: member?.displayName || 'Manager' }, { module: 'employees', auditSummary: `Rejected leave for ${lv.employeeName}` });
                                notify('Leave rejected.');
                                await refreshWorkspace();
                              }}
                              className="text-xs font-medium text-red-700 hover:underline px-2 py-1 cursor-pointer"
                            >
                              Reject
                            </button>
                          </>
                        ) : (
                          <span className="text-xs text-zinc-400">{lv.reviewedBy || 'Reviewed'}</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableShell>
        )
      )}

      {/* Performance Reviews */}
      {tab === 'reviews' && managerOrAdmin && (
        data.performanceReviews.length === 0 ? (
          <EmptyState title="No performance reviews" description="Document employee review periods, ratings, and next-quarter goals." actionLabel="Add review" onAction={() => setRevModal(true)} />
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {data.performanceReviews.map((rv) => (
              <div key={rv.id} className="bg-white border border-[#E6E3DC] rounded-lg p-5">
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#141416]">{rv.employeeName}</h3>
                    <p className="text-xs text-zinc-500">{rv.period} · Reviewer: {rv.reviewerName || 'Manager'}</p>
                  </div>
                  <span className="font-mono text-sm font-semibold text-amber-700">{rv.rating} / 5</span>
                </div>
                <p className="text-xs text-zinc-700 leading-relaxed">{rv.summary}</p>
                {rv.goals && <p className="mt-2 text-xs text-zinc-500">Goals: {rv.goals}</p>}
              </div>
            ))}
          </div>
        )
      )}

      {/* Payroll Runs (Admin Only) */}
      {tab === 'payroll' && admin && (
        data.payrollRuns.length === 0 ? (
          <EmptyState title="No payroll records" description="Confidential payroll records are strictly isolated and visible only to organization Administrators." actionLabel="Add payroll entry" onAction={() => setPayModal(true)} />
        ) : (
          <TableShell>
            <table className="w-full text-sm">
              <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
                <tr>
                  <th className="text-left px-4 py-2.5">Period</th>
                  <th className="text-left px-4 py-2.5">Employee</th>
                  <th className="text-left px-4 py-2.5">Pay Date</th>
                  <th className="text-right px-4 py-2.5">Gross</th>
                  <th className="text-right px-4 py-2.5">Deductions</th>
                  <th className="text-right px-4 py-2.5">Net Pay</th>
                  <th className="text-left px-4 py-2.5">Status</th>
                  <th className="text-right px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EEE9]">
                {data.payrollRuns.map((pr) => (
                  <tr key={pr.id} className="hover:bg-[#FAF9F7]">
                    <td className="px-4 py-2.5 font-mono text-xs text-zinc-700">{pr.period}</td>
                    <td className="px-4 py-2.5 font-medium text-[#141416]">{pr.employeeName}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-zinc-600">{pr.payDate}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatCurrencyExact(pr.grossPay, currency)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-600">{formatCurrencyExact(pr.deductions, currency)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-[#141416]">{formatCurrencyExact(pr.netPay, currency)}</td>
                    <td className="px-4 py-2.5"><StatusText status={pr.status} /></td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {pr.status !== 'paid' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await updateOrgRecord(orgId, 'payrollRuns', pr.id, { status: 'paid' }, { module: 'employees', auditSummary: `Marked payroll paid for ${pr.employeeName}` });
                            notify('Payroll marked as paid.');
                            await refreshWorkspace();
                          }}
                          className="text-xs font-medium text-amber-700 hover:underline px-2 py-1 cursor-pointer"
                        >
                          Mark paid
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableShell>
        )
      )}

      {/* Modals */}
      <Modal open={empModal} onClose={() => setEmpModal(false)} title="Register employee">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await createOrgRecord(orgId, 'employees', { ...empForm }, { idPrefix: 'emp', module: 'employees', auditSummary: `Registered employee ${empForm.fullName}` });
              setEmpModal(false);
              setEmpForm({ fullName: '', department: '', position: '', status: 'active', hireDate: new Date().toISOString().slice(0, 10), managerName: '', workEmail: '' });
              notify('Employee registered.');
              await refreshWorkspace();
            } catch (err) {
              notify(getFriendlyError(err), 'error');
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-4"
        >
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Full name" htmlFor="e-name" required><input id="e-name" required maxLength={120} value={empForm.fullName} onChange={(e) => setEmpForm({ ...empForm, fullName: e.target.value })} className={inputClass} /></Field>
            <Field label="Work email" htmlFor="e-email"><input id="e-email" type="email" maxLength={200} value={empForm.workEmail} onChange={(e) => setEmpForm({ ...empForm, workEmail: e.target.value })} className={inputClass} /></Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Department" htmlFor="e-dept" required>
              <input id="e-dept" required maxLength={80} list="dept-list" value={empForm.department} onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })} className={inputClass} />
              <datalist id="dept-list">{data.departments.map((d) => <option key={d.id} value={d.name} />)}</datalist>
            </Field>
            <Field label="Position" htmlFor="e-pos" required><input id="e-pos" required maxLength={100} value={empForm.position} onChange={(e) => setEmpForm({ ...empForm, position: e.target.value })} className={inputClass} /></Field>
          </div>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Hire date" htmlFor="e-hire" required><input id="e-hire" type="date" required value={empForm.hireDate} onChange={(e) => setEmpForm({ ...empForm, hireDate: e.target.value })} className={inputClass} /></Field>
            <Field label="Manager" htmlFor="e-mgr"><input id="e-mgr" maxLength={120} value={empForm.managerName} onChange={(e) => setEmpForm({ ...empForm, managerName: e.target.value })} className={inputClass} /></Field>
            <Field label="Status" htmlFor="e-stat">
              <select id="e-stat" value={empForm.status} onChange={(e) => setEmpForm({ ...empForm, status: e.target.value as Employee['status'] })} className={inputClass}>
                <option value="active">Active</option><option value="on_leave">On leave</option><option value="terminated">Terminated</option>
              </select>
            </Field>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEmpModal(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Add employee'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(privEmp)} onClose={() => setPrivEmp(null)} title={`Confidential PII & Compensation — ${privEmp?.fullName || ''}`} subtitle="Stored in an isolated Administrator-only subcollection">
        <form onSubmit={savePrivate} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label={`Base salary (${currency})`} htmlFor="pr-sal" required>
              <input id="pr-sal" type="number" required min="0" step="0.01" value={privForm.baseSalary} onChange={(e) => setPrivForm({ ...privForm, baseSalary: Number(e.target.value) || 0 })} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Pay frequency" htmlFor="pr-freq">
              <select id="pr-freq" value={privForm.payFrequency} onChange={(e) => setPrivForm({ ...privForm, payFrequency: e.target.value as EmployeePrivate['payFrequency'] })} className={inputClass}>
                <option value="monthly">Monthly</option><option value="biweekly">Biweekly</option><option value="weekly">Weekly</option><option value="annual">Annual</option>
              </select>
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Personal email" htmlFor="pr-em"><input id="pr-em" type="email" maxLength={200} value={privForm.personalEmail || ''} onChange={(e) => setPrivForm({ ...privForm, personalEmail: e.target.value })} className={inputClass} /></Field>
            <Field label="Phone" htmlFor="pr-ph"><input id="pr-ph" maxLength={40} value={privForm.phone || ''} onChange={(e) => setPrivForm({ ...privForm, phone: e.target.value })} className={inputClass} /></Field>
          </div>
          <Field label="Address" htmlFor="pr-addr"><input id="pr-addr" maxLength={240} value={privForm.address || ''} onChange={(e) => setPrivForm({ ...privForm, address: e.target.value })} className={inputClass} /></Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Bank reference" htmlFor="pr-bank"><input id="pr-bank" maxLength={80} value={privForm.bankReference || ''} onChange={(e) => setPrivForm({ ...privForm, bankReference: e.target.value })} className={inputClass} /></Field>
            <Field label="Tax ID (last 4)" htmlFor="pr-tax"><input id="pr-tax" maxLength={8} value={privForm.taxIdLast4 || ''} onChange={(e) => setPrivForm({ ...privForm, taxIdLast4: e.target.value })} className={`${inputClass} font-mono`} /></Field>
          </div>
          <Field label="Emergency contact" htmlFor="pr-emerg"><input id="pr-emerg" maxLength={140} value={privForm.emergencyContact || ''} onChange={(e) => setPrivForm({ ...privForm, emergencyContact: e.target.value })} className={inputClass} /></Field>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPrivEmp(null)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save confidential record'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={deptModal} onClose={() => setDeptModal(false)} title="Create department">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await createOrgRecord(orgId, 'departments', { name: deptForm.name.trim(), headName: deptForm.headName.trim(), budget: round2(Number(deptForm.budget) || 0), description: deptForm.description.trim() }, { idPrefix: 'dept', module: 'employees', auditSummary: `Created department ${deptForm.name}` });
              setDeptModal(false);
              setDeptForm({ name: '', headName: '', budget: '', description: '' });
              notify('Department created.');
              await refreshWorkspace();
            } catch (err) {
              notify(getFriendlyError(err), 'error');
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-4"
        >
          <Field label="Department name" htmlFor="d-name" required><input id="d-name" required maxLength={80} value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} className={inputClass} /></Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Department head" htmlFor="d-head"><input id="d-head" maxLength={120} value={deptForm.headName} onChange={(e) => setDeptForm({ ...deptForm, headName: e.target.value })} className={inputClass} /></Field>
            <Field label={`Budget (${currency})`} htmlFor="d-bgt"><input id="d-bgt" type="number" min="0" step="0.01" value={deptForm.budget} onChange={(e) => setDeptForm({ ...deptForm, budget: e.target.value })} className={`${inputClass} font-mono`} /></Field>
          </div>
          <Field label="Description" htmlFor="d-desc"><textarea id="d-desc" rows={2} maxLength={300} value={deptForm.description} onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })} className={textareaClass} /></Field>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDeptModal(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>Create</Button>
          </div>
        </form>
      </Modal>

      <Modal open={attModal} onClose={() => setAttModal(false)} title="Log attendance">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const emp = data.employees.find((x) => x.id === attForm.employeeId);
            if (!emp) { notify('Select an employee.', 'error'); return; }
            setBusy(true);
            try {
              await createOrgRecord(orgId, 'attendance', { employeeId: emp.id, employeeName: emp.fullName, date: attForm.date, status: attForm.status, hoursWorked: Math.min(24, Math.max(0, Number(attForm.hoursWorked) || 0)), note: attForm.note.trim() }, { idPrefix: 'att', module: 'employees', auditSummary: `Logged attendance for ${emp.fullName}`, includeUpdatedAt: false });
              setAttModal(false);
              notify('Attendance logged.');
              await refreshWorkspace();
            } catch (err) {
              notify(getFriendlyError(err), 'error');
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-4"
        >
          <Field label="Employee" htmlFor="at-emp" required>
            <select id="at-emp" required value={attForm.employeeId} onChange={(e) => setAttForm({ ...attForm, employeeId: e.target.value })} className={inputClass}>
              <option value="">Select employee...</option>
              {data.employees.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
            </select>
          </Field>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Date" htmlFor="at-date" required><input id="at-date" type="date" required value={attForm.date} onChange={(e) => setAttForm({ ...attForm, date: e.target.value })} className={inputClass} /></Field>
            <Field label="Status" htmlFor="at-stat"><select id="at-stat" value={attForm.status} onChange={(e) => setAttForm({ ...attForm, status: e.target.value as AttendanceRecord['status'] })} className={inputClass}><option value="present">Present</option><option value="remote">Remote</option><option value="late">Late</option><option value="absent">Absent</option></select></Field>
            <Field label="Hours" htmlFor="at-hrs"><input id="at-hrs" type="number" min="0" max="24" step="0.5" value={attForm.hoursWorked} onChange={(e) => setAttForm({ ...attForm, hoursWorked: e.target.value })} className={`${inputClass} font-mono`} /></Field>
          </div>
          <Field label="Note" htmlFor="at-note"><input id="at-note" maxLength={200} value={attForm.note} onChange={(e) => setAttForm({ ...attForm, note: e.target.value })} className={inputClass} /></Field>
          <div className="pt-2 flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setAttModal(false)}>Cancel</Button><Button type="submit" disabled={busy}>Log entry</Button></div>
        </form>
      </Modal>

      <Modal open={leaveModal} onClose={() => setLeaveModal(false)} title="Submit leave request">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const emp = data.employees.find((x) => x.id === leaveForm.employeeId);
            if (!emp) { notify('Select an employee.', 'error'); return; }
            setBusy(true);
            try {
              await createOrgRecord(orgId, 'leaveRequests', { employeeId: emp.id, employeeName: emp.fullName, leaveType: leaveForm.leaveType, startDate: leaveForm.startDate, endDate: leaveForm.endDate, days: Math.max(0.5, Number(leaveForm.days) || 1), status: 'pending', reason: leaveForm.reason.trim() }, { idPrefix: 'lv', module: 'employees', auditSummary: `Submitted leave request for ${emp.fullName}` });
              setLeaveModal(false);
              notify('Leave request submitted.');
              await refreshWorkspace();
            } catch (err) {
              notify(getFriendlyError(err), 'error');
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-4"
        >
          <Field label="Employee" htmlFor="lv-emp" required>
            <select id="lv-emp" required value={leaveForm.employeeId} onChange={(e) => setLeaveForm({ ...leaveForm, employeeId: e.target.value })} className={inputClass}>
              <option value="">Select employee...</option>
              {data.employees.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
            </select>
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Leave type" htmlFor="lv-type"><select id="lv-type" value={leaveForm.leaveType} onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value as LeaveRequest['leaveType'] })} className={inputClass}><option value="annual">Annual</option><option value="sick">Sick</option><option value="personal">Personal</option><option value="unpaid">Unpaid</option></select></Field>
            <Field label="Days" htmlFor="lv-days"><input id="lv-days" type="number" min="0.5" max="365" step="0.5" value={leaveForm.days} onChange={(e) => setLeaveForm({ ...leaveForm, days: e.target.value })} className={`${inputClass} font-mono`} /></Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Start date" htmlFor="lv-st" required><input id="lv-st" type="date" required value={leaveForm.startDate} onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value })} className={inputClass} /></Field>
            <Field label="End date" htmlFor="lv-en" required><input id="lv-en" type="date" required value={leaveForm.endDate} onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })} className={inputClass} /></Field>
          </div>
          <Field label="Reason" htmlFor="lv-rs"><textarea id="lv-rs" rows={2} maxLength={400} value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} className={textareaClass} /></Field>
          <div className="pt-2 flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setLeaveModal(false)}>Cancel</Button><Button type="submit" disabled={busy}>Submit request</Button></div>
        </form>
      </Modal>

      <Modal open={payModal} onClose={() => setPayModal(false)} title="Create payroll record">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const emp = data.employees.find((x) => x.id === payForm.employeeId);
            if (!emp) { notify('Select an employee.', 'error'); return; }
            const grossPay = round2(Number(payForm.grossPay) || 0);
            const deductions = round2(Number(payForm.deductions) || 0);
            const netPay = round2(Math.max(0, grossPay - deductions));
            setBusy(true);
            try {
              await createOrgRecord(orgId, 'payrollRuns', { period: payForm.period.trim(), payDate: payForm.payDate, employeeId: emp.id, employeeName: emp.fullName, grossPay, deductions, netPay, status: payForm.status }, { idPrefix: 'pay', module: 'employees', auditSummary: `Created payroll record for ${emp.fullName} (${payForm.period})` });
              setPayModal(false);
              notify('Payroll record saved.');
              await refreshWorkspace();
            } catch (err) {
              notify(getFriendlyError(err), 'error');
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-4"
        >
          <Field label="Employee" htmlFor="py-emp" required>
            <select id="py-emp" required value={payForm.employeeId} onChange={(e) => setPayForm({ ...payForm, employeeId: e.target.value })} className={inputClass}>
              <option value="">Select employee...</option>
              {data.employees.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
            </select>
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Period (e.g. 2026-12)" htmlFor="py-per" required><input id="py-per" required maxLength={40} value={payForm.period} onChange={(e) => setPayForm({ ...payForm, period: e.target.value })} className={`${inputClass} font-mono`} /></Field>
            <Field label="Pay date" htmlFor="py-dt" required><input id="py-dt" type="date" required value={payForm.payDate} onChange={(e) => setPayForm({ ...payForm, payDate: e.target.value })} className={inputClass} /></Field>
          </div>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label={`Gross (${currency})`} htmlFor="py-gr" required><input id="py-gr" type="number" required min="0" step="0.01" value={payForm.grossPay} onChange={(e) => setPayForm({ ...payForm, grossPay: e.target.value })} className={`${inputClass} font-mono`} /></Field>
            <Field label={`Deductions (${currency})`} htmlFor="py-ded"><input id="py-ded" type="number" min="0" step="0.01" value={payForm.deductions} onChange={(e) => setPayForm({ ...payForm, deductions: e.target.value })} className={`${inputClass} font-mono`} /></Field>
            <Field label="Status" htmlFor="py-st"><select id="py-st" value={payForm.status} onChange={(e) => setPayForm({ ...payForm, status: e.target.value as PayrollRun['status'] })} className={inputClass}><option value="draft">Draft</option><option value="approved">Approved</option><option value="paid">Paid</option></select></Field>
          </div>
          <div className="pt-2 flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setPayModal(false)}>Cancel</Button><Button type="submit" disabled={busy}>Save payroll</Button></div>
        </form>
      </Modal>

      <Modal open={revModal} onClose={() => setRevModal(false)} title="Add performance review">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const emp = data.employees.find((x) => x.id === revForm.employeeId);
            if (!emp) { notify('Select an employee.', 'error'); return; }
            setBusy(true);
            try {
              await createOrgRecord(orgId, 'performanceReviews', { employeeId: emp.id, employeeName: emp.fullName, period: revForm.period.trim(), rating: Math.max(0, Math.min(5, Number(revForm.rating) || 0)), summary: revForm.summary.trim(), goals: revForm.goals.trim(), reviewerName: member?.displayName || 'Manager' }, { idPrefix: 'rev', module: 'employees', auditSummary: `Added performance review for ${emp.fullName}`, includeUpdatedAt: false });
              setRevModal(false);
              notify('Performance review saved.');
              await refreshWorkspace();
            } catch (err) {
              notify(getFriendlyError(err), 'error');
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-4"
        >
          <Field label="Employee" htmlFor="rv-emp" required>
            <select id="rv-emp" required value={revForm.employeeId} onChange={(e) => setRevForm({ ...revForm, employeeId: e.target.value })} className={inputClass}>
              <option value="">Select employee...</option>
              {data.employees.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
            </select>
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Review period" htmlFor="rv-per" required><input id="rv-per" required maxLength={40} placeholder="e.g., 2026 Q4" value={revForm.period} onChange={(e) => setRevForm({ ...revForm, period: e.target.value })} className={inputClass} /></Field>
            <Field label="Rating (0–5)" htmlFor="rv-rat" required><input id="rv-rat" type="number" required min="0" max="5" step="0.1" value={revForm.rating} onChange={(e) => setRevForm({ ...revForm, rating: e.target.value })} className={`${inputClass} font-mono`} /></Field>
          </div>
          <Field label="Summary" htmlFor="rv-sum" required><textarea id="rv-sum" required rows={3} maxLength={600} value={revForm.summary} onChange={(e) => setRevForm({ ...revForm, summary: e.target.value })} className={textareaClass} /></Field>
          <Field label="Goals" htmlFor="rv-gl"><textarea id="rv-gl" rows={2} maxLength={600} value={revForm.goals} onChange={(e) => setRevForm({ ...revForm, goals: e.target.value })} className={textareaClass} /></Field>
          <div className="pt-2 flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setRevModal(false)}>Cancel</Button><Button type="submit" disabled={busy}>Save review</Button></div>
        </form>
      </Modal>
    </div>
  );
}

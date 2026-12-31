import React, { useState } from 'react';
import { Building2, LogOut } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { CURRENCIES, INDUSTRIES } from '../lib/permissions';
import { Button, Field, inputClass, ThemeToggle, useToast } from './ui';

export function OnboardingPage() {
  const { user, createOrg, signOut } = useWorkspace();
  const { notify } = useToast();
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState(INDUSTRIES[0]);
  const [currency, setCurrency] = useState('USD');
  const [fiscalYearStart, setFiscalYearStart] = useState(1);
  const [taxRate, setTaxRate] = useState('0');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setLocalError('Please enter your organization name.');
      return;
    }
    setLocalError(null);
    setSubmitting(true);
    try {
      await createOrg({
        name: name.trim(),
        industry,
        currency,
        fiscalYearStart,
        taxRate: Number(taxRate) || 0,
      });
      notify('Organization workspace created.');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to create organization.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-app text-ink flex flex-col">
      <header className="h-16 bg-surface border-b border-line px-4 sm:px-6 flex items-center justify-between gap-4">
        <span className="flex items-center gap-2 font-display text-[15px] font-semibold tracking-tight text-ink">
          <span className="w-2.5 h-2.5 rounded-[2px] bg-accent shrink-0" aria-hidden="true" />
          Meridian BMS
        </span>
        <div className="flex items-center gap-3">
          <ThemeToggle compact />
          <span className="text-xs text-ink-secondary hidden sm:inline">{user?.email}</span>
          <Button variant="ghost" size="sm" onClick={() => void signOut()}>
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </Button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-xl bg-surface border border-line rounded-xl p-6 sm:p-8 shadow-token-card">
          <div className="flex items-center gap-3 mb-2">
            <Building2 className="w-5 h-5 text-accent" />
            <h1 className="font-display text-xl font-semibold text-ink">Set up your organization</h1>
          </div>
          <p className="text-sm text-ink-secondary mb-6 leading-relaxed">
            Your workspace starts completely empty—no sample or invented records are inserted. You will be assigned the Administrator role.
          </p>

          {localError && (
            <div className="mb-5 px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-md">
              {localError}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <Field label="Organization name" htmlFor="org-name" required>
              <input
                id="org-name"
                type="text"
                required
                maxLength={140}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Northbridge Industrial Group"
                className={inputClass}
              />
            </Field>

            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Industry" htmlFor="org-industry" required>
                <select
                  id="org-industry"
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value)}
                  className={inputClass}
                >
                  {INDUSTRIES.map((ind) => (
                    <option key={ind} value={ind}>
                      {ind}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Reporting currency" htmlFor="org-currency" required>
                <select
                  id="org-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className={inputClass}
                >
                  {CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Fiscal year starts" htmlFor="org-fiscal">
                <select
                  id="org-fiscal"
                  value={fiscalYearStart}
                  onChange={(e) => setFiscalYearStart(Number(e.target.value))}
                  className={inputClass}
                >
                  {['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map(
                    (m, idx) => (
                      <option key={m} value={idx + 1}>
                        {m}
                      </option>
                    ),
                  )}
                </select>
              </Field>

              <Field label="Default tax rate (%)" htmlFor="org-tax">
                <input
                  id="org-tax"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={taxRate}
                  onChange={(e) => setTaxRate(e.target.value)}
                  className={`${inputClass} font-mono tabular-nums`}
                />
              </Field>
            </div>

            <div className="pt-4 flex justify-end">
              <Button type="submit" variant="primary" disabled={submitting}>
                {submitting ? 'Creating workspace...' : 'Create workspace'}
              </Button>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
}

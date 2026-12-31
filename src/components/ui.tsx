import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Info,
  MinusCircle,
  Monitor,
  Moon,
  Sun,
  X,
  XCircle,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import type { ThemeMode } from '../lib/theme';

// ---------- Toast System ----------
type ToastKind = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

const ToastContext = createContext<{ notify: (message: string, kind?: ToastKind) => void }>({
  notify: () => {},
});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const notify = useCallback((message: string, kind: ToastKind = 'success') => {
    const id = nextId.current++;
    setToasts((prev) => [...prev.slice(-3), { id, kind, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none no-print px-4 sm:px-0"
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className="pointer-events-auto flex items-start gap-2.5 px-4 py-3 bg-elevated text-ink border border-line-strong rounded-lg shadow-token-popover text-sm animate-view-in"
          >
            {t.kind === 'success' && <CheckCircle2 className="w-4 h-4 text-status-success shrink-0 mt-0.5" />}
            {t.kind === 'error' && <AlertCircle className="w-4 h-4 text-status-danger shrink-0 mt-0.5" />}
            {t.kind === 'info' && <Info className="w-4 h-4 text-accent shrink-0 mt-0.5" />}
            <span className="flex-1 leading-snug text-[13px]">{t.message}</span>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
              aria-label="Dismiss notification"
              className="text-ink-muted hover:text-ink cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

// ---------- Theme Toggle ----------
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { prefs, resolvedTheme, setThemeMode } = useTheme();

  if (compact) {
    const nextMode: ThemeMode = resolvedTheme === 'light' ? 'dark' : 'light';
    return (
      <button
        type="button"
        onClick={() => setThemeMode(nextMode)}
        aria-label={`Switch to ${nextMode} theme`}
        title={`Switch to ${nextMode} theme`}
        className="inline-flex items-center justify-center h-8 w-8 text-ink-secondary bg-surface border border-line rounded-md hover:bg-secondary hover:text-ink transition-colors shrink-0 cursor-pointer"
      >
        {resolvedTheme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
      </button>
    );
  }

  const options: { id: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'light', label: 'Light', icon: Sun },
    { id: 'dark', label: 'Dark', icon: Moon },
    { id: 'system', label: 'System', icon: Monitor },
  ];

  return (
    <div
      className="inline-flex items-center p-0.5 bg-secondary border border-line rounded-md shrink-0"
      role="group"
      aria-label="Theme mode"
    >
      {options.map(({ id, label, icon: Icon }) => {
        const active = prefs.theme === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => setThemeMode(id)}
            aria-pressed={active}
            aria-label={`${label} theme`}
            title={`${label} theme`}
            className={`inline-flex items-center justify-center h-7 w-7 rounded-[5px] transition-colors cursor-pointer ${
              active
                ? 'bg-surface text-ink shadow-xs border border-line'
                : 'text-ink-muted hover:text-ink border border-transparent'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
          </button>
        );
      })}
    </div>
  );
}

// ---------- Form Controls ----------
export function Field({
  label,
  htmlFor,
  required,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-xs font-medium text-ink-secondary">
        {label}
        {required && <span className="text-accent ml-0.5">*</span>}
      </label>
      {children}
      {hint && <p className="text-xs text-ink-muted">{hint}</p>}
    </div>
  );
}

export const inputClass =
  'w-full h-9 px-3 text-[13px] text-ink bg-surface border border-line-strong rounded-md placeholder:text-ink-muted focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 disabled:bg-secondary disabled:text-ink-muted transition-colors';

export const textareaClass =
  'w-full px-3 py-2 text-[13px] text-ink bg-surface border border-line-strong rounded-md placeholder:text-ink-muted focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 disabled:bg-secondary transition-colors resize-y';

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'dark' | 'danger' | 'ghost';
  size?: 'sm' | 'md';
}) {
  const variants = {
    primary: 'bg-accent text-accent-fg hover:bg-accent-hover border border-transparent shadow-xs',
    dark: 'bg-ink text-surface hover:opacity-90 border border-transparent shadow-xs',
    secondary: 'bg-surface text-ink hover:bg-secondary border border-line-strong',
    danger: 'bg-status-danger text-white hover:opacity-90 border border-transparent',
    ghost: 'bg-transparent text-ink-secondary hover:text-ink hover:bg-secondary border border-transparent',
  };
  const sizes = {
    sm: 'h-8 px-3 text-xs gap-1.5',
    md: 'h-9 px-4 text-[13px] gap-2',
  };
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center font-medium rounded-md whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${variants[variant]} ${sizes[size]} ${className}`}
    >
      {children}
    </button>
  );
}

// ---------- Structural Components ----------
export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5 border-b border-line mb-6">
      <div className="min-w-0">
        <h1 className="font-display text-[26px] sm:text-[28px] font-semibold tracking-[-0.025em] text-ink leading-[1.2]">
          {title}
        </h1>
        {subtitle && <p className="text-[13.5px] text-ink-secondary mt-1.5 leading-relaxed">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">{actions}</div>}
    </div>
  );
}

export function StatMetric({
  label,
  value,
  meta,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  meta?: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger';
}) {
  const metaColor =
    tone === 'positive'
      ? 'text-status-success'
      : tone === 'warning'
        ? 'text-status-warning'
        : tone === 'danger'
          ? 'text-status-danger'
          : 'text-ink-secondary';
  return (
    <div
      className="bg-surface border border-line rounded-lg hover:border-line-strong transition-colors"
      style={{ padding: 'var(--density-card-py) var(--density-card-px)' }}
    >
      <p className="text-[12px] font-medium text-ink-secondary tracking-[-0.005em]">{label}</p>
      <p className="mt-2 font-display text-[24px] font-semibold text-ink tabular-nums tracking-[-0.025em] truncate">
        {value}
      </p>
      {meta && <p className={`mt-1 text-[12px] ${metaColor}`}>{meta}</p>}
    </div>
  );
}

export function StatusText({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  const label = status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  if (
    [
      'active',
      'paid',
      'successful',
      'processed',
      'cleared',
      'completed',
      'received',
      'approved',
      'won',
      'present',
      'remote',
      'done',
      'posted',
      'ok',
    ].includes(normalized)
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] text-[11.5px] font-medium whitespace-nowrap bg-status-success-bg text-status-success">
        <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
        {label}
      </span>
    );
  }
  if (
    [
      'pending',
      'trialing',
      'payment_pending',
      'past_due',
      'paused',
      'pending_review',
      'initiated',
      'partial',
      'ordered',
      'sent',
      'draft',
      'in_progress',
      'review',
      'on_hold',
      'late',
      'high',
      'proposal',
      'negotiation',
      'qualified',
      'on_leave',
      'needs_review',
    ].includes(normalized)
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] text-[11.5px] font-medium whitespace-nowrap bg-status-warning-bg text-status-warning">
        <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
        {label}
      </span>
    );
  }
  if (
    [
      'overdue',
      'cancelled',
      'canceled',
      'expired',
      'failed',
      'refunded',
      'rejected',
      'terminated',
      'void',
      'lost',
      'absent',
      'urgent',
      'suspended',
      'inactive',
      'reversed',
      'error',
    ].includes(normalized)
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] text-[11.5px] font-medium whitespace-nowrap bg-status-danger-bg text-status-danger">
        <XCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] text-[11.5px] font-medium whitespace-nowrap bg-secondary text-ink-secondary">
      <MinusCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
      {label}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="bg-surface border border-line rounded-lg px-6 py-14 text-center">
      <h3 className="font-display text-[16px] font-semibold text-ink">{title}</h3>
      <p className="text-[13.5px] text-ink-secondary mt-1.5 max-w-md mx-auto leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <div className="mt-5">
          <Button variant="primary" onClick={onAction}>
            {actionLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'max-w-xl',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4 backdrop-blur-[2px]"
      style={{ backgroundColor: 'var(--bg-overlay)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${maxWidth} max-h-[90vh] flex flex-col bg-elevated border border-line rounded-xl shadow-token-popover overflow-hidden animate-view-in`}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-line bg-secondary/60">
          <div>
            <h2 id="modal-title" className="font-display text-[16px] font-semibold text-ink">
              {title}
            </h2>
            {subtitle && <p className="text-xs text-ink-secondary mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-1 text-ink-muted hover:text-ink rounded-md hover:bg-secondary cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-6 py-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

export function TabBar<T extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: { id: T; label: string; count?: number }[];
  active: T;
  onChange: (id: T) => void;
}) {
  return (
    <div
      className="inline-flex items-center gap-1 p-1 bg-secondary border border-line rounded-lg overflow-x-auto max-w-full no-print"
      role="tablist"
    >
      {tabs.map((tab) => {
        const isActive = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              isActive
                ? 'bg-surface text-ink shadow-xs border border-line'
                : 'text-ink-secondary hover:text-ink border border-transparent'
            }`}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span className={`ml-1.5 font-mono tabular-nums text-[11px] ${isActive ? 'text-accent' : 'text-ink-muted'}`}>
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function TableShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-surface border border-line rounded-lg overflow-hidden">
      <div className="overflow-x-auto">{children}</div>
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="bg-surface border border-line rounded-lg divide-y divide-line">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-11 px-4 flex items-center gap-4 animate-pulse">
          <div className="h-3 bg-secondary rounded w-1/4" />
          <div className="h-3 bg-secondary/70 rounded w-1/3" />
          <div className="h-3 bg-secondary/70 rounded w-1/6 ml-auto" />
        </div>
      ))}
    </div>
  );
}

export function ConfirmButton({
  label,
  confirmLabel = 'Confirm',
  onConfirm,
  ariaLabel,
}: {
  label: string;
  confirmLabel?: string;
  onConfirm: () => void;
  ariaLabel?: string;
}) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), 3500);
    return () => window.clearTimeout(timer);
  }, [armed]);

  return (
    <button
      type="button"
      aria-label={ariaLabel || label}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
      className={`text-xs font-medium px-2 py-1 rounded-md whitespace-nowrap cursor-pointer transition-colors ${
        armed
          ? 'bg-status-danger text-white'
          : 'text-status-danger hover:bg-status-danger-bg'
      }`}
    >
      {armed ? confirmLabel : label}
    </button>
  );
}

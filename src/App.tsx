import { useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider } from './components/ui';
import { WorkspaceProvider, useWorkspace } from './context/WorkspaceContext';
import { SubscriptionProvider } from './context/SubscriptionContext';
import { LandingPage } from './components/LandingPage';
import { OnboardingPage } from './components/OnboardingPage';
import { AppShell } from './components/AppShell';
import { DashboardView } from './modules/DashboardView';
import { FinanceView } from './modules/FinanceView';
import { InventoryView } from './modules/InventoryView';
import { SalesView } from './modules/SalesView';
import { CustomersView } from './modules/CustomersView';
import { EmployeesView } from './modules/EmployeesView';
import { ProcurementView } from './modules/ProcurementView';
import { ProjectsView } from './modules/ProjectsView';
import { DocumentsView } from './modules/DocumentsView';
import { WorkflowsView } from './modules/WorkflowsView';
import { ReportsView } from './modules/ReportsView';
import { AiAssistantView } from './modules/AiAssistantView';
import { IntegrationsView } from './modules/IntegrationsView';
import { SettingsView } from './modules/SettingsView';
import { BillingView } from './modules/BillingView';
import { PlatformAdminView } from './modules/PlatformAdminView';
import type { ModuleKey } from './lib/types';

function WorkspaceRouter() {
  const { authReady, user, organization, loadingData } = useWorkspace();
  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard');

  if (!authReady) {
    return (
      <div className="min-h-screen bg-app flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <span className="w-3 h-3 rounded-[2px] bg-accent animate-pulse" aria-hidden="true" />
          <p className="text-[13px] text-ink-secondary">Loading Meridian BMS...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LandingPage />;
  }

  if (loadingData && !organization) {
    return (
      <div className="min-h-screen bg-app flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <span className="w-3 h-3 rounded-[2px] bg-accent animate-pulse" aria-hidden="true" />
          <p className="text-[13px] text-ink-secondary">Loading your organization workspace...</p>
        </div>
      </div>
    );
  }

  if (!organization) {
    return <OnboardingPage />;
  }

  const renderModule = () => {
    switch (activeModule) {
      case 'finance':
        return <FinanceView />;
      case 'inventory':
        return <InventoryView />;
      case 'sales':
        return <SalesView />;
      case 'customers':
        return <CustomersView />;
      case 'employees':
        return <EmployeesView />;
      case 'procurement':
        return <ProcurementView />;
      case 'projects':
        return <ProjectsView />;
      case 'documents':
        return <DocumentsView />;
      case 'workflows':
        return <WorkflowsView onNavigate={setActiveModule} />;
      case 'reports':
        return <ReportsView />;
      case 'ai':
        return <AiAssistantView onNavigate={setActiveModule} />;
      case 'integrations':
        return <IntegrationsView onNavigate={setActiveModule} />;
      case 'billing':
        return <BillingView />;
      case 'platform_admin':
        return <PlatformAdminView />;
      case 'settings':
        return <SettingsView />;
      case 'dashboard':
      default:
        return <DashboardView onNavigate={setActiveModule} />;
    }
  };

  return (
    <AppShell activeModule={activeModule} onSelectModule={setActiveModule}>
      {renderModule()}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <WorkspaceProvider>
          <SubscriptionProvider>
            <WorkspaceRouter />
          </SubscriptionProvider>
        </WorkspaceProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}

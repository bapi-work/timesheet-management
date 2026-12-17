import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAuthStore } from './store/auth.store';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';
import ChangePasswordPage from './pages/ChangePasswordPage';
import NotFoundPage from './pages/NotFoundPage';
import { SYSTEM_ADMIN_ROLES, ADMIN_ROLES, ANALYTICS_ROLES, MANAGEMENT_ROLES, SENIOR_MANAGER_ROLES, PAYROLL_ROLES, hasRole } from './lib/roles';

// Pages load on first visit, so signing in doesn't download every screen up front
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const TimesheetPage = lazy(() => import('./pages/TimesheetPage'));
const TimesheetListPage = lazy(() => import('./pages/TimesheetListPage'));
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage'));
const ProjectsPage = lazy(() => import('./pages/ProjectsPage'));
const ProjectDetailPage = lazy(() => import('./pages/ProjectDetailPage'));
const ClientsPage = lazy(() => import('./pages/ClientsPage'));
const ClientDetailPage = lazy(() => import('./pages/ClientDetailPage'));
const EmployeesPage = lazy(() => import('./pages/EmployeesPage'));
const EmployeeDetailPage = lazy(() => import('./pages/EmployeeDetailPage'));
const AttendancePage = lazy(() => import('./pages/AttendancePage'));
const LeavePage = lazy(() => import('./pages/LeavePage'));
const ReportsPage = lazy(() => import('./pages/ReportsPage'));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage'));
const PayrollPage = lazy(() => import('./pages/PayrollPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const CalendarPage = lazy(() => import('./pages/CalendarPage'));
const ExpensesPage = lazy(() => import('./pages/ExpensesPage'));
const InvoicesPage = lazy(() => import('./pages/InvoicesPage'));
const BackupPage = lazy(() => import('./pages/BackupPage'));
const TeamsPage = lazy(() => import('./pages/TeamsPage'));
const DepartmentsPage = lazy(() => import('./pages/DepartmentsPage'));

function PrivateRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore(s => s.isAuthenticated);
  const mustChangePassword = useAuthStore(s => s.user?.mustChangePassword);
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (mustChangePassword) return <Navigate to="/change-password" replace />;
  return <>{children}</>;
}

function ChangePasswordRoute() {
  const isAuthenticated = useAuthStore(s => s.isAuthenticated);
  return isAuthenticated ? <ChangePasswordPage /> : <Navigate to="/login" replace />;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const user = useAuthStore(s => s.user);
  if (!user) return <Navigate to="/login" replace />;
  if (!hasRole(user.role, SYSTEM_ADMIN_ROLES)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function HrRoute({ children }: { children: React.ReactNode }) {
  const user = useAuthStore(s => s.user);
  if (!user) return <Navigate to="/login" replace />;
  if (!hasRole(user.role, ADMIN_ROLES)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function ManagerRoute({ children }: { children: React.ReactNode }) {
  const user = useAuthStore(s => s.user);
  if (!user) return <Navigate to="/login" replace />;
  if (!hasRole(user.role, MANAGEMENT_ROLES)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function SeniorManagerRoute({ children }: { children: React.ReactNode }) {
  const user = useAuthStore(s => s.user);
  if (!user) return <Navigate to="/login" replace />;
  if (!hasRole(user.role, SENIOR_MANAGER_ROLES)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function AnalyticsRoute({ children }: { children: React.ReactNode }) {
  const user = useAuthStore(s => s.user);
  if (!user) return <Navigate to="/login" replace />;
  if (!hasRole(user.role, ANALYTICS_ROLES)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function PayrollRoute({ children }: { children: React.ReactNode }) {
  const user = useAuthStore(s => s.user);
  if (!user) return <Navigate to="/login" replace />;
  if (!hasRole(user.role, PAYROLL_ROLES)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function PageLoading() {
  return (
    <div className="flex items-center justify-center py-24" role="status" aria-live="polite">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-600 border-t-transparent" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<PageLoading />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/change-password" element={<ChangePasswordRoute />} />
        <Route path="/" element={<PrivateRoute><Layout /></PrivateRoute>}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="timesheets" element={<TimesheetListPage />} />
          <Route path="timesheets/current" element={<TimesheetPage />} />
          <Route path="timesheets/:id" element={<TimesheetPage />} />
          <Route path="approvals" element={<ManagerRoute><ApprovalsPage /></ManagerRoute>} />
          <Route path="calendar" element={<CalendarPage />} />
          <Route path="projects" element={<ProjectsPage />} />
          <Route path="projects/:id" element={<ProjectDetailPage />} />
          <Route path="clients" element={<SeniorManagerRoute><ClientsPage /></SeniorManagerRoute>} />
          <Route path="clients/:id" element={<SeniorManagerRoute><ClientDetailPage /></SeniorManagerRoute>} />
          <Route path="attendance" element={<HrRoute><AttendancePage /></HrRoute>} />
          <Route path="leave" element={<LeavePage />} />
          <Route path="expenses" element={<ExpensesPage />} />
          <Route path="invoices" element={<SeniorManagerRoute><InvoicesPage /></SeniorManagerRoute>} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="teams" element={<SeniorManagerRoute><TeamsPage /></SeniorManagerRoute>} />
          <Route path="departments" element={<HrRoute><DepartmentsPage /></HrRoute>} />
          <Route path="employees" element={<SeniorManagerRoute><EmployeesPage /></SeniorManagerRoute>} />
          <Route path="employees/:id" element={<SeniorManagerRoute><EmployeeDetailPage /></SeniorManagerRoute>} />
          <Route path="reports" element={<ReportsPage />} />
          <Route path="analytics" element={<AnalyticsRoute><AnalyticsPage /></AnalyticsRoute>} />
          <Route path="payroll" element={<PayrollRoute><PayrollPage /></PayrollRoute>} />
          <Route path="admin" element={<AdminRoute><AdminPage /></AdminRoute>} />
          <Route path="backup" element={<AdminRoute><BackupPage /></AdminRoute>} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

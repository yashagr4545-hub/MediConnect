import { Route, Routes } from 'react-router-dom';
import ProtectedRoute from '../components/ProtectedRoute';
import PublicOnlyRoute from '../components/PublicOnlyRoute';
import RootLayout from '../layouts/RootLayout';
import AdminDashboardPage from '../pages/AdminDashboardPage';
import DoctorDashboardPage from '../pages/DoctorDashboardPage';
import DoctorDiscoveryPage from '../pages/DoctorDiscoveryPage';
import DoctorSlotsPage from '../pages/DoctorSlotsPage';
import HomePage from '../pages/HomePage';
import LoginPage from '../pages/LoginPage';
import NotFoundPage from '../pages/NotFoundPage';
import PatientDashboardPage from '../pages/PatientDashboardPage';
import RegisterPage from '../pages/RegisterPage';
import { ROLES } from '../types/auth';
import { ROUTES } from './paths';

/** Central route configuration. */
export default function AppRoutes() {
  return (
    <Routes>
      <Route element={<RootLayout />}>
        <Route path={ROUTES.HOME} element={<HomePage />} />
        <Route path={ROUTES.DOCTORS} element={<DoctorDiscoveryPage />} />
        <Route path={ROUTES.DOCTOR_DETAILS} element={<DoctorSlotsPage />} />
        <Route path={ROUTES.NOT_FOUND} element={<NotFoundPage />} />
      </Route>

      <Route
        path={ROUTES.LOGIN}
        element={
          <PublicOnlyRoute>
            <LoginPage />
          </PublicOnlyRoute>
        }
      />
      <Route
        path={ROUTES.REGISTER}
        element={
          <PublicOnlyRoute>
            <RegisterPage />
          </PublicOnlyRoute>
        }
      />

      <Route
        path={ROUTES.PATIENT_DASHBOARD}
        element={
          <ProtectedRoute allowedRoles={[ROLES.PATIENT]}>
            <PatientDashboardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path={ROUTES.DOCTOR_DASHBOARD}
        element={
          <ProtectedRoute allowedRoles={[ROLES.DOCTOR]}>
            <DoctorDashboardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path={ROUTES.ADMIN_DASHBOARD}
        element={
          <ProtectedRoute allowedRoles={[ROLES.ADMIN]}>
            <AdminDashboardPage />
          </ProtectedRoute>
        }
      />
    </Routes>
  );
}

import { AuthProvider } from './context/AuthContext';
import AppRoutes from './routes/AppRoutes';

/** Application root. The auth provider wraps all routes so every page shares one session state. */
export default function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}

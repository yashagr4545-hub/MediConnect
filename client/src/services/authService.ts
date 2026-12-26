import { apiClient } from './apiClient';
import type { ApiResponse } from '../types/api';
import type { AuthResult, LoginInput, RegisterInput } from '../types/auth';

const AUTH_BASE = '/auth';

/** POST /api/auth/register - create a PATIENT or DOCTOR account. Does not start a session. */
export async function register(input: RegisterInput): Promise<AuthResult> {
  const payload = {
    name: input.name,
    email: input.email,
    contact: input.contact,
    password: input.password,
    confirmPassword: input.confirmPassword,
    role: input.role,
    termsAccepted: input.termsAccepted,
    ...(input.role === 'DOCTOR'
      ? { specialty: input.specialty, experience: input.experience, fees: input.fees }
      : {}),
  };
  const response = await apiClient.post<ApiResponse<AuthResult>>(`${AUTH_BASE}/register`, payload);
  return response.data.data!;
}

/** POST /api/auth/login - the server sets the HttpOnly session cookie. */
export async function login(input: LoginInput): Promise<AuthResult> {
  const response = await apiClient.post<ApiResponse<AuthResult>>(`${AUTH_BASE}/login`, input);
  return response.data.data!;
}

/** POST /api/auth/logout - revokes the session on the server and clears cookies. */
export async function logout(): Promise<void> {
  await apiClient.post<ApiResponse>(`${AUTH_BASE}/logout`);
}

/** GET /api/auth/me - verify and restore the current session from the cookie. */
export async function getMe(): Promise<AuthResult> {
  const response = await apiClient.get<ApiResponse<AuthResult>>(`${AUTH_BASE}/me`);
  return response.data.data!;
}

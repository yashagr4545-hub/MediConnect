/** Shape of every MediConnect API response (see server/src/types/api.ts). */
export interface ApiResponse<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  errors?: ApiErrorDetail[];
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
}

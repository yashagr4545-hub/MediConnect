import { apiClient } from './apiClient';
import type { ApiResponse } from '../types/api';
import type { WaitlistEntry, WaitlistResult } from '../types/appointment';

/** POST /api/waitlist - join the waitlist for one doctor and UTC date. */
export async function joinWaitlist(doctorId: string, date: string): Promise<WaitlistEntry> {
  const response = await apiClient.post<ApiResponse<{ entry: WaitlistEntry }>>('/waitlist', {
    doctorId,
    date,
  });
  return response.data.data!.entry;
}

/** GET /api/waitlist/me - own waitlist entries and open released-slot offers. */
export async function getMyWaitlist(signal?: AbortSignal): Promise<WaitlistResult> {
  const response = await apiClient.get<ApiResponse<WaitlistResult>>('/waitlist/me', { signal });
  return response.data.data!;
}

/** PATCH /api/waitlist/entries/:id/decline - decline an open offer. */
export async function declineWaitlistOffer(entryId: string): Promise<WaitlistEntry> {
  const response = await apiClient.patch<ApiResponse<{ entry: WaitlistEntry }>>(
    `/waitlist/entries/${encodeURIComponent(entryId)}/decline`,
  );
  return response.data.data!.entry;
}

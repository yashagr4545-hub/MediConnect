import type { Request, Response } from 'express';
import {
  declineWaitlistOffer,
  joinWaitlist,
  listMyWaitlist,
} from '../services/waitlist.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import type { JoinWaitlistBody } from '../validators/waitlist.validators.js';

/** POST /api/waitlist - join the waitlist for one doctor and date. */
export async function joinWaitlistHandler(req: Request, res: Response): Promise<void> {
  const body = req.body as JoinWaitlistBody;
  const entry = await joinWaitlist(req.user!.id, body);
  sendSuccess(res, 201, 'You joined the waitlist successfully', { entry });
}

/** GET /api/waitlist/me - own waitlist entries and open released-slot offers. */
export async function listMyWaitlistHandler(req: Request, res: Response): Promise<void> {
  const result = await listMyWaitlist(req.user!.id);
  sendSuccess(res, 200, 'Waitlist loaded successfully', result);
}

/** PATCH /api/waitlist/entries/:entryId/decline - decline an open offer. */
export async function declineWaitlistOfferHandler(req: Request, res: Response): Promise<void> {
  const entryId = String(req.params.entryId);
  const entry = await declineWaitlistOffer(req.user!.id, entryId);
  sendSuccess(res, 200, 'Waitlist offer declined. The slot will be offered to the next patient.', { entry });
}

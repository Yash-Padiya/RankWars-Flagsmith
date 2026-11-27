import type { Request } from 'express';
import { z } from 'zod';

// x-user-id is the experiment's unit of randomisation (Phase 2 uses it as the
// Flagsmith identity), so it is required on every search and click.
const UserIdSchema = z.string().trim().min(1).max(128);

export function readUserId(req: Request): string | null {
  const parsed = UserIdSchema.safeParse(req.header('x-user-id'));
  return parsed.success ? parsed.data : null;
}

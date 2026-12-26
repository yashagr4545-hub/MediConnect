import type { NextFunction, Request, Response } from 'express';
import type { Role } from '../constants/roles.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Role-based access guard. Use after authenticate and requireActiveUser.
 * Permissions come from req.user.role, which is loaded from the database by
 * authenticate. A role sent by the client in the body or headers is ignored.
 * Example: router.get('/admin/users', authenticate, requireActiveUser, authorizeRoles(ROLES.ADMIN), handler)
 */
export function authorizeRoles(...allowedRoles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(ApiError.unauthorized('Authentication is required'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(ApiError.forbidden('You do not have permission to access this resource'));
      return;
    }

    next();
  };
}

/** Short alias kept for existing code and docs. */
export const authorize = authorizeRoles;

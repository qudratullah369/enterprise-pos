import { Request, Response, NextFunction } from 'express';
import { AppError } from '../shared/errors/AppError.js';
import { ZodError } from 'zod';

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message,
      details: err.details,
    });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      success: false,
      message: 'Validation error',
      details: err.flatten().fieldErrors,
    });
  }

  // Database rules: duplicate value, unknown related id, missing row
  const known = {
    P2002: [409, 'This value is already in use'],
    P2003: [400, 'A linked record does not exist or is still in use'],
    P2025: [404, 'Record not found'],
  }[(err as { code?: string }).code ?? ''] as [number, string] | undefined;
  if (known) return res.status(known[0]).json({ success: false, message: known[1] });

  // Broken or oversized request body (from express.json)
  const http = err as { status?: number; expose?: boolean };
  if (http.expose && http.status && http.status >= 400 && http.status < 500) {
    return res.status(http.status).json({ success: false, message: 'Invalid request body' });
  }

  console.error('Unhandled error:', err);
  return res.status(500).json({
    success: false,
    message: 'Internal server error',
  });
}

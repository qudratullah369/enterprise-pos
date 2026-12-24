import { Router } from 'express';
import { z } from 'zod';
import { passwordSchema } from '../../shared/validation.js';
import { authService } from './auth.service.js';
import { authenticate, authorize } from '../../middleware/auth.middleware.js';
import { Role } from '@prisma/client';
import { AppError } from '../../shared/errors/AppError.js';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(200),
});

// Slows down password guessing. In memory: this server runs as one process.
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 10;
const failedLogins = new Map<string, number[]>();
const recentFailures = (key: string) => (failedLogins.get(key) ?? []).filter((t) => t > Date.now() - WINDOW_MS);

function checkLoginAllowed(key: string) {
  if (failedLogins.size > 10_000) failedLogins.clear();
  if (recentFailures(key).length >= MAX_FAILURES) {
    throw new AppError('Too many wrong passwords. Try again in 15 minutes.', 429);
  }
}

router.post('/login', async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const key = `${req.ip}|${body.email.toLowerCase()}`;
    checkLoginAllowed(key);
    let result;
    try {
      result = await authService.login(body);
    } catch (err) {
      failedLogins.set(key, [...recentFailures(key), Date.now()]);
      throw err;
    }
    failedLogins.delete(key);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

router.get('/me', authenticate, async (req, res, next) => {
  try {
    if (!req.user) throw new AppError('Not authenticated', 401);
    const user = await authService.getProfile(req.user.userId);
    res.json({ success: true, data: user });
  } catch (err) {
    next(err);
  }
});

router.post('/change-password', authenticate, async (req, res, next) => {
  try {
    const body = z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema }).parse(req.body);
    const data = await authService.changePassword(req.user!.userId, body.currentPassword, body.newPassword);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/recovery-code', authenticate, authorize(Role.ADMIN), async (req, res, next) => {
  try {
    const body = z.object({ currentPassword: z.string().min(1).max(200) }).parse(req.body);
    const data = await authService.newRecoveryCode(req.user!.userId, body.currentPassword);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

const recoverSchema = z.object({ email: z.string().email(), recoveryCode: z.string().min(1).max(60), newPassword: passwordSchema });

router.post('/recover', async (req, res, next) => {
  try {
    const body = recoverSchema.parse(req.body);
    const login = `${req.ip}|${body.email.toLowerCase()}`;
    const key = `recover|${login}`;
    checkLoginAllowed(key);
    let data;
    try {
      data = await authService.recover(body.email, body.recoveryCode, body.newPassword);
    } catch (err) {
      failedLogins.set(key, [...recentFailures(key), Date.now()]);
      throw err;
    }
    failedLogins.delete(key);
    failedLogins.delete(login);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default router;

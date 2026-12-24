import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Role } from '@prisma/client';
import { env } from '../../config/env.js';
import { prisma } from '../../shared/db.js';
import { AppError } from '../../shared/errors/AppError.js';


export interface LoginInput {
  email: string;
  password: string;
}

export interface JwtPayload {
  userId: string;
  email: string;
  role: Role;
  branchId?: string | null;
}

export class AuthService {
  private sign(user: { id: string; email: string; role: Role; branchId: string | null }): string {
    const payload: JwtPayload = { userId: user.id, email: user.email, role: user.role, branchId: user.branchId };
    return jwt.sign(payload, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] });
  }

  /**
   * Loads the user behind a token, so that a switched-off account, a new role
   * or a new password takes effect at once and not when the token ends.
   */
  async loadSession(claims: JwtPayload & { iat?: number }): Promise<JwtPayload> {
    const user = await prisma.user.findUnique({ where: { id: claims.userId } });
    const changed = user?.passwordChangedAt ? Math.floor(user.passwordChangedAt.getTime() / 1000) : 0;
    if (!user?.isActive || (claims.iat ?? 0) < changed) {
      throw new AppError('Your session has ended. Please sign in again.', 401);
    }
    return { userId: user.id, email: user.email, role: user.role, branchId: user.branchId };
  }

  async changePassword(userId: string, current: string, next: string) {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await bcrypt.compare(current, user.passwordHash))) throw new AppError('Current password is wrong', 400);
    const passwordHash = await this.hashPassword(next);
    await prisma.user.update({ where: { id: userId }, data: { passwordHash, passwordChangedAt: new Date() } });
    return { token: this.sign(user) };
  }

  async login({ email, password }: LoginInput) {
    const user = await prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      include: { branch: true },
    });

    if (!user || !user.isActive) {
      throw new AppError('Invalid credentials', 401);
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new AppError('Invalid credentials', 401);
    }

    const token = this.sign(user);

    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        branchId: user.branchId,
        branch: user.branch
          ? { id: user.branch.id, code: user.branch.code, name: user.branch.name, currencySymbol: user.branch.currencySymbol }
          : null,
      },
    };
  }

  async hashPassword(plain: string): Promise<string> {
    return bcrypt.hash(plain, 12);
  }

  verifyToken(token: string): JwtPayload {
    try {
      return jwt.verify(token, env.JWT_SECRET) as JwtPayload;
    } catch {
      throw new AppError('Invalid or expired token', 401);
    }
  }

  async getProfile(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { branch: true },
    });

    if (!user || !user.isActive) {
      throw new AppError('User not found', 404);
    }

    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      branchId: user.branchId,
      branch: user.branch
        ? { id: user.branch.id, code: user.branch.code, name: user.branch.name, currencySymbol: user.branch.currencySymbol }
        : null,
    };
  }
}

export const authService = new AuthService();

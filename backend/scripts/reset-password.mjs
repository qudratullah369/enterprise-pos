// Sets a new password for one account. Run through reset-password.ps1.
// The email and password come from the environment, so they never show on a command line.
import { config } from 'dotenv';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

config({ quiet: true });
const prisma = new PrismaClient();
const email = (process.env.POS_EMAIL ?? '').trim().toLowerCase();
const password = process.env.POS_NEW_PASSWORD ?? '';

try {
  if (process.argv[2] === 'admins') {
    const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { email: true } });
    for (const a of admins) console.log(a.email);
  } else {
    // Same limits as the app itself
    if (password.length < 8 || password.length > 72) throw new Error('The password must have 8 to 72 characters.');
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) throw new Error(`There is no account with the email ${email}`);
    if (!user.isActive) throw new Error('This account is switched off. An admin can switch it on under Settings.');
    const passwordHash = await bcrypt.hash(password, 12);
    await prisma.$transaction([
      // passwordChangedAt signs out every till still using the old password
      prisma.user.update({ where: { id: user.id }, data: { passwordHash, passwordChangedAt: new Date() } }),
      prisma.auditLog.create({ data: { userId: user.id, action: 'RESET_PASSWORD', entity: 'User', entityId: user.id } }),
    ]);
    console.log(`New password saved for ${user.email}`);
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}

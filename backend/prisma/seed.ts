import { PrismaClient } from '@prisma/client';
import { safeError } from '../src/lib/logger';
import { seedAdmin } from './seedAdmin';

const prisma = new PrismaClient();

/**
 * Apply the real logic on this 
 */
seedAdmin(prisma, process.env)
.then(() => console.log('Compte admin prêt'))
.catch((error) => {
  console.error(safeError(error));
  process.exitCode = 1; 
})
.finally(() => prisma.$disconnect())
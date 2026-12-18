import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { seed } from './seed';

const prisma = new PrismaClient();
seed(prisma).then(() => { console.log('Base de démo prête (100 % fictive).'); return prisma.$disconnect(); })
  .catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });

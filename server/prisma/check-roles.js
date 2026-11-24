require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

prisma.customer
  .findMany({ select: { id: true, email: true, role: true } })
  .then((rows) => rows.forEach((r) => console.log(JSON.stringify(r))))
  .catch((e) => console.log('FAILED:', e.message))
  .finally(() => prisma.$disconnect());
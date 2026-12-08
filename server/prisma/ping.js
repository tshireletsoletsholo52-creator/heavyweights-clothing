require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

console.time('query');
prisma.product.count()
  .then((n) => console.log('products in DB:', n))
  .catch((e) => console.error('DB error:', e.message))
  .finally(async () => {
    console.timeEnd('query');
    await prisma.$disconnect();
  });
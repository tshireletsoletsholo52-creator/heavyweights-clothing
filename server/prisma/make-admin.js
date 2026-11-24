require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const email = (process.argv[2] || '').trim().toLowerCase();

if (!email) {
  console.log('Usage: node prisma/make-admin.js email@example.com');
  process.exit(1);
}

prisma.customer
  .update({ where: { email }, data: { role: 'admin' } })
  .then(() => console.log(`${email} is now an admin.`))
  .catch(() => console.log('No account with that email. Sign up on the site first.'))
  .finally(() => prisma.$disconnect());
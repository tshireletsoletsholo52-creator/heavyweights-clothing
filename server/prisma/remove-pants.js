require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

(async () => {
  const p = await prisma.product.findUnique({ where: { slug: 'cargo-track-pants' }, include: { variants: true } });
  if (!p) return console.log('Not found, already removed.');
  const ids = p.variants.map((v) => v.id);
  await prisma.restockSubscriber.deleteMany({ where: { variantId: { in: ids } } });
  await prisma.variant.deleteMany({ where: { productId: p.id } });
  await prisma.product.delete({ where: { id: p.id } });
  console.log('Removed Cargo Track Pants.');
})().finally(() => prisma.$disconnect());
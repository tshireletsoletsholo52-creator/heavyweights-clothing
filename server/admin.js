const express = require('express');
const { z } = require('zod');
const mailer = require('./email');

const imageUrl = z
  .string()
  .max(500)
  .refine((s) => /^https?:\/\//.test(s) || s.startsWith('/'), 'Images must be a full URL or a /path');

const variantSchema = z.object({
  id: z.string().optional(),
  size: z.string().trim().min(1).max(30),
  color: z.string().trim().min(1).max(40),
  sku: z.string().trim().min(1).max(60),
  stock: z.number().int().min(0).max(100000),
  images: z.array(imageUrl).max(10).default([]),
});

const productSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug can only use lowercase letters, numbers and dashes')
    .max(120),
  description: z.string().trim().max(2000).default(''),
  category: z.string().trim().min(1).max(60),
  basePrice: z.number().int().min(0).max(100000000),
  images: z.array(imageUrl).max(10).default([]),
  active: z.boolean().default(true),
  variants: z.array(variantSchema).max(60).default([]),
});

const orderUpdateSchema = z.object({
  status: z.enum(['awaiting_payment', 'paid', 'shipped', 'delivered', 'cancelled']).optional(),
  trackingNumber: z.string().trim().max(100).optional(),
});

const zerr = (parsed) => {
  const i = parsed.error.issues[0];
  return i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message;
};

const orderInclude = { items: { include: { variant: { include: { product: true } } } } };

module.exports = function makeAdminRouter({ prisma, requireAdmin }) {
  const router = express.Router();
  router.use(requireAdmin);

  const dbError = (err, res) => {
    if (err.code === 'P2002') return res.status(400).json({ error: 'That slug or SKU is already in use' });
    if (err.code === 'P2025') return res.status(404).json({ error: 'Not found' });
    console.error(err);
    return res.status(500).json({ error: 'Something went wrong' });
  };

  // Emails everyone waiting on these variants, then marks them notified
  async function notifyRestock(variantIds) {
    for (const id of variantIds) {
      const subs = await prisma.restockSubscriber.findMany({
        where: { variantId: id, notified: false },
        include: { variant: { include: { product: true } } },
      });
      for (const s of subs) {
        const ok = await mailer.sendRestock(s.email, s.variant, s.variant.product);
        if (ok) {
          await prisma.restockSubscriber.updateMany({
            where: { email: s.email, variantId: id },
            data: { notified: true },
          });
        }
      }
    }
  }

  router.get('/me', (req, res) => res.json({ ok: true }));

  // ----- Orders -----
  router.get('/orders', async (req, res) => {
    try {
      const orders = await prisma.order.findMany({
        where: { status: { not: 'pending' } }, // hide unfinished PayPal attempts
        include: orderInclude,
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      res.json(orders);
    } catch (err) {
      dbError(err, res);
    }
  });

  router.patch('/orders/:id', async (req, res) => {
    const parsed = orderUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: zerr(parsed) });
    try {
      const current = await prisma.order.findUnique({ where: { id: req.params.id }, include: orderInclude });
      if (!current) return res.status(404).json({ error: 'Order not found' });
      const next = parsed.data.status;

      const order = await prisma.$transaction(async (tx) => {
        // Cancelling an unpaid EFT order puts its reserved stock back
        if (next === 'cancelled' && current.status === 'awaiting_payment') {
          for (const i of current.items) {
            await tx.variant.update({
              where: { id: i.variantId },
              data: { stock: { increment: i.quantity } },
            });
          }
        }
        return tx.order.update({ where: { id: current.id }, data: parsed.data, include: orderInclude });
      });

      if (next === 'shipped' && current.status !== 'shipped') mailer.sendShipped(order).catch(console.error);
      if (next === 'paid' && current.status === 'awaiting_payment') {
        mailer.sendOrderConfirmation(order).catch(console.error);
      }
      res.json(order);
    } catch (err) {
      dbError(err, res);
    }
  });

  // ----- Products -----
  router.get('/products', async (req, res) => {
    try {
      const products = await prisma.product.findMany({
        include: { variants: true },
        orderBy: { createdAt: 'desc' },
      });
      res.json(products);
    } catch (err) {
      dbError(err, res);
    }
  });

  router.post('/products', async (req, res) => {
    const parsed = productSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: zerr(parsed) });
    const { variants, ...fields } = parsed.data;
    try {
      const product = await prisma.product.create({
        data: { ...fields, variants: { create: variants.map(({ id, ...v }) => v) } },
        include: { variants: true },
      });
      res.status(201).json(product);
    } catch (err) {
      dbError(err, res);
    }
  });

  router.put('/products/:id', async (req, res) => {
    const parsed = productSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: zerr(parsed) });
    const { variants, ...fields } = parsed.data;
    const productId = req.params.id;

    try {
      const restocked = [];
      await prisma.$transaction(async (tx) => {
        await tx.product.update({ where: { id: productId }, data: fields });
        for (const v of variants) {
          const { id, ...data } = v;
          if (id) {
            const before = await tx.variant.findFirst({ where: { id, productId } });
            if (!before) continue;
            await tx.variant.update({ where: { id }, data });
            if (before.stock === 0 && data.stock > 0) restocked.push(id);
          } else {
            await tx.variant.create({ data: { ...data, productId } });
          }
        }
      });

      notifyRestock(restocked).catch(console.error);

      const product = await prisma.product.findUnique({
        where: { id: productId },
        include: { variants: true },
      });
      res.json(product);
    } catch (err) {
      dbError(err, res);
    }
  });

  return router;
};

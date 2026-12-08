require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  console.error('JWT_SECRET is missing or too short (use 32+ random characters). Exiting.');
  process.exit(1);
}

const makeAdminRouter = require('./admin');
const makeCheckoutRouter = require('./checkout');

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 15000,
  idleTimeoutMillis: 10000,
  query_timeout: 15000,
  keepAlive: true,
  max: 5,
});
const prisma = new PrismaClient({ adapter });

const app = express();
const isProd = process.env.NODE_ENV === 'production';

// Behind a host's proxy (Render, Railway, etc.) rate limiting needs the real client IP
if (isProd) app.set('trust proxy', 1);

app.use(helmet());

// CORS: in production only your own site may call this API.
// In development any origin is allowed, so testing from a phone works.
app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      if (origin === process.env.CLIENT_URL) return cb(null, true);
      if (!isProd) return cb(null, true);
      return cb(new Error('Not allowed by CORS'));
    },
  })
);

app.use(express.json({ limit: '50kb' }));

// ---------- Rate limiters ----------
const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false });
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again in a few minutes.' },
});
const restockLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
});
app.use('/api', apiLimiter);

// ---------- Auth helpers ----------
function attachCustomer(req, res, next) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(authHeader.split(' ')[1], process.env.JWT_SECRET);
      req.customerId = payload.customerId;
    } catch {
      // invalid/expired token: continue unauthenticated
    }
  }
  next();
}
app.use(attachCustomer);

function requireAuth(req, res, next) {
  if (!req.customerId) return res.status(401).json({ error: 'Not authenticated' });
  next();
}

async function requireAdmin(req, res, next) {
  if (!req.customerId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const c = await prisma.customer.findUnique({ where: { id: req.customerId }, select: { role: true } });
    if (!c || String(c.role).trim().toLowerCase() !== 'admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}

const signToken = (customerId) =>
  jwt.sign({ customerId }, process.env.JWT_SECRET, { expiresIn: '7d' });

// ---------- Validation schemas ----------
const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8, 'Password must be at least 8 characters').max(72),
  name: z.string().trim().max(100).optional(),
});
const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(72),
});
const restockSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  variantId: z.string().min(1).max(100),
});
const firstError = (parsed) => parsed.error.issues[0]?.message || 'Invalid input';

// ---------- Auth routes ----------
const publicCustomer = (c) => ({ id: c.id, email: c.email, name: c.name, role: c.role });

app.post('/api/auth/signup', authLimiter, async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstError(parsed) });
  const { email, password, name } = parsed.data;

  try {
    const existing = await prisma.customer.findUnique({ where: { email } });
    if (existing) {
      return res.status(400).json({ error: 'An account with that email already exists' });
    }
    const hashedPassword = await bcrypt.hash(password, 10);
    const customer = await prisma.customer.create({
      data: { email, password: hashedPassword, name },
    });
    res.status(201).json({ token: signToken(customer.id), customer: publicCustomer(customer) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create account' });
  }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Email and password are required' });
  const { email, password } = parsed.data;

  try {
    const customer = await prisma.customer.findUnique({ where: { email } });
    const valid = customer ? await bcrypt.compare(password, customer.password) : false;
    if (!customer || !valid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    res.json({ token: signToken(customer.id), customer: publicCustomer(customer) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to log in' });
  }
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const customer = await prisma.customer.findUnique({
      where: { id: req.customerId },
      select: { id: true, email: true, name: true, role: true, createdAt: true },
    });
    res.json(customer);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load account' });
  }
});

app.get('/api/orders/me', requireAuth, async (req, res) => {
  try {
    const orders = await prisma.order.findMany({
      where: { customerId: req.customerId, status: { not: 'pending' } },
      include: { items: { include: { variant: { include: { product: true } } } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json(orders);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load orders' });
  }
});

// ---------- Catalog ----------
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

const withTimeout = (promise, ms = 15000) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Database timeout')), ms)),
  ]);

app.get('/api/products', async (req, res) => {
  try {
    const products = await withTimeout(
      prisma.product.findMany({ where: { active: true }, include: { variants: true } })
    );
    res.json(products);
  } catch (err) {
    console.error('GET /api/products failed:', err.message);
    res.status(503).json({ error: 'The store is waking up. Please retry in a moment.' });
  }
});

app.get('/api/products/:slug', async (req, res) => {
  try {
    const product = await withTimeout(
      prisma.product.findFirst({
        where: { slug: req.params.slug, active: true },
        include: { variants: true },
      })
    );
    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.json(product);
  } catch (err) {
    console.error('GET /api/products/:slug failed:', err.message);
    res.status(503).json({ error: 'The store is waking up. Please retry in a moment.' });
  }
});

app.post('/api/restock-subscribe', restockLimiter, async (req, res) => {
  const parsed = restockSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstError(parsed) });
  const { email, variantId } = parsed.data;

  try {
    const variant = await prisma.variant.findUnique({ where: { id: variantId } });
    if (!variant) return res.status(404).json({ error: 'Product variant not found' });

    const subscriber = await prisma.restockSubscriber.upsert({
      where: { email_variantId: { email, variantId } },
      update: {},
      create: { email, variantId },
    });
    res.status(201).json(subscriber);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to subscribe' });
  }
});

// ---------- Checkout (PayPal + manual EFT) and admin ----------
app.use('/api/checkout', makeCheckoutRouter({ prisma }));
app.use('/api/admin', makeAdminRouter({ prisma, requireAdmin }));

// ---------- Error handling ----------
app.use((err, req, res, next) => {
  if (err.message === 'Not allowed by CORS') {
    return res.status(403).json({ error: 'Origin not allowed' });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON' });
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

const PORT = process.env.PORT || 4000;

app.listen(PORT, (err) => {
  if (err) {
    console.error(
      'Failed to start server:',
      err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Free it and try again.` : err
    );
    process.exit(1);
  }
  console.log(`Server running on http://localhost:${PORT}`);
});

process.on('unhandledRejection', (r) => console.error('Unhandled rejection:', r));
process.on('uncaughtException', (e) => console.error('Uncaught exception:', e));

// Keeps Neon's free database from going to sleep between requests
setInterval(() => {
  prisma.$queryRaw`SELECT 1`.catch(() => {});
}, 4 * 60 * 1000);

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  console.error('JWT_SECRET is missing or too short (use 32+ random characters). Exiting.');
  process.exit(1);
}

const mailer = require('./email');
const makeAdminRouter = require('./admin');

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


// Behind a host's proxy (Render, Railway, 
// rate limiting sees real client IPs:
// app.set('trust proxy', 1);

if (isProd) app.set('trust proxy', 1);

app.use(helmet());

// CORS: only your own site may call this API. In development, any
// localhost port is allowed (Vite switches ports when 5173 is busy).
app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true); // same-origin / server-to-server
      if (origin === process.env.CLIENT_URL) return cb(null, true);
      if (!isProd) return cb(null, true);
    
      return cb(new Error('Not allowed by CORS'));
    },
  })
);



// ---------- Order fulfilment (payment-provider independent) ----------
async function fulfillOrder({ paymentRef, buyerEmail, name, address, amount, cart, customerId }) {
  const order = await prisma.$transaction(async (tx) => {
    // Idempotency: the provider may deliver the same event more than once.
    const existing = await tx.order.findFirst({ where: { stripeSessionId: paymentRef } });
    if (existing) return null;

    const created = await tx.order.create({
      data: {
        status: 'paid',
        totalAmount: amount,
        stripeSessionId: paymentRef,
        customerId: customerId || null,
        email: buyerEmail,
        shippingName: name,
        shippingAddress: address ?? undefined,
        items: { create: cart.map((i) => ({ variantId: i.v, quantity: i.q, price: i.p })) },
      },
    });

    for (const i of cart) {
      const result = await tx.variant.updateMany({
        where: { id: i.v, stock: { gte: i.q } },
        data: { stock: { decrement: i.q } },
      });
      if (result.count === 0) {
        await tx.variant.updateMany({ where: { id: i.v }, data: { stock: 0 } });
        console.error(`OVERSOLD: variant ${i.v} in payment ${paymentRef}. Check this order manually.`);
      }
    }
    return created;
  });

  if (!order) return; // duplicate delivery, already processed

  try {
    const full = await prisma.order.findUnique({
      where: { id: order.id },
      include: { items: { include: { variant: { include: { product: true } } } } },
    });
    await mailer.sendOrderConfirmation(full);
    await mailer.sendNewOrderAlert(full);
  } catch (err) {
    console.error('Order emails failed:', err);
  }
  return res.status(500).send('Fulfilment failed');
}

// ---------- Stripe webhook (must come BEFORE express.json) ----------
app.post(
  '/api/webhooks/stripe',
  express.raw({ type: 'application/json' }),
  async (req, res) => {
    let event;
    try {
      event = stripe.webhooks.constructEvent(
        req.body,
        req.headers['stripe-signature'],
        process.env.STRIPE_WEBHOOK_SECRET
      );
    } catch (err) {
      console.error('Webhook signature verification failed:', err.message);
      return res.status(400).send('Webhook Error');
    }

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const shipping = session.collected_information?.shipping_details || session.shipping_details || null;
      try {
        await fulfillOrder({
          paymentRef: session.id,
          buyerEmail: session.customer_details?.email || null,
          name: shipping?.name || session.customer_details?.name || null,
          address: shipping?.address || null,
          amount: session.amount_total,
          cart: JSON.parse(session.metadata.cart),
          customerId: session.metadata.customerId || null,
        });
        console.log(`Order processed for session ${session.id}`);
      } catch (err) {
        console.error('Failed to create order from webhook:', err);
      }
    }
    res.json({ received: true });
  }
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
      console.log('Admin check failed for customer', req.customerId, 'role =', JSON.stringify(c?.role));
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
const checkoutSchema = z.object({
  items: z
    .array(
      z.object({
        variantId: z.string().min(1).max(100),
        quantity: z.number().int().min(1).max(10),
      })
    )
    .min(1)
    .max(8), // Stripe metadata values are capped at 500 characters
});

const firstError = (parsed) => parsed.error.issues[0]?.message || 'Invalid input';

// ---------- Auth routes ----------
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
    res.status(201).json({
      token: signToken(customer.id),
      customer: { id: customer.id, email: customer.email, name: customer.name },
    });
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
    res.json({
      token: signToken(customer.id),
      customer: { id: customer.id, email: customer.email, name: customer.name },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to log in' });
  }
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const customer = await prisma.customer.findUnique({
      where: { id: req.customerId },
      select: { id: true, email: true, name: true, createdAt: true },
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
      where: { customerId: req.customerId },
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

// ---------- Checkout ----------
app.post('/api/checkout/create-session', async (req, res) => {
  const parsed = checkoutSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid cart' });

  // Merge duplicate lines for the same variant
  const wanted = new Map();
  for (const { variantId, quantity } of parsed.data.items) {
    wanted.set(variantId, (wanted.get(variantId) || 0) + quantity);
  }

  try {
    // Load real data from the DB. Prices, names and stock come from HERE,
    // never from the browser's cart.
    const products = await prisma.product.findMany({
      where: { active: true },
      include: { variants: true },
    });
    const variants = products.flatMap((product) =>
      product.variants.map((variant) => ({ ...variant, product }))
    );
    const byId = new Map(variants.map((v) => [v.id, v]));

    const cart = [];
    for (const [variantId, quantity] of wanted) {
      const v = byId.get(variantId);
      if (!v) return res.status(400).json({ error: 'An item in your cart is no longer available' });
      if (v.stock < quantity) {
        return res.status(400).json({
          error: `${v.product.name} (${v.size}) is no longer available in that quantity`,
        });
      }
      cart.push({ v, quantity });
    }

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      shipping_address_collection: {
        allowed_countries: ['ZA', 'NA', 'BW', 'ZW', 'MZ', 'LS', 'SZ', 'US', 'GB', 'CA', 'AU', 'DE', 'NL', 'FR'],
      },
      line_items: cart.map(({ v, quantity }) => {
        const image = (v.images && v.images[0]) || (v.product.images && v.product.images[0]);
        return {
          price_data: {
            currency: 'usd', // revisit when switching to a ZAR-capable gateway
            product_data: {
              name: `${v.product.name} — ${v.size} / ${v.color}`,
              images: image && image.startsWith('http') ? [image] : [],
            },
            unit_amount: v.product.basePrice, // server-side price, in cents
          },
          quantity,
        };
      }),
      metadata: {
        cart: JSON.stringify(
          cart.map(({ v, quantity }) => ({ v: v.id, q: quantity, p: v.product.basePrice }))
        ),
        customerId: req.customerId || '',
      },
      success_url: `${process.env.CLIENT_URL}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.CLIENT_URL}/cart`,
    });

    res.json({ url: session.url });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create checkout session' });
  }
});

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
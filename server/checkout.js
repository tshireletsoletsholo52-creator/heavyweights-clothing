// PayPal + manual EFT checkout.
// Stock is RESERVED when an order is created (pending / awaiting_payment) and
// released again if the order is cancelled or expires, so two shoppers can't
// both pay for the last item, and we never have to refund an oversold order.
const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const mailer = require('./email');

const BASE_CURRENCY = (process.env.BASE_CURRENCY || 'USD').toUpperCase();
const PAYPAL_BASE =
  process.env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';
const PAYPAL_HOLD_MINUTES = 30;
const EFT_HOLD_DAYS = parseInt(process.env.EFT_HOLD_DAYS || '3', 10);

const fullInclude = { items: { include: { variant: { include: { product: true } } } } };
const orderRef = (o) => `HW-${o.id.slice(-8).toUpperCase()}`;
const paypalConfigured = () => !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);

const cartItems = z
  .array(z.object({ variantId: z.string().min(1).max(100), quantity: z.number().int().min(1).max(10) }))
  .min(1)
  .max(20);

const orderBody = z.object({
  items: cartItems,
  email: z.string().trim().toLowerCase().email('Please enter a valid email').max(254),
  name: z.string().trim().min(1, 'Please enter your name').max(100),
  address: z.object({
    line1: z.string().trim().min(1, 'Please enter your street address').max(100),
    line2: z.string().trim().max(100).optional(),
    city: z.string().trim().min(1, 'Please enter your city').max(60),
    state: z.string().trim().max(60).optional(),
    postal_code: z.string().trim().min(1, 'Please enter your postal code').max(20),
    country: z.string().trim().length(2).toUpperCase(),
  }),
});

// ----- Exchange rate (PayPal can only be charged in USD) -----
let rateCache = { rate: null, at: 0 };
async function getUsdRate() {
  if (BASE_CURRENCY === 'USD') return 1;
  if (rateCache.rate && Date.now() - rateCache.at < 60 * 60 * 1000) return rateCache.rate;
  try {
    const res = await fetch(`https://open.er-api.com/v6/latest/${BASE_CURRENCY}`, {
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json();
    const rate = data?.rates?.USD;
    if (typeof rate === 'number' && rate > 0) {
      rateCache = { rate, at: Date.now() };
      return rate;
    }
  } catch (e) {
    console.error('Exchange rate fetch failed:', e.message);
  }
  if (rateCache.rate) return rateCache.rate;
  const fallback = parseFloat(process.env.FALLBACK_USD_RATE);
  if (fallback > 0) return fallback;
  throw new Error('No exchange rate available');
}
async function toUsdString(minorUnits) {
  const rate = await getUsdRate();
  return (Math.round(minorUnits * rate) / 100).toFixed(2);
}

// ----- PayPal REST helpers -----
async function paypalRequest(path, { method = 'GET', body, requestId } = {}) {
  const auth = Buffer.from(
    `${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`
  ).toString('base64');
  const tokenRes = await fetch(`${PAYPAL_BASE}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(15000),
  });
  const tokenData = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok) throw new Error('PayPal authentication failed (check client ID and secret)');

  const res = await fetch(`${PAYPAL_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${tokenData.access_token}`,
      'Content-Type': 'application/json',
      ...(requestId ? { 'PayPal-Request-Id': requestId } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

const completedCapture = (data) => {
  const c = data?.purchase_units?.[0]?.payments?.captures?.[0];
  return c && c.status === 'COMPLETED' ? c : null;
};

const bankDetails = () => ({
  accountName: process.env.EFT_ACCOUNT_NAME,
  bank: process.env.EFT_BANK,
  accountNumber: process.env.EFT_ACCOUNT_NUMBER,
  branchCode: process.env.EFT_BRANCH_CODE,
  accountType: process.env.EFT_ACCOUNT_TYPE,
});

module.exports = function makeCheckoutRouter({ prisma }) {
  const router = express.Router();
  router.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false }));

  // Prices, names and stock always come from the database, never the browser.
  async function loadCart(items) {
    const wanted = new Map();
    for (const { variantId, quantity } of items) {
      wanted.set(variantId, (wanted.get(variantId) || 0) + quantity);
    }
    const variants = await prisma.variant.findMany({
      where: { id: { in: [...wanted.keys()] }, product: { active: true } },
      include: { product: true },
    });
    const byId = new Map(variants.map((v) => [v.id, v]));
    const lines = [];
    let total = 0;
    for (const [variantId, quantity] of wanted) {
      const v = byId.get(variantId);
      if (!v) return { error: 'An item in your cart is no longer available' };
      if (v.stock < quantity) {
        return { error: `${v.product.name} (${v.size}) is no longer available in that quantity` };
      }
      lines.push({ v, quantity });
      total += v.product.basePrice * quantity;
    }
    return { lines, total };
  }

  // Reserve stock and create the order in ONE transaction.
  async function createReservedOrder({ lines, total, status, extra }) {
    return prisma.$transaction(async (tx) => {
      for (const { v, quantity } of lines) {
        const r = await tx.variant.updateMany({
          where: { id: v.id, stock: { gte: quantity } },
          data: { stock: { decrement: quantity } },
        });
        if (r.count === 0) throw new Error(`OUT_OF_STOCK:${v.product.name} (${v.size})`);
      }
      return tx.order.create({
        data: {
          status,
          totalAmount: total,
          items: {
            create: lines.map(({ v, quantity }) => ({
              variantId: v.id,
              quantity,
              price: v.product.basePrice,
            })),
          },
          ...extra,
        },
        include: fullInclude,
      });
    });
  }

  // Cancel an unpaid order and give its reserved stock back (only one caller can win).
  async function releaseOrder(orderId) {
    return prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: { id: orderId, status: { in: ['pending', 'awaiting_payment'] } },
        data: { status: 'cancelled' },
      });
      if (claimed.count === 0) return false;
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
      for (const i of order.items) {
        await tx.variant.update({
          where: { id: i.variantId },
          data: { stock: { increment: i.quantity } },
        });
      }
      return true;
    });
  }

  // Unpaid PayPal attempts expire after 30 minutes; unpaid EFT orders after EFT_HOLD_DAYS.
  async function expireStale() {
    try {
      const paypalCutoff = new Date(Date.now() - PAYPAL_HOLD_MINUTES * 60 * 1000);
      const eftCutoff = new Date(Date.now() - EFT_HOLD_DAYS * 24 * 60 * 60 * 1000);
      const stale = await prisma.order.findMany({
        where: {
          OR: [
            { status: 'pending', createdAt: { lt: paypalCutoff } },
            { status: 'awaiting_payment', createdAt: { lt: eftCutoff } },
          ],
        },
        select: { id: true },
        take: 50,
      });
      for (const o of stale) await releaseOrder(o.id);
      if (stale.length) console.log(`Released ${stale.length} expired unpaid order(s)`);
    } catch (err) {
      console.error('expireStale failed:', err.message);
    }
  }
  setTimeout(expireStale, 60 * 1000);
  setInterval(expireStale, 5 * 60 * 1000);

  async function markPaid(orderId, note) {
    const claimed = await prisma.order.updateMany({
      where: { id: orderId, status: 'pending' },
      data: { status: 'paid', ...(note ? { paymentNote: note } : {}) },
    });
    if (claimed.count === 0) {
      const o = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
      if (!o || o.status !== 'cancelled') return; // already handled elsewhere
      // The customer paid AFTER the hold expired. Keep their money's order, flag it for review.
      console.error(`PAID AFTER EXPIRY: order ${orderId}. Check stock and fulfil or refund manually.`);
      for (const i of o.items) {
        const r = await prisma.variant.updateMany({
          where: { id: i.variantId, stock: { gte: i.quantity } },
          data: { stock: { decrement: i.quantity } },
        });
        if (r.count === 0) console.error(`  not enough stock for variant ${i.variantId}`);
      }
      await prisma.order.update({
        where: { id: orderId },
        data: { status: 'paid', paymentNote: `${o.paymentNote || ''} | REVIEW: paid after the hold expired` },
      });
    }
    try {
      const full = await prisma.order.findUnique({ where: { id: orderId }, include: fullInclude });
      await mailer.sendOrderConfirmation(full);
      await mailer.sendNewOrderAlert(full);
    } catch (err) {
      console.error('Order emails failed:', err);
    }
  }

  // ----- Quote: store total + the USD amount PayPal would charge -----
  router.post('/quote', async (req, res) => {
    const parsed = z.object({ items: cartItems }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid cart' });
    try {
      const cart = await loadCart(parsed.data.items);
      if (cart.error) return res.status(400).json({ error: cart.error });
      let usd = null;
      try {
        usd = await toUsdString(cart.total);
      } catch {
        /* quote is still useful without it */
      }
      res.json({ total: cart.total, usd, baseCurrency: BASE_CURRENCY });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Could not load your cart' });
    }
  });

  // ----- PayPal: start -----
  router.post('/paypal/create', async (req, res) => {
    if (!paypalConfigured()) return res.status(503).json({ error: 'PayPal is not available right now' });
    const parsed = orderBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const { items, email, name, address } = parsed.data;

    let order;
    try {
      const cart = await loadCart(items);
      if (cart.error) return res.status(400).json({ error: cart.error });
      const usd = await toUsdString(cart.total);
      if (!(Number(usd) > 0)) return res.status(400).json({ error: 'Invalid order total' });

      order = await createReservedOrder({
        lines: cart.lines,
        total: cart.total,
        status: 'pending',
        extra: {
          stripeSessionId: `paypal-start-${crypto.randomUUID()}`, // unique placeholder until PayPal answers
          paymentMethod: 'paypal',
          paymentNote: `PayPal, charged USD ${usd}`,
          chargedCurrency: 'USD',
          chargedValue: usd,
          customerId: req.customerId || null,
          email,
          shippingName: name,
          shippingAddress: address,
        },
      });

      const pp = await paypalRequest('/v2/checkout/orders', {
        method: 'POST',
        requestId: crypto.randomUUID(),
        body: {
          intent: 'CAPTURE',
          purchase_units: [
            {
              reference_id: 'HW',
              custom_id: order.id,
              description: 'Heavyweights Clothing order',
              amount: { currency_code: 'USD', value: usd },
              shipping: {
                name: { full_name: name },
                address: {
                  address_line_1: address.line1,
                  ...(address.line2 ? { address_line_2: address.line2 } : {}),
                  admin_area_2: address.city,
                  ...(address.state ? { admin_area_1: address.state } : {}),
                  postal_code: address.postal_code,
                  country_code: address.country,
                },
              },
            },
          ],
          payment_source: {
            paypal: {
              experience_context: {
                brand_name: 'Heavyweights',
                shipping_preference: 'SET_PROVIDED_ADDRESS',
                user_action: 'PAY_NOW',
                return_url: `${CLIENT_URL}/checkout/paypal-return`,
                cancel_url: `${CLIENT_URL}/cart`,
              },
            },
          },
        },
      });

      const approveUrl = pp.data?.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href;
      if (!pp.ok || !approveUrl) {
        console.error('PayPal create failed:', JSON.stringify(pp.data));
        await releaseOrder(order.id);
        return res.status(502).json({ error: 'Could not start PayPal checkout. Please try again.' });
      }

      await prisma.order.update({
        where: { id: order.id },
        data: { stripeSessionId: `paypal-${pp.data.id}` },
      });
      res.json({ url: approveUrl });
    } catch (err) {
      if (String(err.message).startsWith('OUT_OF_STOCK:')) {
        return res.status(400).json({ error: `${err.message.slice(13)} just sold out` });
      }
      console.error('PayPal create error:', err);
      if (order) await releaseOrder(order.id).catch(() => {});
      res.status(500).json({ error: 'Could not start PayPal checkout' });
    }
  });

  // ----- PayPal: capture after the customer approves -----
  router.post('/paypal/capture', async (req, res) => {
    const parsed = z.object({ orderId: z.string().min(5).max(64) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Missing payment reference' });
    const ppId = parsed.data.orderId;
    try {
      const order = await prisma.order.findFirst({ where: { stripeSessionId: `paypal-${ppId}` } });
      if (!order) return res.status(404).json({ error: 'Order not found' });
      if (['paid', 'shipped', 'delivered'].includes(order.status)) {
        return res.json({ ok: true, orderRef: orderRef(order) });
      }
      // Not pending (for example the hold expired): don't take the money.
      if (order.status !== 'pending') {
        return res.status(400).json({ error: 'This order expired before payment. Nothing was charged. Please place it again.' });
      }

      const cap = await paypalRequest(`/v2/checkout/orders/${ppId}/capture`, {
        method: 'POST',
        requestId: `capture-${ppId}`,
        body: {},
      });
      let capture = cap.ok ? completedCapture(cap.data) : null;
      if (!capture) {
        // e.g. already captured: ask PayPal for the order's real state
        const check = await paypalRequest(`/v2/checkout/orders/${ppId}`);
        capture = completedCapture(check.data);
        if (!capture) console.error('PayPal capture failed:', JSON.stringify(cap.data));
      }
      if (!capture) return res.status(402).json({ error: 'The payment was not completed' });

      // The captured amount must match what we asked for.
      const paidValue = Number(capture.amount?.value);
      if (capture.amount?.currency_code !== order.chargedCurrency || paidValue !== Number(order.chargedValue)) {
        console.error(`PayPal amount mismatch for order ${order.id}: got ${JSON.stringify(capture.amount)}`);
        return res.status(400).json({ error: 'The payment amount did not match your order. Please contact us.' });
      }

      await markPaid(order.id, `PayPal capture ${capture.id}, USD ${order.chargedValue}`);
      res.json({ ok: true, orderRef: orderRef(order) });
    } catch (err) {
      console.error('PayPal capture error:', err);
      res.status(500).json({ error: 'Could not confirm your payment' });
    }
  });

  // ----- Manual EFT -----
  router.post('/eft', async (req, res) => {
    const parsed = orderBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const { items, email, name, address } = parsed.data;
    try {
      const cart = await loadCart(items);
      if (cart.error) return res.status(400).json({ error: cart.error });

      const order = await createReservedOrder({
        lines: cart.lines,
        total: cart.total,
        status: 'awaiting_payment',
        extra: {
          stripeSessionId: `eft-${crypto.randomUUID()}`,
          paymentMethod: 'eft',
          paymentNote: 'Manual EFT',
          customerId: req.customerId || null,
          email,
          shippingName: name,
          shippingAddress: address,
        },
      });

      mailer.sendEftInstructions(order, bankDetails(), EFT_HOLD_DAYS).catch(console.error);
      mailer.sendEftAlert(order).catch(console.error);
      res.status(201).json({
        orderRef: orderRef(order),
        total: order.totalAmount,
        baseCurrency: BASE_CURRENCY,
        bank: bankDetails(),
        holdDays: EFT_HOLD_DAYS,
      });
    } catch (err) {
      if (String(err.message).startsWith('OUT_OF_STOCK:')) {
        return res.status(400).json({ error: `${err.message.slice(13)} just sold out` });
      }
      console.error('EFT order error:', err);
      res.status(500).json({ error: 'Could not place your order' });
    }
  });

  return router;
};

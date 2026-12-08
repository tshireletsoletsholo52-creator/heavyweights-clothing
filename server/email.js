const { Resend } = require('resend');

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const FROM = process.env.EMAIL_FROM || 'Heavyweights <onboarding@resend.dev>';
const SITE = process.env.CLIENT_URL || 'http://localhost:5173';
const BASE = (process.env.BASE_CURRENCY || 'USD').toUpperCase();
const SYMBOLS = { USD: '$', ZAR: 'R', EUR: '€', GBP: '£' };

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (minor) => `${SYMBOLS[BASE] ?? BASE + ' '}${(minor / 100).toFixed(2)}`;
const orderRef = (o) => `HW-${o.id.slice(-8).toUpperCase()}`;

function layout(heading, inner) {
  return `<div style="background:#F5F3EF;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#0E0E0E">
  <div style="max-width:560px;margin:0 auto;background:#ffffff">
    <div style="background:#0E0E0E;color:#F5F3EF;padding:20px 24px;font-size:20px;font-weight:bold;letter-spacing:1px">HEAVYWEIGHTS</div>
    <div style="padding:24px">
      <h1 style="font-size:22px;margin:0 0 16px">${esc(heading)}</h1>
      ${inner}
    </div>
    <div style="padding:16px 24px;font-size:12px;color:#8A8578;border-top:1px solid #eee">Go heavy or go home.</div>
  </div></div>`;
}

function itemsTable(order) {
  const rows = order.items
    .map((i) => {
      const name = i.variant?.product?.name || 'Item';
      return `<tr>
        <td style="padding:8px 0;border-bottom:1px solid #eee">${esc(name)}<br>
          <span style="color:#8A8578;font-size:13px">Size ${esc(i.variant?.size)} · ${esc(i.variant?.color)} · Qty ${i.quantity}</span></td>
        <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right">${money(i.price * i.quantity)}</td></tr>`;
    })
    .join('');
  return `<table style="width:100%;border-collapse:collapse;font-size:15px">${rows}
    <tr><td style="padding:12px 0;font-weight:bold">Total</td>
    <td style="padding:12px 0;text-align:right;font-weight:bold">${money(order.totalAmount)}</td></tr></table>`;
}

function formatAddress(order) {
  const a = order.shippingAddress;
  if (!a) return '';
  const lines = [
    order.shippingName,
    a.line1,
    a.line2,
    [a.city, a.state, a.postal_code].filter(Boolean).join(', '),
    a.country,
  ].filter(Boolean);
  return lines.map(esc).join('<br>');
}

const button = (href, label) =>
  `<p style="margin:24px 0 0"><a href="${href}" style="background:#C4432B;color:#F5F3EF;padding:12px 24px;text-decoration:none;font-weight:bold;text-transform:uppercase;font-size:13px">${esc(label)}</a></p>`;

async function send({ to, subject, html }) {
  if (!to) return false;
  if (!resend) {
    console.log(`[email NOT sent, RESEND_API_KEY missing] To: ${to} | Subject: ${subject}`);
    return false;
  }
  try {
    const { error } = await resend.emails.send({ from: FROM, to, subject, html });
    if (error) {
      console.error('Email error:', error);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Email failed:', err);
    return false;
  }
}

function sendOrderConfirmation(order) {
  const addr = formatAddress(order);
  const charged =
    order.paymentMethod === 'paypal' && order.chargedValue
      ? `<p style="color:#8A8578;font-size:13px">Charged by PayPal: ${esc(order.chargedCurrency)} ${esc(order.chargedValue)}</p>`
      : '';
  return send({
    to: order.email,
    subject: `Order confirmed: ${orderRef(order)}`,
    html: layout(
      'Thanks for your order',
      `<p>Your order <strong>${orderRef(order)}</strong> is confirmed. We'll email you again when it ships.</p>
       ${itemsTable(order)}
       ${charged}
       ${addr ? `<p style="margin-top:20px"><strong>Shipping to</strong><br>${addr}</p>` : ''}`
    ),
  });
}

function sendNewOrderAlert(order) {
  const addr = formatAddress(order);
  return send({
    to: process.env.ADMIN_NOTIFY_EMAIL,
    subject: `New order ${orderRef(order)} (${money(order.totalAmount)})`,
    html: layout(
      'New order received',
      `<p>Customer: ${esc(order.email || 'unknown')} · Paid by: ${esc(order.paymentMethod)}</p>
       ${itemsTable(order)}
       ${addr ? `<p style="margin-top:20px"><strong>Ship to</strong><br>${addr}</p>` : ''}
       ${button(`${SITE}/admin`, 'Open admin')}`
    ),
  });
}

function sendShipped(order) {
  return send({
    to: order.email,
    subject: `Your order ${orderRef(order)} has shipped`,
    html: layout(
      'Your order is on its way',
      `<p>Order <strong>${orderRef(order)}</strong> has shipped.</p>
       ${order.trackingNumber ? `<p>Tracking number: <strong>${esc(order.trackingNumber)}</strong></p>` : ''}
       ${itemsTable(order)}`
    ),
  });
}

function sendRestock(to, variant, product) {
  return send({
    to,
    subject: `${product.name} (${variant.size}) is back in stock`,
    html: layout(
      'Back in stock',
      `<p>Good news. <strong>${esc(product.name)}</strong> in size ${esc(variant.size)} / ${esc(variant.color)} is available again. Stock is limited.</p>
       ${button(`${SITE}/products/${product.slug}`, 'Shop now')}`
    ),
  });
}

function bankRows(bank) {
  const rows = [
    ['Account name', bank.accountName],
    ['Bank', bank.bank],
    ['Account number', bank.accountNumber],
    ['Branch code', bank.branchCode],
    ['Account type', bank.accountType],
  ].filter(([, v]) => v);
  return `<table style="font-size:15px;border-collapse:collapse">${rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 16px 4px 0;color:#8A8578">${esc(k)}</td><td><strong>${esc(v)}</strong></td></tr>`
    )
    .join('')}</table>`;
}

function sendEftInstructions(order, bank, holdDays) {
  return send({
    to: order.email,
    subject: `Pay for order ${orderRef(order)} by EFT`,
    html: layout(
      'Complete your order by EFT',
      `<p>Thanks! Order <strong>${orderRef(order)}</strong> is reserved for you. Please pay <strong>${money(order.totalAmount)}</strong> within ${holdDays} days.</p>
       ${bankRows(bank)}
       <p>Use this payment reference: <strong>${orderRef(order)}</strong></p>
       <p>We'll email you as soon as the payment reflects, then ship your order.</p>
       ${itemsTable(order)}`
    ),
  });
}

function sendEftAlert(order) {
  return send({
    to: process.env.ADMIN_NOTIFY_EMAIL,
    subject: `New EFT order ${orderRef(order)}: awaiting payment`,
    html: layout(
      'New EFT order (not yet paid)',
      `<p>Customer: ${esc(order.email)}. Stock is held. Mark it Paid in admin once the money arrives.</p>
       ${itemsTable(order)}${button(`${SITE}/admin`, 'Open admin')}`
    ),
  });
}

module.exports = {
  sendOrderConfirmation,
  sendNewOrderAlert,
  sendShipped,
  sendRestock,
  sendEftInstructions,
  sendEftAlert,
};

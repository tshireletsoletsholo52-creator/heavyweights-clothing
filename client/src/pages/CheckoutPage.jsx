import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Navbar from '../components/Navbar';
import { useCart } from '../context/CartContext';
import { useCurrency } from '../context/CurrencyContext';
import { useAuth } from '../context/AuthContext';

const COUNTRIES = [
  ['ZA', 'South Africa'], ['NA', 'Namibia'], ['BW', 'Botswana'], ['ZW', 'Zimbabwe'],
  ['MZ', 'Mozambique'], ['LS', 'Lesotho'], ['SZ', 'Eswatini'], ['US', 'United States'],
  ['GB', 'United Kingdom'], ['CA', 'Canada'], ['AU', 'Australia'], ['DE', 'Germany'],
  ['NL', 'Netherlands'], ['FR', 'France'],
];

const field = 'border border-ink bg-transparent px-3 py-3 w-full text-sm';
const primary =
  'w-full bg-ink text-bone py-4 font-semibold uppercase tracking-wide text-sm hover:bg-rust transition-colors disabled:opacity-50';
const secondary =
  'w-full bg-transparent text-ink border border-ink py-4 font-semibold uppercase tracking-wide text-sm hover:bg-ink hover:text-bone transition-colors disabled:opacity-50';

export default function CheckoutPage() {
  const cart = useCart();
  const { items } = cart;
  const { formatBase } = useCurrency();
  const { token, user } = useAuth();
  const formRef = useRef(null);

  const [f, setF] = useState({
    email: '', name: '', line1: '', line2: '', city: '', state: '', postal_code: '', country: 'ZA',
  });
  const [quote, setQuote] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [eft, setEft] = useState(null);

  // Fill in the email of a logged-in customer
  useEffect(() => {
    if (user?.email) setF((p) => (p.email ? p : { ...p, email: user.email }));
  }, [user]);

  const lines = items.map((i) => ({ variantId: i.variantId, quantity: i.quantity }));
  const cartKey = JSON.stringify(lines);

  // The server sends the login token so the order is linked to the customer's account
  const post = async (url, body) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  };

  useEffect(() => {
    if (!lines.length) return;
    post('/api/checkout/quote', { items: lines })
      .then(setQuote)
      .catch((e) => setError(e.message));
  }, [cartKey]);

  const clearCart = () => {
    if (cart.clearCart) cart.clearCart();
    else items.forEach((i) => cart.removeItem(i.variantId));
  };

  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const buyer = () => ({
    items: lines,
    email: f.email,
    name: f.name,
    address: {
      line1: f.line1,
      line2: f.line2 || undefined,
      city: f.city,
      state: f.state || undefined,
      postal_code: f.postal_code,
      country: f.country,
    },
  });

  const pay = async (method) => {
    if (!formRef.current.reportValidity()) return;
    setBusy(method);
    setError('');
    try {
      if (method === 'paypal') {
        const { url } = await post('/api/checkout/paypal/create', buyer());
        window.location.href = url;
        return;
      }
      const data = await post('/api/checkout/eft', buyer());
      clearCart();
      setEft(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  if (eft) {
    const rows = [
      ['Account name', eft.bank.accountName],
      ['Bank', eft.bank.bank],
      ['Account number', eft.bank.accountNumber],
      ['Branch code', eft.bank.branchCode],
      ['Account type', eft.bank.accountType],
    ].filter(([, v]) => v);
    return (
      <div className="min-h-screen bg-bone">
        <Navbar />
        <div className="max-w-xl mx-auto px-6 py-12 space-y-5">
          <h1 className="font-display text-3xl">Order placed</h1>
          <p>
            Order <strong>{eft.orderRef}</strong> is reserved for {eft.holdDays} days. Pay{' '}
            <strong>{formatBase(eft.total)}</strong> by EFT, using <strong>{eft.orderRef}</strong> as your
            payment reference. We've also emailed these details.
          </p>
          <div className="bg-white border border-ink/20 p-5 text-sm space-y-1">
            {rows.map(([k, v]) => (
              <p key={k}>
                <span className="text-stone inline-block w-36">{k}</span>
                <strong>{v}</strong>
              </p>
            ))}
          </div>
          <p className="text-sm text-stone">
            We'll email you when your payment reflects, then ship your order. Unpaid orders are released
            after {eft.holdDays} days.
          </p>
          <Link to="/shop" className="inline-block underline">Continue shopping</Link>
        </div>
      </div>
    );
  }

  if (!items.length) {
    return (
      <div className="min-h-screen bg-bone">
        <Navbar />
        <div className="px-6 py-16 text-center">
          <h1 className="font-display text-3xl mb-4">Your cart is empty</h1>
          <Link to="/shop" className="underline">Continue shopping</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-bone">
      <Navbar />
      <div className="max-w-2xl mx-auto px-6 py-10">
        <h1 className="font-display text-3xl mb-8">Checkout</h1>
        <form ref={formRef} onSubmit={(e) => e.preventDefault()} className="space-y-4">
          <input className={field} type="email" placeholder="Email" required value={f.email} onChange={set('email')} />
          <input className={field} placeholder="Full name" required value={f.name} onChange={set('name')} />
          <input className={field} placeholder="Street address" required value={f.line1} onChange={set('line1')} />
          <input className={field} placeholder="Apartment, suite, etc. (optional)" value={f.line2} onChange={set('line2')} />
          <div className="grid grid-cols-2 gap-4">
            <input className={field} placeholder="City" required value={f.city} onChange={set('city')} />
            <input className={field} placeholder="Province / state" value={f.state} onChange={set('state')} />
            <input className={field} placeholder="Postal code" required value={f.postal_code} onChange={set('postal_code')} />
            <select className={field} value={f.country} onChange={set('country')}>
              {COUNTRIES.map(([c, n]) => (
                <option key={c} value={c}>{n}</option>
              ))}
            </select>
          </div>

          <div className="border-t border-ink pt-5 mt-6 space-y-1">
            <div className="flex justify-between font-display text-xl">
              <span>Total</span>
              <span>{quote ? formatBase(quote.total) : '...'}</span>
            </div>
            {quote?.usd && quote.baseCurrency !== 'USD' && (
              <p className="text-sm text-stone">
                PayPal charges in US dollars: about USD {quote.usd} at today's exchange rate.
              </p>
            )}
            <p className="text-sm text-stone">Shipping costs are confirmed by email after you order.</p>
          </div>

          {error && <p className="text-rust text-sm">{error}</p>}

          <button type="button" className={primary} disabled={!!busy || !quote} onClick={() => pay('paypal')}>
            {busy === 'paypal' ? 'Redirecting to PayPal…' : 'Pay with PayPal'}
          </button>
          <button type="button" className={secondary} disabled={!!busy || !quote} onClick={() => pay('eft')}>
            {busy === 'eft' ? 'Placing order…' : 'Pay by EFT (bank transfer)'}
          </button>
        </form>
      </div>
    </div>
  );
}

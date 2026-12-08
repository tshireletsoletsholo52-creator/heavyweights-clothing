import { useEffect, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import Navbar from '../components/Navbar';
import { useCart } from '../context/CartContext';

export default function PaypalReturnPage() {
  const [params] = useSearchParams();
  const orderId = params.get('token'); // PayPal puts its order id in "token"
  const cart = useCart();
  const [state, setState] = useState({ status: 'working', ref: '', error: '' });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // React dev mode runs effects twice
    started.current = true;
    if (!orderId) {
      setState({ status: 'error', ref: '', error: 'Missing payment reference.' });
      return;
    }
    fetch('/api/checkout/paypal/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId }),
    })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Payment could not be confirmed');
        // Only clear the cart once the server has confirmed the payment
        if (cart.clearCart) cart.clearCart();
        else cart.items.forEach((i) => cart.removeItem(i.variantId));
        setState({ status: 'done', ref: d.orderRef, error: '' });
      })
      .catch((e) => setState({ status: 'error', ref: '', error: e.message }));
  }, []);

  return (
    <div className="min-h-screen bg-bone">
      <Navbar />
      <div className="max-w-xl mx-auto px-6 py-16 text-center space-y-4">
        {state.status === 'working' && <p className="text-stone">Confirming your payment…</p>}
        {state.status === 'done' && (
          <>
            <h1 className="font-display text-3xl">Thank you</h1>
            <p>
              Your payment went through. Order <strong>{state.ref}</strong> is confirmed, and we've emailed you
              the details.
            </p>
            <Link to="/shop" className="inline-block underline">Continue shopping</Link>
          </>
        )}
        {state.status === 'error' && (
          <>
            <h1 className="font-display text-3xl">Something went wrong</h1>
            <p className="text-rust">{state.error}</p>
            <p className="text-sm text-stone">
              If PayPal took your money, contact us with your PayPal receipt and we'll sort it out.
            </p>
            <Link to="/cart" className="inline-block underline">Back to cart</Link>
          </>
        )}
      </div>
    </div>
  );
}

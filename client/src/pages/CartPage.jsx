import { Link } from 'react-router-dom';
import Navbar from '../components/Navbar';
import { useCart } from '../context/CartContext';
import { useCurrency } from '../context/CurrencyContext';

export default function CartPage() {
  const { items, updateQuantity, removeItem, totalPrice } = useCart();
  const { formatPrice } = useCurrency();

  if (items.length === 0) {
    return (
      <div className="min-h-screen bg-bone">
        <Navbar />
        <div className="px-6 md:px-10 py-16 text-center">
          <h1 className="font-display text-3xl mb-4">Your cart is empty</h1>
          <Link
            to="/shop"
            className="inline-block bg-ink text-bone px-6 py-3 font-semibold uppercase text-sm hover:bg-rust transition-colors"
          >
            Continue Shopping
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-bone">
      <Navbar />
      <div className="px-6 md:px-10 py-10 max-w-4xl mx-auto">
        <h1 className="font-display text-3xl mb-8">Your Cart</h1>

        <div className="divide-y divide-stone/20">
          {items.map((item) => (
            <div key={item.variantId} className="flex gap-4 py-6">
              <div className="w-24 aspect-[4/5] bg-stone/10 overflow-hidden flex-shrink-0">
                <img src={item.image} alt={item.name} className="w-full h-full object-cover" />
              </div>

              <div className="flex-1 flex flex-col justify-between">
                <div>
                  <h3 className="font-medium">{item.name}</h3>
                  <p className="text-stone text-sm">
                    Size {item.size} · {item.color}
                  </p>
                </div>

                <div className="flex items-center justify-between mt-2">
                  <div className="flex items-center border border-ink">
                    <button
                      onClick={() => updateQuantity(item.variantId, item.quantity - 1)}
                      className="w-8 h-8 hover:bg-ink hover:text-bone transition-colors"
                    >
                      −
                    </button>
                    <span className="w-8 text-center text-sm">{item.quantity}</span>
                    <button
                      onClick={() => updateQuantity(item.variantId, item.quantity + 1)}
                      disabled={item.quantity >= item.stockAvailable}
                      className="w-8 h-8 hover:bg-ink hover:text-bone transition-colors disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-ink"
                    >
                      +
                    </button>
                  </div>

                  <button
                    onClick={() => removeItem(item.variantId)}
                    className="text-stone text-sm underline hover:text-rust"
                  >
                    Remove
                  </button>
                </div>
              </div>

              <p className="font-semibold text-sm">{formatPrice(item.price * item.quantity)}</p>
            </div>
          ))}
        </div>

        <div className="mt-8 pt-6 border-t border-ink flex justify-between items-center">
          <span className="font-display text-xl">Total</span>
          <span className="font-display text-xl">{formatPrice(totalPrice)}</span>
        </div>

        <Link
          to="/checkout"
          className="block text-center w-full mt-6 bg-rust text-bone py-4 font-semibold uppercase tracking-wide text-sm hover:bg-ink transition-colors"
        >
          Checkout
        </Link>
      </div>
    </div>
  );
}

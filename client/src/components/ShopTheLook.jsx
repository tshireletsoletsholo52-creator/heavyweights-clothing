import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCurrency } from '../context/CurrencyContext';

export default function ShopTheLook() {
  const [hoodie, setHoodie] = useState(null);
  const { formatPrice } = useCurrency();

  useEffect(() => {
    fetch('/api/products/wave-logo-hoodie')
      .then((r) => (r.ok ? r.json() : null))
      .then(setHoodie)
      .catch(() => {});
  }, []);

  return (
    <section className="px-6 md:px-10 py-16 grid md:grid-cols-2 gap-10 items-center">
      <div className="aspect-[4/5] bg-ink overflow-hidden">
        <img src="/images/campaign-hero.jpg" alt="Heavyweights campaign look" className="w-full h-full object-cover" />
      </div>
      <div>
        <h2 className="font-display text-3xl md:text-4xl mb-4">Shop the Look</h2>
        <p className="text-stone mb-6 max-w-md">
          The Wave Logo Hoodie, built from heavyweight fabric and made to be worn in.
        </p>
        {hoodie && (
          <p className="font-semibold mb-6">
            {hoodie.name} · {formatPrice(hoodie.basePrice)}
          </p>
        )}
        <Link
          to="/products/wave-logo-hoodie"
          className="inline-block bg-ink text-bone px-8 py-4 font-semibold uppercase tracking-wide text-sm hover:bg-rust transition-colors"
        >
          Shop this look
        </Link>
      </div>
    </section>
  );
}
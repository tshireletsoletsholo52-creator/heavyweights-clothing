import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Navbar from '../components/Navbar';
import ProductCard from '../components/ProductCard';

export default function ShopPage() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [params, setParams] = useSearchParams();
  const active = params.get('category') || 'All';

  useEffect(() => {
    fetch('/api/products')
      .then((r) => { if (!r.ok) throw new Error('Failed to fetch products'); return r.json(); })
      .then((d) => { setProducts(d); setLoading(false); })
      .catch((e) => { setError(e.message); setLoading(false); });
  }, []);

  const categories = ['All', ...new Set(products.map((p) => p.category))];
  const shown = active === 'All' ? products : products.filter((p) => p.category === active);

  return (
    <div className="min-h-screen bg-bone">
      <Navbar />
      <section className="px-6 md:px-10 py-12">
        <h1 className="font-display text-4xl mb-6">Shop</h1>
        <div className="flex flex-wrap gap-3 mb-10">
          {categories.map((c) => (
            <button
              key={c}
              onClick={() => (c === 'All' ? setParams({}) : setParams({ category: c }))}
              className={`px-4 py-2 text-sm uppercase tracking-wide border border-ink ${
                active === c ? 'bg-ink text-bone' : 'hover:bg-ink hover:text-bone'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
        {loading && <p className="text-stone">Loading products...</p>}
        {error && <p className="text-rust">Couldn't load products: {error}</p>}
        {!loading && !error && (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-10">
            {shown.map((p) => <ProductCard key={p.id} product={p} />)}
          </div>
        )}
      </section>
    </div>
  );
}
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Navbar from '../components/Navbar';
import Hero from '../components/Hero';
import ProductCard from '../components/ProductCard';
import BrandStory from '../components/BrandStory';
import ShopTheLook from '../components/ShopTheLook';
import NextDrop from '../components/NextDrop';

export default function LandingPage() {
  const [products, setProducts] = useState([]);

  useEffect(() => {
    fetch('/api/products')
      .then((r) => r.json())
      .then(setProducts)
      .catch(() => {});
  }, []);

  return (
    <div className="min-h-screen bg-bone">
      <Navbar />
      <Hero />

      <section className="px-6 md:px-10 py-16">
        <div className="flex items-end justify-between mb-8">
          <h2 className="font-display text-3xl md:text-4xl">Available Now</h2>
          <Link to="/shop" className="text-sm uppercase tracking-wide underline hover:text-rust">
            View all
          </Link>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-10">
          {products.slice(0, 4).map((p) => <ProductCard key={p.id} product={p} />)}
        </div>
      </section>

      <BrandStory />
      <ShopTheLook />
      <NextDrop />

      <footer className="bg-ink text-bone px-6 md:px-10 py-10 flex flex-col md:flex-row justify-between gap-4 text-sm">
        <span className="font-display text-lg">HEAVYWEIGHTS</span>
        <span className="text-stone">© {new Date().getFullYear()} Heavyweights Clothing. Go heavy or go home.</span>
        <Link to="/admin" className="text-stone hover:text-bone">Admin</Link>
      </footer>
    </div>
  );
}
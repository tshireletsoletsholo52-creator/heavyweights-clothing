import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

const TOKEN_KEY = 'hw_admin_token';
const CLOUD = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
const PRESET = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;

const input = 'border border-ink bg-transparent px-3 py-2 text-sm w-full';
const btn =
  'bg-ink text-bone px-4 py-2 text-sm font-semibold uppercase tracking-wide hover:bg-rust transition-colors disabled:opacity-50';

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api/admin${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionStorage.getItem(TOKEN_KEY)}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

const money = (c) => `$${(c / 100).toFixed(2)}`;
const slugify = (s) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
const blankVariant = () => ({ size: '', color: '', sku: '', stock: '0', images: [] });

/* ---------------- Login ---------------- */
function AdminLogin({ onSuccess }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');
      sessionStorage.setItem(TOKEN_KEY, data.token);
      await api('/me'); // throws if this account is not an admin
      onSuccess();
    } catch (err) {
      sessionStorage.removeItem(TOKEN_KEY);
      setError(err.message);
    }
  };

  return (
    <div className="min-h-screen bg-bone flex items-center justify-center px-6">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4">
        <h1 className="font-display text-3xl">Admin</h1>
        <input className={input} type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input className={input} type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {error && <p className="text-rust text-sm">{error}</p>}
        <button className={`${btn} w-full py-3`}>Sign in</button>
      </form>
    </div>
  );
}

/* ---------------- Orders ---------------- */
function OrderCard({ order, onSaved }) {
  const [status, setStatus] = useState(order.status);
  const [tracking, setTracking] = useState(order.trackingNumber || '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const a = order.shippingAddress;

  const save = async () => {
    setSaving(true);
    setMsg('');
    try {
      await api(`/orders/${order.id}`, { method: 'PATCH', body: { status, trackingNumber: tracking } });
      setMsg('Saved');
      onSaved();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="border border-ink/20 bg-white p-5 space-y-3">
      <div className="flex flex-wrap justify-between gap-2">
        <div>
          <p className="font-semibold">HW-{order.id.slice(-8).toUpperCase()}</p>
          <p className="text-stone text-sm">{new Date(order.createdAt).toLocaleString()}</p>
          <p className="text-sm">{order.email || 'No email'}</p>
         <p className="text-xs text-stone">{order.paymentMethod} Â· {order.paymentNote}</p>


        </div>
        <p className="font-display text-xl">{money(order.totalAmount)}</p>
      </div>

      <ul className="text-sm divide-y divide-ink/10">
        {order.items.map((i) => (
          <li key={i.id} className="py-1">
            {i.quantity} × {i.variant?.product?.name} ({i.variant?.size} / {i.variant?.color})
          </li>
        ))}
      </ul>

      {a && (
        <p className="text-sm text-stone">
          Ship to: {[order.shippingName, a.line1, a.line2, a.city, a.state, a.postal_code, a.country].filter(Boolean).join(', ')}
        </p>
      )}

      <div className="flex flex-wrap gap-2 items-center">
        <select className={`${input} sm:w-40`} value={status} onChange={(e) => setStatus(e.target.value)}>
          {  ['awaiting_payment', 'paid', 'shipped', 'delivered', 'cancelled'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <input className={`${input} sm:w-64`} placeholder="Tracking number (optional)" value={tracking} onChange={(e) => setTracking(e.target.value)} />
        <button className={btn} onClick={save} disabled={saving}>Save</button>
        {msg && <span className="text-sm text-stone">{msg}</span>}
      </div>
    </div>
  );
}

function OrdersTab() {
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState('');
  const load = () => api('/orders').then(setOrders).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  if (error) return <p className="text-rust">{error}</p>;
  if (!orders) return <p className="text-stone">Loading...</p>;
  if (orders.length === 0) return <p className="text-stone">No orders yet.</p>;
  return (
    <div className="space-y-4">
      {orders.map((o) => <OrderCard key={o.id} order={o} onSaved={load} />)}
    </div>
  );
}

/* ---------------- Images ---------------- */
function ImageList({ value, onChange }) {
  const [url, setUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState('');

  const upload = async (file) => {
    if (!file) return;
    setUploading(true);
    setErr('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('upload_preset', PRESET);
      const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD}/image/upload`, { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Upload failed');
      onChange([...value, data.secure_url]);
    } catch (e) {
      setErr(e.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {value.map((src, i) => (
          <div key={src + i} className="relative w-16">
            <img src={src} alt="" className="w-16 h-20 object-cover bg-stone/20" />
            <button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))}
              className="absolute -top-2 -right-2 bg-ink text-bone w-5 h-5 text-xs rounded-full">×</button>
          </div>
        ))}
      </div>
      {CLOUD && PRESET ? (
        <input type="file" accept="image/*" disabled={uploading} onChange={(e) => upload(e.target.files[0])} className="text-sm" />
      ) : (
        <p className="text-xs text-stone">Uploads are off (Cloudinary not configured). Paste an image URL instead.</p>
      )}
      {uploading && <p className="text-xs text-stone">Uploading...</p>}
      {err && <p className="text-xs text-rust">{err}</p>}
      <div className="flex gap-2">
        <input className={input} placeholder="…or paste image URL" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button type="button" className={btn} onClick={() => { if (url.trim()) { onChange([...value, url.trim()]); setUrl(''); } }}>Add</button>
      </div>
    </div>
  );
}

/* ---------------- Products ---------------- */
function ProductForm({ product, onDone }) {
  const [f, setF] = useState(() =>
    product
      ? {
          name: product.name, slug: product.slug, description: product.description || '',
          category: product.category, price: (product.basePrice / 100).toFixed(2),
          active: product.active, images: product.images || [],
          variants: product.variants.map((v) => ({
            id: v.id, size: v.size, color: v.color, sku: v.sku, stock: String(v.stock), images: v.images || [],
          })),
        }
      : { name: '', slug: '', description: '', category: '', price: '', active: true, images: [], variants: [blankVariant()] }
  );
  const [slugTouched, setSlugTouched] = useState(!!product);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const setVariant = (i, k, v) =>
    setF((p) => ({ ...p, variants: p.variants.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const basePrice = Math.round(parseFloat(f.price) * 100);
    if (Number.isNaN(basePrice)) return setError('Enter a valid price');

    const body = {
      name: f.name, slug: f.slug, description: f.description, category: f.category,
      basePrice, active: f.active, images: f.images,
      variants: f.variants.map((v) => ({
        ...(v.id ? { id: v.id } : {}),
        size: v.size, color: v.color, sku: v.sku, stock: parseInt(v.stock, 10), images: v.images,
      })),
    };

    setSaving(true);
    try {
      if (product) await api(`/products/${product.id}`, { method: 'PUT', body });
      else await api('/products', { method: 'POST', body });
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5 bg-white border border-ink/20 p-6">
      <h2 className="font-display text-2xl">{product ? 'Edit product' : 'New product'}</h2>

      <div className="grid sm:grid-cols-2 gap-4">
        <label className="text-sm">Name
          <input className={input} value={f.name} required
            onChange={(e) => { set('name', e.target.value); if (!slugTouched) set('slug', slugify(e.target.value)); }} />
        </label>
        <label className="text-sm">URL slug
          <input className={input} value={f.slug} required
            onChange={(e) => { setSlugTouched(true); set('slug', e.target.value); }} />
        </label>
        <label className="text-sm">Category
          <input className={input} value={f.category} required placeholder="Hoodies, T-Shirts, Accessories…" onChange={(e) => set('category', e.target.value)} />
        </label>
        <label className="text-sm">Price (USD for now)
          <input className={input} value={f.price} required inputMode="decimal" placeholder="85.00" onChange={(e) => set('price', e.target.value)} />
        </label>
      </div>

      <label className="text-sm block">Description
        <textarea className={input} rows={3} value={f.description} onChange={(e) => set('description', e.target.value)} />
      </label>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} />
        Visible in the store (untick to hide)
      </label>

      <div>
        <p className="text-sm font-semibold mb-2">Default images (first one is the main image)</p>
        <ImageList value={f.images} onChange={(v) => set('images', v)} />
      </div>

      <div className="space-y-4">
        <p className="text-sm font-semibold">Variants (size / colour / stock)</p>
        {f.variants.map((v, i) => (
          <div key={v.id || i} className="border border-ink/20 p-4 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <input className={input} placeholder="Size" value={v.size} required onChange={(e) => setVariant(i, 'size', e.target.value)} />
              <input className={input} placeholder="Colour" value={v.color} required onChange={(e) => setVariant(i, 'color', e.target.value)} />
              <input className={input} placeholder="SKU (unique)" value={v.sku} required onChange={(e) => setVariant(i, 'sku', e.target.value)} />
              <input className={input} placeholder="Stock" inputMode="numeric" value={v.stock} required onChange={(e) => setVariant(i, 'stock', e.target.value)} />
            </div>
            <ImageList value={v.images} onChange={(imgs) => setVariant(i, 'images', imgs)} />
            {!v.id && f.variants.length > 1 && (
              <button type="button" className="text-sm text-rust underline"
                onClick={() => setF((p) => ({ ...p, variants: p.variants.filter((_, j) => j !== i) }))}>Remove this variant</button>
            )}
          </div>
        ))}
        <button type="button" className="text-sm underline" onClick={() => setF((p) => ({ ...p, variants: [...p.variants, blankVariant()] }))}>
          + Add variant
        </button>
        <p className="text-xs text-stone">Saved variants can't be deleted (they may be in past orders). Set stock to 0 instead.</p>
      </div>

      {error && <p className="text-rust text-sm">{error}</p>}
      <div className="flex gap-3">
        <button className={btn} disabled={saving}>{saving ? 'Saving…' : 'Save product'}</button>
        <button type="button" className="text-sm underline" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function ProductsTab() {
  const [products, setProducts] = useState(null);
  const [editing, setEditing] = useState(null); // null | 'new' | product
  const [error, setError] = useState('');
  const load = () => api('/products').then(setProducts).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  if (editing) {
    return <ProductForm product={editing === 'new' ? null : editing} onDone={() => { setEditing(null); load(); }} />;
  }
  if (error) return <p className="text-rust">{error}</p>;
  if (!products) return <p className="text-stone">Loading...</p>;

  return (
    <div className="space-y-4">
      <button className={btn} onClick={() => setEditing('new')}>+ New product</button>
      {products.map((p) => {
        const img = p.variants.find((v) => v.images?.length)?.images[0] || p.images?.[0];
        const stock = p.variants.reduce((n, v) => n + v.stock, 0);
        return (
          <div key={p.id} className="flex items-center gap-4 bg-white border border-ink/20 p-4">
            {img && <img src={img} alt="" className="w-14 h-[70px] object-cover bg-stone/20" />}
            <div className="flex-1">
              <p className="font-semibold">{p.name} {!p.active && <span className="text-xs text-rust ml-2">HIDDEN</span>}</p>
              <p className="text-sm text-stone">{p.category} · {money(p.basePrice)} · {stock} in stock</p>
            </div>
            <button className="text-sm underline" onClick={() => setEditing(p)}>Edit</button>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- Page ---------------- */
export default function AdminPage() {
  const [authed, setAuthed] = useState(null);
  const [tab, setTab] = useState('orders');

  useEffect(() => {
    if (!sessionStorage.getItem(TOKEN_KEY)) { setAuthed(false); return; }
    api('/me')
      .then(() => setAuthed(true))
      .catch(() => { sessionStorage.removeItem(TOKEN_KEY); setAuthed(false); });
  }, []);

  const logout = () => { sessionStorage.removeItem(TOKEN_KEY); setAuthed(false); };

  if (authed === null) return <p className="p-10 text-stone">Loading...</p>;
  if (!authed) return <AdminLogin onSuccess={() => setAuthed(true)} />;

  return (
    <div className="min-h-screen bg-bone">
      <header className="bg-ink text-bone px-6 py-4 flex items-center justify-between">
        <span className="font-display text-lg">HEAVYWEIGHTS ADMIN</span>
        <div className="flex gap-5 text-sm uppercase">
          <Link to="/" className="hover:text-rust">View site</Link>
          <button onClick={logout} className="hover:text-rust">Log out</button>
        </div>
      </header>
      <div className="max-w-5xl mx-auto px-6 py-8">
        <div className="flex gap-3 mb-8">
          {['orders', 'products'].map((t) => (
            <button key={t} onClick={() => setTab(t)}
              className={`px-4 py-2 text-sm uppercase border border-ink ${tab === t ? 'bg-ink text-bone' : 'hover:bg-ink hover:text-bone'}`}>
              {t}
            </button>
          ))}
        </div>
        {tab === 'orders' ? <OrdersTab /> : <ProductsTab />}
      </div>
    </div>
  );
}
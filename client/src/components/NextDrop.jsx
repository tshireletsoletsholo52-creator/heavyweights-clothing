import { useState } from 'react';

export default function NextDrop() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(false);

  const submit = (e) => {
    e.preventDefault();
    if (email) setDone(true);
  };

  return (
    <section className="px-6 md:px-10 py-20 text-center border-t border-ink/10">
      <span className="text-rust font-semibold uppercase tracking-widest text-sm">Next Drop</span>
      <h2 className="font-display text-3xl md:text-5xl mt-3 mb-4">More is coming.</h2>
      <p className="text-stone max-w-md mx-auto mb-8">
        New pieces are on the way. Join the list to get first access.
      </p>
      {done ? (
        <p className="font-semibold">You're on the list.</p>
      ) : (
        <form onSubmit={submit} className="flex flex-col sm:flex-row gap-3 max-w-md mx-auto">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Your email"
            className="flex-1 border border-ink bg-transparent px-4 py-3"
          />
          <button className="bg-ink text-bone px-8 py-3 font-semibold uppercase text-sm hover:bg-rust transition-colors">
            Notify me
          </button>
        </form>
      )}
    </section>
  );
}
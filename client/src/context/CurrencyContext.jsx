import { createContext, useContext, useEffect, useState } from 'react';

const CurrencyContext = createContext(null);

// The currency prices are STORED in (in cents). Set VITE_BASE_CURRENCY in client/.env.
// It must match BASE_CURRENCY in server/.env.
const BASE = (import.meta.env.VITE_BASE_CURRENCY || 'USD').toUpperCase();
const CACHE_KEY = `heavyweights_currency_cache_${BASE}`;
const CACHE_HOURS = 12;

const withTimeout = (url, ms = 6000) => fetch(url, { signal: AbortSignal.timeout(ms) });

export function CurrencyProvider({ children }) {
  const [currency, setCurrency] = useState(BASE);
  const [rate, setRate] = useState(1);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function detectCurrency() {
      // Use a cached result if it's recent, so the free APIs aren't hit on every page load.
      try {
        const cached = JSON.parse(localStorage.getItem(CACHE_KEY));
        if (cached && Date.now() - cached.timestamp < CACHE_HOURS * 60 * 60 * 1000) {
          setCurrency(cached.currency);
          setRate(cached.rate);
          setLoading(false);
          return;
        }
      } catch {
        // ignore a bad cache and look up fresh values
      }

      try {
        // 1. Visitor's currency, from their IP address
        const geoRes = await withTimeout('https://ipapi.co/json/');
        const geoData = await geoRes.json();
        const detected = geoData.currency || BASE;

        // 2. Exchange rate from the store's base currency to theirs
        let detectedRate = 1;
        if (detected !== BASE) {
          const rateRes = await withTimeout(`https://open.er-api.com/v6/latest/${BASE}`);
          const rateData = await rateRes.json();
          detectedRate = rateData.rates?.[detected] || 0;
        }

        // If we couldn't get a rate, show the store's own currency rather than a wrong price
        const useCurrency = detectedRate > 0 ? detected : BASE;
        const useRate = detectedRate > 0 ? detectedRate : 1;

        setCurrency(useCurrency);
        setRate(useRate);
        localStorage.setItem(
          CACHE_KEY,
          JSON.stringify({ currency: useCurrency, rate: useRate, timestamp: Date.now() })
        );
      } catch (err) {
        console.warn('Currency detection failed, showing the store currency', err);
        setCurrency(BASE);
        setRate(1);
      } finally {
        setLoading(false);
      }
    }

    detectCurrency();
  }, []);

  const formatIn = (code, amount) => {
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: code,
        maximumFractionDigits: 2,
      }).format(amount);
    } catch {
      return `${code} ${amount.toFixed(2)}`;
    }
  };

  // Prices come from the database in cents of the BASE currency.
  const formatPrice = (cents) => formatIn(currency, (cents / 100) * rate);
  // Exactly what the store charges for EFT, whatever currency the visitor sees.
  const formatBase = (cents) => formatIn(BASE, cents / 100);

  return (
    <CurrencyContext.Provider
      value={{ currency, baseCurrency: BASE, rate, loading, formatPrice, formatBase }}
    >
      {children}
    </CurrencyContext.Provider>
  );
}

export function useCurrency() {
  const ctx = useContext(CurrencyContext);
  if (!ctx) throw new Error('useCurrency must be used within a CurrencyProvider');
  return ctx;
}

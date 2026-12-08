# Heavyweights Clothing: Full-Stack E-Commerce Store

A custom e-commerce site built for a South African streetwear brand: storefront, accounts, cart, checkout, order management, and an admin dashboard the owner uses to run the shop himself.

## Features

**Storefront**
- Landing page with brand story, "Available now" strip and a "Shop the look" section
- Catalog with category filters, live search, and product pages with per-colour image galleries
- Out-of-stock sizes show a "notify me" form that saves the customer's email
- Cart that persists across refreshes
- Prices converted to the visitor's local currency (location detection and live exchange rates)
- Responsive layout with a mobile slide-out menu

**Accounts and orders**
- Sign-up and login with hashed passwords and JWT sessions
- Order history for logged-in customers

**Checkout**
- Stripe Checkout (hosted payment page), with a webhook that creates the order and decrements stock in a single database transaction
- Prices and stock are always re-read from the database on the server, never trusted from the browser
- Duplicate webhook deliveries are ignored, and stock can't go negative

**Admin dashboard (`/admin`)**
- Role-protected: only admin accounts can access it
- Create and edit products, variants, prices, stock and images (Cloudinary uploads)
- Hide products from the store without deleting them
- View orders with shipping details, mark them shipped, add a tracking number

**Email (Resend)**
- Order confirmation to the customer, "new order" alert to the owner, shipping notification, and back-in-stock alerts

**Security**
- Helmet secure headers, rate limiting on login/signup/restock, restricted CORS
- Input validation with Zod, password hashing with bcrypt, secrets kept out of Git

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | React, Vite, Tailwind CSS v4, React Router |
| Backend | Node.js, Express |
| Database | PostgreSQL (Neon) with Prisma 7 |
| Payments | Stripe Checkout and webhooks (test mode) |
| Email | Resend |
| Images | Cloudinary |

## Project structure

```
client/   React app (pages, components, context providers)
server/   Express API, Prisma schema and migrations, email and admin modules
```

## Running locally

**Prerequisites:** Node.js 20+, a Neon (or other Postgres) database, a Stripe account in test mode, and the Stripe CLI.

```bash
# 1. Backend
cd server
npm install
cp .env.example .env        # fill in your values
npx prisma migrate dev
node prisma/seed.js
npm run dev                 # http://localhost:4000

# 2. Frontend (new terminal)
cd client
npm install
cp .env.example .env        # fill in your values
npm run dev                 # http://localhost:5173

# 3. Stripe webhooks (new terminal)
stripe listen --forward-to localhost:4000/api/webhooks/stripe
# copy the whsec_... value into server/.env as STRIPE_WEBHOOK_SECRET
```

On Windows PowerShell, use `copy .env.example .env` instead of `cp`.

**Creating an admin:** sign up on the site, then run
`node prisma/make-admin.js your@email.com` from `server/`.

Use Stripe's test card `4242 4242 4242 4242` with any future expiry and CVC.

## What I learned

- Designing a relational schema (products, variants, orders) and keeping stock correct with database transactions
- Why the server must be the source of truth for prices, and how to handle payment webhooks safely
- Securing an API: validation, rate limiting, hashing, role-based access
- Working through real tooling changes (Prisma 7 driver adapters, Tailwind v4 theming)

## Status

Built for a real client. Payments run in Stripe test mode while the owner finalises business registration and payment gateway setup. Stripe's availability for South African businesses is limited, so a local gateway such as Paystack is the planned production option.
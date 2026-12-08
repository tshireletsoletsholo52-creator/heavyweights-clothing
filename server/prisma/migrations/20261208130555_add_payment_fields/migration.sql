-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "chargedCurrency" TEXT,
ADD COLUMN     "chargedValue" TEXT,
ADD COLUMN     "paymentMethod" TEXT NOT NULL DEFAULT 'stripe',
ADD COLUMN     "paymentNote" TEXT;

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "role" TEXT NOT NULL DEFAULT 'customer';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "email" TEXT,
ADD COLUMN     "shippingName" TEXT,
ADD COLUMN     "trackingNumber" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true;

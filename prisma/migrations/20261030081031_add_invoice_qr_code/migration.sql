-- CreateTable
CREATE TABLE "invoice_qr_codes" (
    "id" TEXT NOT NULL,
    "image" BYTEA NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_qr_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoice_qr_codes_invoiceId_key" ON "invoice_qr_codes"("invoiceId");

-- AddForeignKey
ALTER TABLE "invoice_qr_codes" ADD CONSTRAINT "invoice_qr_codes_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

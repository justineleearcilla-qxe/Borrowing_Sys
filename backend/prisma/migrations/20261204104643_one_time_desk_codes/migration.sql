-- CreateEnum
CREATE TYPE "DeskCodeAction" AS ENUM ('CHECKOUT', 'RETURN');

-- CreateTable
CREATE TABLE "DeskCode" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "loanId" INTEGER,
    "reservationId" INTEGER,
    "action" "DeskCodeAction" NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "processedById" INTEGER,
    "identityVerifiedAt" TIMESTAMP(3),
    "conditionVerifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeskCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DeskCode_loanId_action_expiresAt_idx" ON "DeskCode"("loanId", "action", "expiresAt");

-- CreateIndex
CREATE INDEX "DeskCode_reservationId_action_expiresAt_idx" ON "DeskCode"("reservationId", "action", "expiresAt");

-- CreateIndex
CREATE INDEX "DeskCode_userId_action_expiresAt_idx" ON "DeskCode"("userId", "action", "expiresAt");

-- CreateIndex
CREATE INDEX "DeskCode_codeHash_idx" ON "DeskCode"("codeHash");

-- AddForeignKey
ALTER TABLE "DeskCode" ADD CONSTRAINT "DeskCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeskCode" ADD CONSTRAINT "DeskCode_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "Loan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeskCode" ADD CONSTRAINT "DeskCode_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeskCode" ADD CONSTRAINT "DeskCode_processedById_fkey" FOREIGN KEY ("processedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "DeskCode"
ADD CONSTRAINT "DeskCode_exactly_one_target_check"
CHECK (("loanId" IS NULL) <> ("reservationId" IS NULL));

ALTER TABLE "DeskCode"
ADD CONSTRAINT "DeskCode_reservations_are_checkout_only_check"
CHECK ("reservationId" IS NULL OR "action" = 'CHECKOUT');

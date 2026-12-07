CREATE TYPE "CreditPenaltyReason" AS ENUM ('MISSED_PICKUP', 'OVERDUE_RETURN');

CREATE TABLE "CreditPenalty" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "loanId" INTEGER NOT NULL,
    "reason" "CreditPenaltyReason" NOT NULL,
    "points" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditPenalty_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CreditPenalty_points_check" CHECK ("points" > 0)
);

CREATE UNIQUE INDEX "CreditPenalty_loanId_reason_key" ON "CreditPenalty"("loanId", "reason");
CREATE INDEX "CreditPenalty_userId_createdAt_idx" ON "CreditPenalty"("userId", "createdAt");

ALTER TABLE "CreditPenalty"
ADD CONSTRAINT "CreditPenalty_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CreditPenalty"
ADD CONSTRAINT "CreditPenalty_loanId_fkey"
FOREIGN KEY ("loanId") REFERENCES "Loan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "EmailSignInToken" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailSignInToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmailSignInToken_tokenHash_key" ON "EmailSignInToken"("tokenHash");

-- CreateIndex
CREATE INDEX "EmailSignInToken_email_idx" ON "EmailSignInToken"("email");

-- CreateIndex
CREATE INDEX "EmailSignInToken_expiresAt_idx" ON "EmailSignInToken"("expiresAt");

CREATE TYPE "SupportConcernCategory" AS ENUM ('ACCOUNT', 'BORROWING', 'EQUIPMENT', 'OTHER');
CREATE TYPE "SupportConcernStatus" AS ENUM ('NEW', 'IN_REVIEW', 'WAITING_ON_USER', 'RESOLVED');

ALTER TYPE "NotificationType" ADD VALUE 'CONCERN_REPLY';
ALTER TYPE "NotificationType" ADD VALUE 'CONCERN_STATUS';

CREATE TABLE "SupportConcern" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "category" "SupportConcernCategory" NOT NULL,
    "subject" VARCHAR(120) NOT NULL,
    "status" "SupportConcernStatus" NOT NULL DEFAULT 'NEW',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SupportConcern_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SupportMessage" (
    "id" SERIAL NOT NULL,
    "concernId" INTEGER NOT NULL,
    "authorId" INTEGER NOT NULL,
    "body" VARCHAR(5000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SupportMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SupportConcern_userId_updatedAt_idx" ON "SupportConcern"("userId", "updatedAt");
CREATE INDEX "SupportConcern_status_updatedAt_idx" ON "SupportConcern"("status", "updatedAt");
CREATE INDEX "SupportMessage_concernId_createdAt_idx" ON "SupportMessage"("concernId", "createdAt");

ALTER TABLE "SupportConcern"
ADD CONSTRAINT "SupportConcern_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SupportMessage"
ADD CONSTRAINT "SupportMessage_concernId_fkey"
FOREIGN KEY ("concernId") REFERENCES "SupportConcern"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SupportMessage"
ADD CONSTRAINT "SupportMessage_authorId_fkey"
FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

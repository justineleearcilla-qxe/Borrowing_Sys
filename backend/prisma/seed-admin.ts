import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import { CATEGORIES } from "./seed-data";

const prisma = new PrismaClient();

async function main() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  const schoolEmailDomain = (
    process.env.SCHOOL_EMAIL_DOMAIN || "@my.cspc.edu.ph"
  )
    .trim()
    .toLowerCase();

  if (!schoolEmailDomain.startsWith("@")) {
    throw new Error("SCHOOL_EMAIL_DOMAIN must start with @");
  }
  if (!email || !password) {
    throw new Error("SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are required");
  }
  if (!email.endsWith(schoolEmailDomain)) {
    throw new Error(`SEED_ADMIN_EMAIL must end with ${schoolEmailDomain}`);
  }
  if (password.length < 12) {
    throw new Error("SEED_ADMIN_PASSWORD must be at least 12 characters");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.$transaction(async (transaction) => {
    const existingAdmin = await transaction.user.findFirst({
      where: { role: "ADMIN" },
      select: { id: true },
    });
    if (existingAdmin) {
      throw new Error("An administrator already exists; no account was changed");
    }

    const existingUser = await transaction.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existingUser) {
      throw new Error(
        "SEED_ADMIN_EMAIL is already registered; no account was changed",
      );
    }

    await transaction.user.create({
      data: {
        name: "Equipment Administrator",
        email,
        passwordHash,
        role: "ADMIN",
        status: "ACTIVE",
        department: "IT Services",
      },
    });

    for (const category of CATEGORIES) {
      await transaction.category.upsert({
        where: { slug: category.slug },
        update: {},
        create: category,
      });
    }
  });

  console.log(`Created initial administrator and default categories for ${email}`);
}

main()
  .catch((error: unknown) => {
    console.error("Administrator bootstrap failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

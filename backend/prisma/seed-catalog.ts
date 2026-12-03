import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { CATEGORIES } from "./seed-data";
import { IMAGE_URLS, ITEMS } from "./seed";

const prisma = new PrismaClient();

async function main() {
  await prisma.$transaction(async (transaction) => {
    const categoriesBySlug = new Map<string, number>();
    for (const category of CATEGORIES) {
      const savedCategory = await transaction.category.upsert({
        where: { slug: category.slug },
        update: {},
        create: category,
      });
      categoriesBySlug.set(category.slug, savedCategory.id);
    }

    for (const item of ITEMS) {
      const categoryId = categoriesBySlug.get(item.categorySlug);
      if (categoryId === undefined) {
        throw new Error(`Unknown category slug for demo item ${item.code}`);
      }

      await transaction.item.upsert({
        where: { code: item.code },
        update: { imageUrl: IMAGE_URLS[item.code] },
        create: {
          code: item.code,
          name: item.name,
          description: item.description,
          categoryId,
          totalQuantity: item.totalQuantity,
          availableQuantity: item.availableQuantity,
          condition: item.condition,
          status: item.status,
          department: item.department,
          imageUrl: IMAGE_URLS[item.code],
        },
      });
    }
  });

  console.log(
    `Demo catalog seed complete: ${CATEGORIES.length} categories and ${ITEMS.length} items.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error("Demo catalog seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

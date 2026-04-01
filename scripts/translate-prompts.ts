import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const BATCH_SIZE = 20;
const DEFAULT_DRY_RUN_LIMIT = 10;
const TRANSLATOR_MODEL = process.env.TRANSLATOR_MODEL || "gpt-4.1-mini";

interface TranslateResult {
  titleRu: string;
  contentRu: string;
}

function parseArgs() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const limitArg = args.find((arg) => arg.startsWith("--limit="));
  const limit = limitArg ? Number(limitArg.split("=")[1]) : undefined;

  if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) {
    throw new Error("--limit must be a positive number");
  }

  return { dryRun, limit };
}

async function translateToRussian(title: string, content: string, apiKey: string): Promise<TranslateResult> {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: TRANSLATOR_MODEL,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "Translate English prompt title/content to Russian. Preserve formatting, markdown, placeholders, and variables exactly. Return JSON with keys titleRu and contentRu.",
        },
        {
          role: "user",
          content: JSON.stringify({ title, content }),
        },
      ],
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Translation API error ${response.status}: ${body}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const rawContent = data.choices?.[0]?.message?.content;

  if (!rawContent) {
    throw new Error("Translation API returned empty content");
  }

  const parsed = JSON.parse(rawContent) as Partial<TranslateResult>;
  if (!parsed.titleRu || !parsed.contentRu) {
    throw new Error("Translation API returned invalid JSON payload");
  }

  return {
    titleRu: parsed.titleRu,
    contentRu: parsed.contentRu,
  };
}

async function main() {
  const { dryRun, limit } = parseArgs();
  const apiKey = process.env.TRANSLATOR_API_KEY;

  if (!apiKey) {
    throw new Error("TRANSLATOR_API_KEY is required");
  }

  const maxRecords = dryRun ? limit ?? DEFAULT_DRY_RUN_LIMIT : limit;

  const totalRemaining = await prisma.prompt.count({
    where: {
      OR: [{ titleRu: null }, { contentRu: null }],
    },
  });

  console.log(`Starting prompt translation. Remaining untranslated prompts: ${totalRemaining}`);
  if (dryRun) {
    console.log(`DRY RUN enabled. No DB writes. Max prompts to process: ${maxRecords ?? DEFAULT_DRY_RUN_LIMIT}`);
  }

  let processed = 0;
  let translated = 0;
  let skipped = 0;
  let failed = 0;

  while (true) {
    if (maxRecords !== undefined && processed >= maxRecords) {
      break;
    }

    const take = maxRecords !== undefined ? Math.min(BATCH_SIZE, maxRecords - processed) : BATCH_SIZE;
    if (take <= 0) {
      break;
    }

    const prompts = await prisma.prompt.findMany({
      where: {
        OR: [{ titleRu: null }, { contentRu: null }],
      },
      orderBy: { createdAt: "asc" },
      take,
      select: {
        id: true,
        title: true,
        content: true,
        titleRu: true,
        contentRu: true,
      },
    });

    if (prompts.length === 0) {
      break;
    }

    console.log(`\nProcessing batch of ${prompts.length} prompts...`);

    for (const prompt of prompts) {
      processed += 1;

      if (prompt.titleRu && prompt.contentRu) {
        skipped += 1;
        console.log(`[${processed}] SKIP ${prompt.id} (already translated)`);
        continue;
      }

      try {
        const result = await translateToRussian(prompt.title, prompt.content, apiKey);

        if (dryRun) {
          console.log(`[${processed}] DRY-RUN ${prompt.id}`);
          console.log(`  title: ${prompt.title}`);
          console.log(`  titleRu: ${result.titleRu}`);
        } else {
          await prisma.prompt.update({
            where: { id: prompt.id },
            data: {
              titleRu: prompt.titleRu ?? result.titleRu,
              contentRu: prompt.contentRu ?? result.contentRu,
            },
          });
          console.log(`[${processed}] OK ${prompt.id}`);
        }

        translated += 1;
      } catch (error) {
        failed += 1;
        console.error(`[${processed}] FAIL ${prompt.id}:`, error);
      }
    }

    console.log(`Batch done. Progress: processed=${processed}, translated=${translated}, skipped=${skipped}, failed=${failed}`);
  }

  console.log("\nTranslation finished.");
  console.log(`Summary: processed=${processed}, translated=${translated}, skipped=${skipped}, failed=${failed}, dryRun=${dryRun}`);
}

main()
  .catch((error) => {
    console.error("translate-prompts failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

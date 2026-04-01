-- Add Russian localization fields while keeping original English text
ALTER TABLE "prompts"
ADD COLUMN "titleRu" TEXT,
ADD COLUMN "contentRu" TEXT;

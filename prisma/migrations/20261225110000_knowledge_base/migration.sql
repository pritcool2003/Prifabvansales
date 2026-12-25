-- Knowledge base (2026-12-25): help articles in the app. Built-in articles come from server/content/knowledgeBase.js and are
-- written here on first use; an article an administrator has changed is never overwritten. Additive only.
CREATE TABLE "kb_articles" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title_en" TEXT NOT NULL,
    "title_ar" TEXT,
    "body_en" TEXT NOT NULL,
    "body_ar" TEXT,
    "keywords" TEXT NOT NULL DEFAULT '',
    "roles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "sort" INTEGER NOT NULL DEFAULT 100,
    "published" BOOLEAN NOT NULL DEFAULT true,
    "built_in" BOOLEAN NOT NULL DEFAULT false,
    "customised" BOOLEAN NOT NULL DEFAULT false,
    "content_hash" TEXT,
    "helpful" INTEGER NOT NULL DEFAULT 0,
    "not_helpful" INTEGER NOT NULL DEFAULT 0,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "kb_articles_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "kb_articles_slug_key" ON "kb_articles"("slug");
CREATE INDEX "kb_articles_published_category_sort_idx" ON "kb_articles"("published", "category", "sort");
-- Expression identical to TEXT in server/services/knowledgeBaseService.js.
CREATE INDEX "kb_articles_search_trgm_idx" ON "kb_articles" USING gin ((lower("title_en" || ' ' || coalesce("title_ar", '') || ' ' || "keywords" || ' ' || "body_en" || ' ' || coalesce("body_ar", ''))) gin_trgm_ops);

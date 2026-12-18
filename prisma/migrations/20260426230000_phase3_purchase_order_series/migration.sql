-- Removes the last Date.now()-based document number generator from core routes.
INSERT INTO "document_series" ("type", "branch", "prefix", "next_no", "padding", "active")
VALUES ('PO', 'MAIN', 'PO-25-', 1, 5, true)
ON CONFLICT ("type", "branch", "active") DO NOTHING;

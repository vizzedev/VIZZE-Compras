ALTER TABLE "cotacoes_importadas" ADD COLUMN "forma_pagamento" jsonb;--> statement-breakpoint
ALTER TABLE "notificacoes" ADD COLUMN "lida_por" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "versoes_orcamento" ADD COLUMN "formas_pagamento" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
UPDATE "notificacoes" SET "lida_por" = '["*"]'::jsonb WHERE "lida" = true;
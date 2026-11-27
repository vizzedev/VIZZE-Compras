ALTER TABLE "orcamentos" ADD COLUMN "nivel_urgencia" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "orcamentos" ADD COLUMN "etapa_obra" text;
ALTER TABLE "users" DROP CONSTRAINT "users_institution_matches_role";--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "institution_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_institution_matches_role" CHECK (("users"."role" = 'super_admin') = ("users"."institution_id" = '00000000-0000-4000-8000-000000000001'::uuid));
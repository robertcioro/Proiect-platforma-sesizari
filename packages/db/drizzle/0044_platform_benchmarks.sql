CREATE TABLE "platform_benchmarks" (
	"metric" text PRIMARY KEY NOT NULL,
	"institutions" integer NOT NULL,
	"mean" double precision NOT NULL,
	"p25" double precision NOT NULL,
	"p50" double precision NOT NULL,
	"p75" double precision NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);

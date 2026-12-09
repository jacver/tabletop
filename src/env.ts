import { z } from "zod";

/**
 * The ONLY module that reads environment variables. Add each variable to this
 * schema and its name to `.env.example`.
 *
 * There is deliberately no parsed module-level `env` singleton: on Cloudflare
 * Workers, bindings arrive per request, and in the browser there is no
 * environment at all, so parsing at import time would crash any module that
 * imports this one. Server code calls `parseEnv` with the runtime's source
 * (the Workers `env` binding, or `process.env` on a Node host) when it needs it.
 */
const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

export const envSchema = z.object({
	// Local tooling, tests and the seed CLI connect with this. On Workers the
	// connection string comes from the Hyperdrive binding instead (F03), so it
	// is optional here. An empty value (`DATABASE_URL=` as in .env.example)
	// counts as unset, so `requireDatabaseUrl` can explain what to do.
	DATABASE_URL: z.preprocess(
		(value) => (value === "" ? undefined : value),
		postgresUrl.optional(),
	),
	// Cloudflare Hyperdrive binding (Workers only). Zod reads
	// `connectionString` off the binding object and drops the rest.
	HYPERDRIVE: z.object({ connectionString: postgresUrl }).optional(),
	// The deployed commit, set with `wrangler deploy --var GIT_SHA:<sha>`.
	GIT_SHA: z.string().min(1).optional(),
	// SPIKE (F03, Scope 9): removed with the spike route before merge.
	SPIKE_TOKEN: z.string().min(32).optional(),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: object): Env {
	return envSchema.parse(source);
}

/** `env.DATABASE_URL`, or a helpful error when it isn't set. */
export function requireDatabaseUrl(env: Env): string {
	if (!env.DATABASE_URL) {
		throw new Error(
			"DATABASE_URL is not set. Start Postgres with `pnpm db:up` and copy .env.example to .env (see README).",
		);
	}
	return env.DATABASE_URL;
}

/**
 * The connection string the app server uses: Hyperdrive's when the binding is
 * present (Workers), else `DATABASE_URL` (a Node host).
 */
export function requireConnectionString(env: Env): string {
	const connectionString = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
	if (!connectionString) {
		throw new Error(
			"No database connection: set the HYPERDRIVE binding or DATABASE_URL.",
		);
	}
	return connectionString;
}

import { env } from "cloudflare:workers";
import { type Env, parseEnv } from "../env.ts";

/**
 * The one module that imports `cloudflare:workers`. Call `getEnv()` inside a
 * handler, per request: never parse at module scope or cache the result.
 * A Node host replaces this file with `parseEnv(process.env)`.
 */
export function getEnv(): Env {
	return parseEnv(env);
}

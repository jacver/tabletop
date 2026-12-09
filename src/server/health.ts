import { sql } from "drizzle-orm";
import { Client } from "pg";
import { createDb } from "../db/client.ts";
import { type Env, requireConnectionString } from "../env.ts";

/**
 * `GET /api/health`: 200 when Postgres answers `select 1`, else 503. The body
 * holds only the status and the deployed commit; the cause of a failure goes
 * to the logs, never to the response.
 */
export async function checkHealth(env: Env): Promise<Response> {
	const sha = env.GIT_SHA ?? "unknown";
	let client: Client | undefined;
	try {
		// A new client per call: on Workers, Hyperdrive does the pooling and
		// module-level connections don't survive between requests.
		client = new Client({
			connectionString: requireConnectionString(env),
			connectionTimeoutMillis: 5000,
		});
		await client.connect();
		await createDb(client).execute(sql`select 1`);
		return json(200, { status: "ok", sha });
	} catch (error) {
		console.error("health check failed", error);
		return json(503, { status: "error", sha });
	} finally {
		try {
			await client?.end();
		} catch {
			// The response is already decided; a failed close can't change it.
		}
	}
}

function json(status: number, body: { status: string; sha: string }) {
	return Response.json(body, {
		status,
		headers: { "Cache-Control": "no-store" },
	});
}

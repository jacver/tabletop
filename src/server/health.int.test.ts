import { describe, expect, inject, it, vi } from "vitest";
import { parseEnv } from "../env.ts";
import { checkHealth } from "./health.ts";

const UNREACHABLE = "postgres://nobody:nothing@127.0.0.1:1/none";

describe("health", () => {
	it("health route returns ok and a commit sha", async () => {
		const env = parseEnv({
			DATABASE_URL: inject("testDatabaseUrl"),
			GIT_SHA: "abc1234",
		});
		const response = await checkHealth(env);
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toEqual({ status: "ok", sha: "abc1234" });
	});

	it("health route returns 503 when the database is unreachable", async () => {
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const env = parseEnv({ DATABASE_URL: UNREACHABLE, GIT_SHA: "abc1234" });
			const response = await checkHealth(env);
			expect(response.status).toBe(503);
			expect(response.headers.get("cache-control")).toBe("no-store");
			// Only status and sha: no error message, host or stack in the body.
			expect(await response.json()).toEqual({
				status: "error",
				sha: "abc1234",
			});
			// The cause goes to the logs (Workers Logs on staging) instead.
			expect(logged).toHaveBeenCalledTimes(1);
		} finally {
			logged.mockRestore();
		}
	});

	it("health route returns 503 when no connection string is set", async () => {
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const response = await checkHealth(parseEnv({}));
			expect(response.status).toBe(503);
			expect(await response.json()).toEqual({
				status: "error",
				sha: "unknown",
			});
		} finally {
			logged.mockRestore();
		}
	});

	it("health route uses the hyperdrive connection string when present", async () => {
		// DATABASE_URL points nowhere: only the Hyperdrive string can succeed.
		const env = parseEnv({
			HYPERDRIVE: { connectionString: inject("testDatabaseUrl") },
			DATABASE_URL: UNREACHABLE,
		});
		const response = await checkHealth(env);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: "ok", sha: "unknown" });
	});
});

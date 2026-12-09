import { describe, expect, it } from "vitest";
import { parseEnv, requireConnectionString, requireDatabaseUrl } from "./env";

describe("env", () => {
	it("env parses an empty environment without throwing", () => {
		expect(() => parseEnv({})).not.toThrow();
	});

	it("env accepts a postgres DATABASE_URL", () => {
		for (const url of [
			"postgres://tabletop:tabletop@localhost:5432/tabletop",
			"postgresql://tabletop:tabletop@localhost:5432/tabletop",
		]) {
			expect(parseEnv({ DATABASE_URL: url }).DATABASE_URL).toBe(url);
		}
	});

	it("env rejects a DATABASE_URL that is not a postgres url", () => {
		expect(() =>
			parseEnv({ DATABASE_URL: "http://localhost:5432/tabletop" }),
		).toThrow();
		expect(() => parseEnv({ DATABASE_URL: "not a url" })).toThrow();
	});

	it("requireDatabaseUrl throws a helpful error when DATABASE_URL is missing", () => {
		expect(() => requireDatabaseUrl(parseEnv({}))).toThrow(
			/DATABASE_URL is not set\. Start Postgres with `pnpm db:up`/,
		);
		// `DATABASE_URL=` copied from .env.example without a value.
		expect(() => requireDatabaseUrl(parseEnv({ DATABASE_URL: "" }))).toThrow(
			/DATABASE_URL is not set/,
		);
		const url = "postgres://tabletop:tabletop@localhost:5432/tabletop";
		expect(requireDatabaseUrl(parseEnv({ DATABASE_URL: url }))).toBe(url);
	});

	it("env accepts a hyperdrive binding with a postgres connection string", () => {
		const url = "postgres://user:pass@hyperdrive.local:5432/tabletop";
		// Workers passes the binding object; Zod reads its property.
		const binding = { connectionString: url, host: "hyperdrive.local" };
		expect(parseEnv({ HYPERDRIVE: binding }).HYPERDRIVE?.connectionString).toBe(
			url,
		);
	});

	it("env rejects a hyperdrive binding without a postgres connection string", () => {
		expect(() => parseEnv({ HYPERDRIVE: {} })).toThrow();
		expect(() =>
			parseEnv({ HYPERDRIVE: { connectionString: "http://example.test/db" } }),
		).toThrow();
	});

	it("requireConnectionString prefers hyperdrive over DATABASE_URL", () => {
		const hyperdrive = "postgres://user:pass@hyperdrive.local:5432/tabletop";
		const direct = "postgres://tabletop:tabletop@localhost:5432/tabletop";
		expect(
			requireConnectionString(
				parseEnv({
					HYPERDRIVE: { connectionString: hyperdrive },
					DATABASE_URL: direct,
				}),
			),
		).toBe(hyperdrive);
		expect(requireConnectionString(parseEnv({ DATABASE_URL: direct }))).toBe(
			direct,
		);
	});

	it("requireConnectionString throws when neither is set", () => {
		expect(() => requireConnectionString(parseEnv({}))).toThrow(
			"No database connection: set the HYPERDRIVE binding or DATABASE_URL.",
		);
	});
});

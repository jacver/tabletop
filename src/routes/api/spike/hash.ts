// SPIKE (F03, Scope 9): measures password-hash cost on Workers. Temporary:
// removed with `SPIKE_TOKEN` and `better-auth` before the PR merges.
// biome-ignore lint/correctness/noNodejsModules: spike measures workerd's native scrypt
import { scrypt } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { hashPassword } from "better-auth/crypto";
import { getEnv } from "@/server/worker-env";

const PASSWORD = "spike-password-not-a-secret";

// OWASP's minimum at the same 32 MiB as Better Auth's default: N=2^15, r=8, p=3.
const OWASP = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

function owaspHash(): Promise<Buffer> {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	return new Promise((resolve, reject) => {
		scrypt(PASSWORD, salt, 64, OWASP, (error, key) =>
			error ? reject(error) : resolve(key),
		);
	});
}

async function digest(value: string): Promise<Uint8Array> {
	return new Uint8Array(
		await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
	);
}

/** Compares SHA-256 digests, so the comparison doesn't leak the token. */
async function tokenMatches(expected: string, given: string | null) {
	if (given === null) return false;
	const [a, b] = await Promise.all([digest(expected), digest(given)]);
	let difference = 0;
	for (let i = 0; i < a.length; i++) difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
	return difference === 0;
}

const notFound = () => new Response("Not Found", { status: 404 });

export const Route = createFileRoute("/api/spike/hash")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				const token = getEnv().SPIKE_TOKEN;
				if (
					!token ||
					!(await tokenMatches(token, request.headers.get("X-Spike-Token")))
				) {
					return notFound();
				}
				const config =
					new URL(request.url).searchParams.get("config") ?? "default";
				if (config !== "default" && config !== "owasp") return notFound();

				const start = performance.now();
				if (config === "owasp") await owaspHash();
				else await hashPassword(PASSWORD);
				const inWorkerMs = performance.now() - start;

				return Response.json(
					{ config, inWorkerMs },
					{ headers: { "Cache-Control": "no-store" } },
				);
			},
		},
	},
});

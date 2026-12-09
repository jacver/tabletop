import { expect, test } from "@playwright/test";

// Runs against `vite preview`, which serves the built Worker in workerd, so a
// passing test proves `pg` + `nodejs_compat` work in the real runtime.
test("health endpoint answers ok from the workers runtime", async ({
	request,
}) => {
	const response = await request.get("/api/health");
	expect(response.status()).toBe(200);
	expect(response.headers()["cache-control"]).toBe("no-store");
	expect(await response.json()).toEqual({ status: "ok", sha: "dev" });
});

test("responses carry x-robots-tag noindex", async ({ request }) => {
	// Static assets get the header from public/_headers, which `vite preview`
	// doesn't apply; the staging smoke test covers those.
	for (const path of ["/", "/api/health"]) {
		const response = await request.get(path);
		expect(response.ok(), path).toBe(true);
		expect(response.headers()["x-robots-tag"], path).toBe("noindex");
	}
});

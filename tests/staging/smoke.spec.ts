import { expect, test } from "@playwright/test";
import { APP_NAME } from "../../src/config/app";

test("staging smoke test loads the home page over https", async ({ page }) => {
	const response = await page.goto("/");
	expect(response?.status()).toBe(200);
	expect(new URL(page.url()).protocol).toBe("https:");
	await expect(
		page.getByRole("heading", { level: 1, name: APP_NAME }),
	).toBeVisible();
	await expect(page).toHaveTitle(APP_NAME);
});

test("responses on staging carry x-robots-tag noindex", async ({
	page,
	request,
}) => {
	await page.goto("/");
	// A static asset: served without the Worker, so public/_headers sets it.
	const stylesheet = await page
		.locator('link[rel="stylesheet"]')
		.first()
		.getAttribute("href");
	expect(stylesheet).toBeTruthy();

	for (const path of ["/", "/api/health", stylesheet ?? ""]) {
		const response = await request.get(path);
		expect(response.ok(), path).toBe(true);
		expect(response.headers()["x-robots-tag"], path).toBe("noindex");
	}
});

test("staging health shows the deployed commit sha", async ({ request }) => {
	const expectedSha = process.env.EXPECTED_SHA;
	test.skip(!expectedSha, "EXPECTED_SHA is not set (manual run)");

	const response = await request.get("/api/health");
	expect(response.status()).toBe(200);
	expect(await response.json()).toEqual({ status: "ok", sha: expectedSha });
});

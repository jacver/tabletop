import { defineConfig, devices } from "@playwright/test";

// Smoke tests against the deployed staging Worker; `deploy-staging` in CI runs
// them after each deploy. No webServer: the server is already out there.
const baseURL = process.env.STAGING_URL;
if (!baseURL) {
	throw new Error(
		"STAGING_URL is not set. Run `STAGING_URL=https://<staging host> pnpm e2e:staging`.",
	);
}

export default defineConfig({
	testDir: "tests/staging",
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 2 : 0,
	reporter: process.env.CI
		? [
				["github"],
				["html", { open: "never", outputFolder: "playwright-report-staging" }],
			]
		: "list",
	use: {
		baseURL,
		trace: "on-first-retry",
	},
	projects: [
		{ name: "staging-chromium", use: { ...devices["Desktop Chrome"] } },
	],
});

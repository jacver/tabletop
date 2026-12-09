/// <reference types="vitest/config" />
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Modes: `pnpm build:spa` runs `vite build --mode spa`, a client-only static
// build (used by the mobile shell in Phase 5); Vitest runs in mode `test`.
// All SSR/SPA differences live here.
export default defineConfig(({ mode }) => {
	const isSpa = mode === "spa";
	const isTest = mode === "test";

	return {
		resolve: {
			tsconfigPaths: true,
			// `cloudflare:workers` only exists in workerd; unit tests that import
			// the route tree reach the one module that imports it.
			alias: isTest
				? {
						"cloudflare:workers": new URL(
							"./src/test/cloudflare-workers-stub.ts",
							import.meta.url,
						).pathname,
					}
				: undefined,
		},
		plugins: [
			// Builds the server for Cloudflare Workers and runs `dev`/`preview` in
			// workerd. Stays on in SPA mode: the SPA build still prerenders its
			// shell through the SSR environment, which imports `cloudflare:workers`.
			!isTest && cloudflare({ viteEnvironment: { name: "ssr" } }),
			tailwindcss(),
			// The Start plugin builds the SSR/server bundles; unit tests render
			// components directly and don't need it.
			!isTest &&
				tanstackStart({
					// Colocated tests live next to routes; keep them out of the tree.
					router: { routeFileIgnorePattern: "\\.test\\.tsx?$" },
					...(isSpa && {
						spa: { enabled: true, prerender: { outputPath: "/index.html" } },
					}),
				}),
			viteReact(),
		],
		build: isSpa ? { outDir: "dist-spa" } : undefined,
		test: {
			// `pnpm test` runs both projects; `--project unit` needs no database.
			// A test that touches Postgres is named `*.int.test.ts`.
			projects: [
				{
					extends: true,
					test: {
						name: "unit",
						environment: "jsdom",
						include: ["src/**/*.test.{ts,tsx}"],
						exclude: ["src/**/*.int.test.ts"],
						setupFiles: ["./src/test/setup.ts"],
					},
				},
				{
					extends: true,
					test: {
						name: "integration",
						environment: "node",
						include: ["src/**/*.int.test.ts"],
						globalSetup: ["./src/test/db-global-setup.ts"],
					},
				},
			],
		},
	};
});

import {
	createCsrfMiddleware,
	createMiddleware,
	createStart,
} from "@tanstack/react-start";

/** Staging must stay out of search engines: tag every Worker response. */
const noindex = createMiddleware().server(async ({ next }) => {
	const result = await next();
	result.response.headers.set("X-Robots-Tag", "noindex");
	return result;
});

// Start installs its CSRF middleware for server functions only when there is
// no `src/start.ts`; defining this file turns that off, so add it back.
const csrf = createCsrfMiddleware({
	filter: (ctx) => ctx.handlerType === "serverFn",
});

export const startInstance = createStart(() => ({
	requestMiddleware: [noindex, csrf],
}));

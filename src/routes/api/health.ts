import { createFileRoute } from "@tanstack/react-router";
import { checkHealth } from "@/server/health";
import { getEnv } from "@/server/worker-env";

export const Route = createFileRoute("/api/health")({
	server: {
		handlers: {
			GET: () => checkHealth(getEnv()),
		},
	},
});

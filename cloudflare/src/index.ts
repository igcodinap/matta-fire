import { DurableObject } from "cloudflare:workers";
import { httpsRedirect, toContainerRequest } from "./forward";

// Port the Go server listens on (backend/main.go, PORT default).
const PORT = 8081;
// The backend keeps the 48-hour fire window and the WebSocket hub in memory,
// so all traffic goes to one container instance.
const INSTANCE_NAME = "main";
// 1 GiB / 1/4 vCPU. "lite" (256 MiB, 1/16 vCPU) is cheaper but leaves little
// CPU for JSON encoding when many people open the map during a large fire.
const INSTANCE_TYPE = "basic";
// The cron trigger pings every 5 minutes, so the container never reaches this
// timeout and the FIRMS poller keeps running between visitors.
const INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000;
const READINESS_ATTEMPTS = 150;
// Storage key for the image the running container was started from.
const STARTED_IMAGE_KEY = "startedImage";

export class FireMonitor extends DurableObject<Env> {
	private starting: Promise<void> | undefined;
	private monitoring: Promise<void> | undefined;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		const container = ctx.container;
		if (container?.running) {
			// A deploy restarts this Durable Object but not its container, and a
			// Durable Object-managed container only takes a new image in start().
			// The cron keeps the container running, so replace it here when the
			// deployed image differs from the one it was started from.
			void ctx
				.blockConcurrencyWhile(async () => {
					const startedImage = await ctx.storage.get<string>(STARTED_IMAGE_KEY);
					if (startedImage === container.images.base) {
						await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
						this.observeExit();
						return false;
					}
					console.log(
						`Replacing container started from ${startedImage ?? "an unrecorded image"} with ${container.images.base}`,
					);
					await container.destroy();
					return true;
				})
				.then((replaced) => {
					if (replaced) ctx.waitUntil(this.ensureStarted());
				});
		}
	}

	async fetch(request: Request): Promise<Response> {
		await this.ensureStarted();
		return this.ctx.container!.getTcpPort(PORT).fetch(toContainerRequest(request));
	}

	// Share startup across concurrent requests, including after a failed attempt.
	private ensureStarted(): Promise<void> {
		this.starting ??= this.startAndWaitForPort().finally(() => {
			this.starting = undefined;
		});
		return this.starting;
	}

	private async startAndWaitForPort(): Promise<void> {
		const container = this.ctx.container!;
		if (!container.running) {
			const apiKey = this.env.NASA_FIRMS_API_KEY?.trim();
			if (!apiKey) throw new Error("NASA_FIRMS_API_KEY secret is not set");
			container.start({
				image: container.images.base,
				instance: INSTANCE_TYPE,
				// The backend fetches NASA FIRMS, Open-Meteo and ESA WorldCover.
				enableInternet: true,
				env: {
					NASA_FIRMS_API_KEY: apiKey,
					PORT: String(PORT),
				},
			});
			await this.ctx.storage.put(STARTED_IMAGE_KEY, container.images.base);
		}
		this.observeExit();
		await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);

		// running means startup was requested, not that the HTTP server is ready.
		// The Go server listens before its first FIRMS fetch finishes, and
		// /api/health answers 200 while providers are still loading.
		const port = container.getTcpPort(PORT);
		for (let attempt = 0; attempt < READINESS_ATTEMPTS; attempt++) {
			try {
				const response = await port.fetch("http://container/api/health", {
					signal: AbortSignal.timeout(1000),
				});
				await response.body?.cancel();
				if (response.ok) return;
			} catch {
				// The port may not be listening yet. Retry the readiness probe only.
			}
			await scheduler.wait(200);
		}
		throw new Error(`Container did not become ready on port ${PORT}`);
	}

	private observeExit(): void {
		if (this.monitoring) return;
		this.monitoring = this.ctx
			.container!.monitor()
			.then(() => console.log("Container exited"))
			.catch((error: unknown) => console.error("Container failed:", error))
			.finally(() => {
				this.monitoring = undefined;
			});
		this.ctx.waitUntil(this.monitoring);
	}
}

function monitor(env: Env) {
	return env.FIRE_MONITOR.getByName(INSTANCE_NAME);
}

export default {
	async fetch(request, env): Promise<Response> {
		const redirect = httpsRedirect(request);
		if (redirect) return redirect;
		try {
			return await monitor(env).fetch(request);
		} catch (error) {
			console.error("Container request failed:", error);
			return new Response(
				"Servicio temporalmente no disponible. Intenta nuevamente en unos segundos.",
				{
					status: 503,
					headers: {
						"content-type": "text/plain; charset=utf-8",
						"retry-after": "15",
						"cache-control": "no-store",
					},
				},
			);
		}
	},

	async scheduled(_controller, env): Promise<void> {
		const response = await monitor(env).fetch("http://container/api/health");
		const body = await response.text();
		if (!response.ok) {
			throw new Error(`Health check returned ${response.status}: ${body.slice(0, 200)}`);
		}
	},
} satisfies ExportedHandler<Env>;

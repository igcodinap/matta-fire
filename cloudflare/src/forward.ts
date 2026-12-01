// Builds the request sent to the container's port from a public request.
//
// The container sees Host "container", so the backend's Origin == Host check
// (backend/transport.go) would reject every WebSocket from the real site.
// This runs that same-origin check against the public URL and drops Origin for
// same-origin requests, which the backend already treats as allowed.
// Cross-origin requests keep Origin and are still rejected by the backend.
export function toContainerRequest(request: Request): Request {
	const publicUrl = new URL(request.url);
	const url = new URL(publicUrl.pathname + publicUrl.search, "http://container");

	const forwarded = new Request(url, request);
	forwarded.headers.delete("host");
	const origin = forwarded.headers.get("origin");
	if (origin !== null && isSameOrigin(origin, publicUrl)) {
		forwarded.headers.delete("origin");
	}
	return forwarded;
}

function isSameOrigin(origin: string, publicUrl: URL): boolean {
	try {
		return new URL(origin).origin === publicUrl.origin;
	} catch {
		return false;
	}
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// Cloudflare also serves the custom domain over plain HTTP. Railway redirected
// those requests to HTTPS, so keep doing that; local `wrangler dev` stays HTTP.
export function httpsRedirect(request: Request): Response | null {
	const url = new URL(request.url);
	if (url.protocol !== "http:" || LOCAL_HOSTS.has(url.hostname)) return null;
	url.protocol = "https:";
	return Response.redirect(url.toString(), 301);
}

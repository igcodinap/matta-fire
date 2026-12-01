import assert from "node:assert/strict";
import { test } from "node:test";
import { httpsRedirect, toContainerRequest } from "./forward.ts";

const wsHeaders = {
	upgrade: "websocket",
	connection: "Upgrade",
	"sec-websocket-version": "13",
	"sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
};

test("targets the container and keeps path and query", () => {
	const out = toContainerRequest(
		new Request("https://forestaleschile.org/api/fires?days=2"),
	);
	assert.equal(out.url, "http://container/api/fires?days=2");
	const local = toContainerRequest(new Request("http://localhost:8787/ws"));
	assert.equal(local.url, "http://container/ws");
});

test("drops Origin on same-origin WebSocket upgrades", () => {
	const out = toContainerRequest(
		new Request("https://forestaleschile.org/ws", {
			headers: { ...wsHeaders, origin: "https://forestaleschile.org" },
		}),
	);
	assert.equal(out.headers.get("origin"), null);
	assert.equal(out.headers.get("upgrade"), "websocket");
	assert.equal(out.headers.get("sec-websocket-key"), wsHeaders["sec-websocket-key"]);
});

test("keeps Origin from other sites so the backend rejects them", () => {
	for (const origin of [
		"https://evil.example",
		"http://forestaleschile.org",
		"https://forestaleschile.org.evil.example",
		"null",
	]) {
		const out = toContainerRequest(
			new Request("https://forestaleschile.org/ws", {
				headers: { ...wsHeaders, origin },
			}),
		);
		assert.equal(out.headers.get("origin"), origin);
	}
});

test("redirects public HTTP to HTTPS and keeps path and query", () => {
	const res = httpsRedirect(new Request("http://forestaleschile.org/api/fires?days=2"));
	assert.equal(res?.status, 301);
	assert.equal(res?.headers.get("location"), "https://forestaleschile.org/api/fires?days=2");
});

test("does not redirect HTTPS or local development", () => {
	assert.equal(httpsRedirect(new Request("https://forestaleschile.org/")), null);
	assert.equal(httpsRedirect(new Request("http://localhost:8787/ws")), null);
	assert.equal(httpsRedirect(new Request("http://127.0.0.1:8787/")), null);
});

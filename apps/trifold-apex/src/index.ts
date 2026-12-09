import { earlyAccess, type Mailer, type RateLimiter } from "./early-access";

export type ApexEnv = {
	/** The canonical host, e.g. books.trifold.app. */
	APEX: string;
	/**
	 * The site's old host, e.g. trifold.app, served the same as the apex until it is handed to another app. Unset: it is
	 * one more host that redirects to the apex.
	 */
	LEGACY_APEX?: string;
	/** The domain the early-access email is sent from, e.g. trifold.app (the zone onboarded for Email Routing). */
	MAIL_DOMAIN: string;
	/** The Pages production host the apex serves, e.g. tfd-ledger.pages.dev. */
	ORIGIN: string;
	/** The early-access form's destination: a verified Email Routing address, kept as a secret (not in this public repo). */
	EARLY_ACCESS_TO?: string;
	/** Per-IP limit on early-access posts (Workers Rate Limiting). */
	EARLY_ACCESS_LIMIT?: RateLimiter;
};

/** The early-access form's endpoint on the apex (apps/trifold-site/src/routes/early-access). */
export const EARLY_ACCESS_PATH = "/api/early-access";

type Fetcher = (request: Request) => Promise<Response>;

/** Hop-by-hop and edge headers that must not be forwarded to the origin as if the visitor sent them to it. */
const DROPPED_REQUEST_HEADERS = [
	"host",
	"cf-connecting-ip",
	"x-forwarded-host",
	"x-real-ip",
];

/**
 * Plain http on any host: 301 to https, before anything else (a served host keeps its host). POST /api/early-access on
 * a served host: the early-access form, sent on by email, taken only from that host's own origin. Any other host: 301
 * to the same path on the apex. The apex and the legacy apex: the same request
 * against the Pages origin, answered as is (status, headers and body), with redirects passed back to the browser
 * rather than followed, and any redirect to the origin's own host rewritten to https on the host that was asked.
 */
export const handle = async (
	request: Request,
	env: ApexEnv,
	upstream: Fetcher = fetch,
	mailer?: Mailer,
): Promise<Response> => {
	const url = new URL(request.url);
	const served = url.hostname === env.APEX || url.hostname === env.LEGACY_APEX;
	if (url.protocol === "http:") {
		const host = served ? url.hostname : env.APEX;
		return Response.redirect(
			`https://${host}${url.pathname}${url.search}`,
			301,
		);
	}
	if (!served) {
		return Response.redirect(
			`https://${env.APEX}${url.pathname}${url.search}`,
			301,
		);
	}
	if (url.pathname === EARLY_ACCESS_PATH)
		return earlyAccess(request, {
			origin: `https://${url.hostname}`,
			from: `early-access@${env.MAIL_DOMAIN}`,
			to: env.EARLY_ACCESS_TO,
			mailer,
			limiter: env.EARLY_ACCESS_LIMIT,
		});
	const target = new URL(url.pathname + url.search, `https://${env.ORIGIN}`);
	const headers = new Headers(request.headers);
	for (const name of DROPPED_REQUEST_HEADERS) headers.delete(name);
	const response = await upstream(
		new Request(target, {
			method: request.method,
			headers,
			body: request.body,
			redirect: "manual",
		}),
	);
	const location = response.headers.get("location");
	if (location === null) return response;
	const rewritten = new URL(location, target);
	if (rewritten.hostname !== env.ORIGIN) return response;
	rewritten.protocol = "https:";
	rewritten.hostname = url.hostname;
	const out = new Response(response.body, response);
	out.headers.set("location", rewritten.toString());
	return out;
};

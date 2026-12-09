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
	/** The receipt verifier's host, e.g. verify.trifold.app. Until its own app ships it points at the site's /verify. */
	VERIFY: string;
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
 * Plain http on any host: 301 to https, before anything else (verify.<apex> keeps its host, so its own 302 still
 * decides where it goes, and the legacy apex keeps its host). POST /api/early-access on a served host: the early-access
 * form, sent on by email, taken only from that host's own origin. verify host: 302 to the site's /verify on the apex,
 * for now. Any other host (www, say): 301 to the same path on the legacy apex while it is served, else the apex. The
 * apex and the legacy apex: the same request against the Pages origin, answered as is (status, headers and body), with redirects passed back to the browser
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
	// www and any other host land where they always have: the legacy apex while it is served, then the apex.
	const fallback = env.LEGACY_APEX ?? env.APEX;
	if (url.protocol === "http:") {
		const host =
			served || url.hostname === env.VERIFY ? url.hostname : fallback;
		return Response.redirect(
			`https://${host}${url.pathname}${url.search}`,
			301,
		);
	}
	if (url.hostname === env.VERIFY) {
		// No production keys are published yet, so there is no keys file to serve.
		if (url.pathname.startsWith("/.well-known/")) {
			return new Response("Not found", {
				status: 404,
				headers: { "Cache-Control": "no-store" },
			});
		}
		// 302, not 301: browsers cache a 301 for good, and this host gets its own verifier app (PLAN.md section 8). The
		// query (`?r=<receipt>`) carries over, and a `#r=` fragment stays in the browser, which keeps it across the hop.
		return new Response(null, {
			status: 302,
			headers: {
				location: `https://${env.APEX}/verify${url.search}`,
				"Cache-Control": "no-store",
			},
		});
	}
	if (!served) {
		return Response.redirect(
			`https://${fallback}${url.pathname}${url.search}`,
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

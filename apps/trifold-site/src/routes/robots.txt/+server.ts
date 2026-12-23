import { HIDDEN_FROM_SEARCH, SITE_ORIGIN } from "#lib/config";

export const prerender = true;

export const GET = () =>
	new Response(
		// Crawling stays allowed while the site is hidden: a crawler must fetch a page to see its noindex.
		`# Agents: start at ${SITE_ORIGIN}/llms.txt (every page as markdown, with what is shipped and what is not).\nUser-agent: *\nAllow: /\n${HIDDEN_FROM_SEARCH ? "" : `\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`}`,
		{
			headers: { "content-type": "text/plain; charset=utf-8" },
		},
	);

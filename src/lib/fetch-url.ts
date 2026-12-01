import "server-only";
import { lookup } from "node:dns/promises";
import net from "node:net";
import * as cheerio from "cheerio";
import { UserError } from "@/lib/api";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 15_000;
/** One retry is cheap; job pages 404 and 503 for a second while a cache warms. */
const RETRY_DELAYS_MS = [500, 1500];
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const REQUEST_HEADERS = {
  "user-agent": "CVStudio/1.0 (+job description reader)",
  accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
};
const BLOCK_TAGS =
  "p,div,li,ul,ol,br,h1,h2,h3,h4,h5,h6,tr,table,section,article,blockquote,dd,dt,figure,figcaption,hr";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPrivateAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const parts = address.split(".").map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase();
    return (
      lower === "::1" ||
      lower === "::" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe80") ||
      lower.startsWith("::ffff:127.") ||
      lower.startsWith("::ffff:10.") ||
      lower.startsWith("::ffff:192.168.")
    );
  }
  return true;
}

async function assertPublicUrl(url: URL): Promise<void> {
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new UserError("Only http and https links are supported.");
  }
  if (url.username || url.password) throw new UserError("Links with credentials are not supported.");
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length) throw new UserError("Could not resolve that host.");
  if (addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new UserError("That link points to a private address and cannot be fetched.");
  }
}

type FetchedPage = { response: Response; url: URL };

async function fetchOnce(start: URL): Promise<FetchedPage> {
  let current = start;
  for (let attempt = 0; attempt <= MAX_REDIRECTS; attempt += 1) {
    await assertPublicUrl(current);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(current, {
        redirect: "manual",
        signal: controller.signal,
        headers: REQUEST_HEADERS,
      });
    } finally {
      clearTimeout(timer);
    }
    if (REDIRECT_CODES.has(response.status)) {
      const location = response.headers.get("location");
      if (!location) return { response, url: current };
      await response.body?.cancel();
      current = new URL(location, current);
      continue;
    }
    return { response, url: current };
  }
  throw new UserError("That link redirects too many times. Paste the job text instead.");
}

/**
 * A 404 on a posting is usually a cold cache or a half-deployed page, not a
 * missing job, so it gets one cheap retry. Server errors and throttling get the
 * full budget; a refused page (403) or a bad scheme is answered at once.
 */
function retryBudget(status: number): number {
  if (status === 404) return 1;
  if (status === 408 || status === 425 || status === 429 || status >= 500) {
    return RETRY_DELAYS_MS.length;
  }
  return 0;
}

async function fetchPage(url: URL): Promise<FetchedPage> {
  let last: FetchedPage | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    if (attempt > 0) await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 0);
    try {
      const page = await fetchOnce(url);
      if (page.response.ok || attempt >= retryBudget(page.response.status)) return page;
      await page.response.body?.cancel();
      last = page;
    } catch (error) {
      // A private address or a bad scheme will not fix itself on a retry.
      if (error instanceof UserError) throw error;
      lastError = error;
    }
  }
  if (last) return last;
  const cause = (lastError as { cause?: { code?: string } } | null)?.cause?.code;
  throw new UserError(
    `Could not reach that site${cause ? ` (${cause})` : ""}. Paste the job text instead.`,
  );
}

/** Titles that name the page type instead of the job; the heading is better. */
const GENERIC_TITLES =
  /^(job|jobs|job description|job details|job posting|job opening|position|opening|apply|home|careers?|untitled)$/i;

function pickTitle($: cheerio.CheerioAPI): string {
  const normalise = (value: string | undefined) => (value || "").replace(/\s+/g, " ").trim();
  const og = normalise($("meta[property='og:title']").attr("content"));
  const pageTitle = normalise($("title").first().text());
  const headings = $("h1, h2")
    .map((_, element) => normalise($(element).text()))
    .get()
    .filter(Boolean);
  const candidates = [og, ...headings, pageTitle];
  return candidates.find((value) => !GENERIC_TITLES.test(value)) || candidates.find(Boolean) || "";
}

/**
 * Cheerio's `.text()` glues block elements together, which turns headings and
 * bullets into one wall of words. Mark the block boundaries first so the model
 * gets paragraphs and list items back.
 */
function readableText($: cheerio.CheerioAPI): string {
  $("li").each((_, element) => {
    $(element).prepend("- ");
  });
  $("br").replaceWith("\n");
  $(BLOCK_TAGS).each((_, element) => {
    $(element).append("\n");
  });

  const candidates = ["main", "article", "[role='main']", ".job-description", "#job-description", ".content"];
  let bestText = $("body").text();
  let bestLength = 0;
  for (const selector of candidates) {
    const node = $(selector).first();
    if (!node.length) continue;
    const text = node.text();
    const length = text.trim().length;
    if (length > bestLength) {
      bestText = text;
      bestLength = length;
    }
  }

  return bestText
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n")
    .trim();
}

type AshbyPosting = {
  id?: string;
  title?: string;
  descriptionPlain?: string;
  descriptionHtml?: string;
  location?: string;
};

/** The board slug, from an embedded widget or a jobs.ashbyhq.com link. */
function ashbyBoard(url: URL, html: string): string | null {
  if (url.hostname === "jobs.ashbyhq.com") {
    const segment = url.pathname.split("/").filter(Boolean)[0];
    if (segment) return decodeURIComponent(segment);
  }
  const embedded = html.match(/jobs\.ashbyhq\.com\/([^"']+?)\/embed/);
  return embedded?.[1] ? decodeURIComponent(embedded[1]) : null;
}

function ashbyJobId(url: URL): string | null {
  const fromQuery = url.searchParams.get("ashby_jid");
  if (fromQuery) return fromQuery;
  if (url.hostname === "jobs.ashbyhq.com") {
    return url.pathname.split("/").filter(Boolean)[1] ?? null;
  }
  return null;
}

/**
 * A careers page that embeds Ashby usually renders the posting server-side and
 * loses structure on the way; Ashby's own board API returns the posting as
 * plain text, with the real title, and keeps working when the host page 404s.
 */
async function ashbyPosting(board: string, jobId: string): Promise<{ title: string; text: string } | null> {
  const endpoint = new URL(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}`);
  endpoint.searchParams.set("includeCompensation", "true");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      signal: controller.signal,
      headers: { "user-agent": REQUEST_HEADERS["user-agent"], accept: "application/json" },
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { jobs?: AshbyPosting[] };
    const posting = data.jobs?.find((job) => job.id === jobId);
    if (!posting) return null;
    const text = (posting.descriptionPlain || "").trim();
    if (!text) return null;
    return { title: (posting.title || "").trim(), text };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function boardFromPage(page: URL): Promise<string | null> {
  try {
    const { response, url } = await fetchOnce(page);
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    return ashbyBoard(url, (await response.text()).slice(0, MAX_BYTES));
  } catch {
    return null;
  }
}

/**
 * The posting page is the only place that names the board, so when it 404s the
 * job is still reachable: the same path without its query, then the listing
 * pages above it, usually carry the same embed. Only used after a failed fetch,
 * on links that already carry an ATS job id.
 */
async function recoverAshbyPosting(origin: URL, jobId: string): Promise<{ title: string; text: string } | null> {
  const candidates: URL[] = [new URL(origin.pathname, origin.origin)];
  let segments = origin.pathname.split("/").filter(Boolean);
  while (segments.length > 0) {
    segments = segments.slice(0, -1);
    candidates.push(new URL(`/${segments.join("/")}`, origin.origin));
  }
  const seen = new Set<string>();
  for (const candidate of candidates.slice(0, 3)) {
    if (seen.has(candidate.href)) continue;
    seen.add(candidate.href);
    const board = await boardFromPage(candidate);
    const posting = board ? await ashbyPosting(board, jobId) : null;
    if (posting) return posting;
  }
  return null;
}

export async function fetchJobDescription(input: string): Promise<{ title: string; text: string; url: string }> {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new UserError("That does not look like a valid URL. Paste the job text instead.");
  }

  const jobId = ashbyJobId(url);
  if (jobId && url.hostname === "jobs.ashbyhq.com") {
    const board = ashbyBoard(url, "");
    const posting = board ? await ashbyPosting(board, jobId) : null;
    if (posting) return { title: posting.title, text: posting.text, url: url.toString() };
  }

  const { response, url: finalUrl } = await fetchPage(url);
  if (!response.ok) {
    // The status, the edge and the upstream server are what tell a Cloudflare
    // block apart from a genuinely missing posting.
    console.error("[fetch-url] job link rejected", {
      url: finalUrl.toString(),
      status: response.status,
      server: response.headers.get("server"),
      cfRay: response.headers.get("cf-ray"),
      contentType: response.headers.get("content-type"),
    });
    if (jobId) {
      const posting = await recoverAshbyPosting(url, jobId);
      if (posting) return { title: posting.title, text: posting.text, url: url.toString() };
      // The wrapper page is the only place that names the ATS board, so a host
      // that refuses this server outright leaves the job reachable only through
      // the board itself.
      throw new UserError(
        `That site blocks requests from our server (${response.status}). Open the job's Apply link on jobs.ashbyhq.com and paste that URL, or paste the posting text.`,
      );
    }
    throw new UserError(`The site returned ${response.status}. Paste the job text instead.`);
  }
  const length = Number(response.headers.get("content-length") || "0");
  if (length > MAX_BYTES) throw new UserError("That page is too large to read.");

  const html = (await response.text()).slice(0, MAX_BYTES);
  const $ = cheerio.load(html);

  // Read the title before stripping chrome: on some sites the only <h1> lives
  // inside a <header>.
  const title = pickTitle($).slice(0, 300);

  // Never drop every <form>: ASP.NET WebForms puts the whole body inside one.
  // A form that holds most of the page is layout; a small one is a search box,
  // a newsletter signup or a self-identification questionnaire.
  $("script, style, noscript, svg, nav, footer, header, iframe, aside, [role='navigation'], input, select, textarea, button").remove();
  const bodyLength = $("body").text().trim().length;
  $("form").each((_, element) => {
    const form = $(element);
    if (form.text().trim().length * 2 < bodyLength) form.remove();
  });

  if (jobId) {
    const board = ashbyBoard(finalUrl, html);
    const posting = board ? await ashbyPosting(board, jobId) : null;
    if (posting) return { title: posting.title || title, text: posting.text, url: finalUrl.toString() };
  }

  const content = readableText($);
  if (content.length < 200) {
    throw new UserError("That page did not contain enough readable text. Paste the job description instead.");
  }

  return { title, text: content.slice(0, 60_000), url: finalUrl.toString() };
}

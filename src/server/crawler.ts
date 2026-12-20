import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import type { AgentConfig, CrawlSnapshot } from '../shared/types';
import { validatePublicCrawlUrl } from '../lib/workstation-utils';
import { saveCrawlSnapshot } from './storage';

const MAX_RESPONSE_BYTES = 1_500_000;

/**
 * Cleanly fetches a public web page (no bot-protection bypass) and extracts
 * structured DOM signals: headings, tables, JSON-LD, OpenGraph metadata,
 * internal/external links, and readable body text.
 */
export async function crawlPublicUrl(
  rawUrl: string,
  config: AgentConfig
): Promise<CrawlSnapshot> {
  const validation = validatePublicCrawlUrl(rawUrl);
  if (!validation.ok) {
    throw new Error(validation.reason);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.requestTimeoutMs || 15000);

  let response: Response;
  try {
    response = await fetch(validation.url.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': config.userAgent || 'falcon-Agent/1.0 (+public-research-crawler)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
        'Accept-Language': 'ar,en;q=0.9',
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تعذر الاتصال بالرابط';
    throw new Error(`فشل جلب الصفحة: ${msg}`);
  } finally {
    clearTimeout(timeout);
  }

  // Re-validate final URL after redirects to avoid redirect-to-private-host SSRF
  const finalCheck = validatePublicCrawlUrl(response.url || validation.url.toString());
  if (!finalCheck.ok) {
    throw new Error(`تم إيقاف إعادة التوجيه: ${finalCheck.reason}`);
  }

  const contentType = response.headers.get('content-type') || 'text/plain';
  const rawBuffer = await response.arrayBuffer();
  const truncated = rawBuffer.byteLength > MAX_RESPONSE_BYTES
    ? rawBuffer.slice(0, MAX_RESPONSE_BYTES)
    : rawBuffer;
  const body = new TextDecoder('utf-8', { fatal: false }).decode(truncated);

  const $ = cheerio.load(body);
  const structuredData: string[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const txt = $(el).text().trim();
    if (txt && structuredData.length < 10) {
      structuredData.push(txt.slice(0, 2000));
    }
  });

  const metaTags: Record<string, string> = {};
  $('meta').each((_, el) => {
    const key = $(el).attr('name') || $(el).attr('property');
    const val = $(el).attr('content');
    if (key && val && Object.keys(metaTags).length < 30) {
      metaTags[key.toLowerCase()] = val.trim().slice(0, 400);
    }
  });

  const title = $('title').first().text().trim() || metaTags['og:title'] || finalCheck.url.hostname;
  const description = metaTags['description'] || metaTags['og:description'] || '';
  const language = $('html').attr('lang') || '';

  const headings: Array<{ level: number; text: string }> = [];
  $('h1, h2, h3').each((_, el) => {
    if (headings.length >= 40) return;
    const tag = el.tagName.toLowerCase();
    const level = Number(tag.replace('h', '')) || 1;
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (text) headings.push({ level, text: text.slice(0, 220) });
  });

  const tables: Array<{ headers: string[]; rows: string[][] }> = [];
  $('table').each((_, tbl) => {
    if (tables.length >= 5) return;
    const headers: string[] = [];
    $(tbl)
      .find('thead th, tr:first-child th')
      .each((__, th) => {
        headers.push($(th).text().replace(/\s+/g, ' ').trim());
      });
    const rows: string[][] = [];
    $(tbl)
      .find('tbody tr, tr')
      .slice(0, 15)
      .each((__, tr) => {
        const cells: string[] = [];
        $(tr)
          .find('td')
          .each((___, td) => {
            cells.push($(td).text().replace(/\s+/g, ' ').trim().slice(0, 160));
          });
        if (cells.length > 0) rows.push(cells);
      });
    if (headers.length > 0 || rows.length > 0) {
      tables.push({ headers, rows });
    }
  });

  const originHost = finalCheck.url.hostname.toLowerCase();
  const seenLinks = new Set<string>();
  const links: Array<{ url: string; text: string; internal: boolean }> = [];
  $('a[href]').each((_, el) => {
    if (links.length >= 80) return;
    const href = $(el).attr('href');
    if (!href) return;
    try {
      const resolved = new URL(href, finalCheck.url.toString());
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
      const cleanUrl = resolved.toString().split('#')[0];
      if (seenLinks.has(cleanUrl)) return;
      seenLinks.add(cleanUrl);
      const internal = resolved.hostname.toLowerCase() === originHost;
      const text = $(el).text().replace(/\s+/g, ' ').trim().slice(0, 120);
      links.push({ url: cleanUrl, text, internal });
    } catch {
      // Ignore malformed hrefs
    }
  });

  // Remove non-readable elements before text extraction
  $('script, style, noscript, svg, template').remove();
  const textContent = $('body').text().replace(/\s+/g, ' ').trim().slice(0, 16000);
  const wordCount = textContent ? textContent.split(/\s+/).length : 0;

  const id = `crawl-${crypto.randomBytes(4).toString('hex')}`;
  const snapshot: CrawlSnapshot = {
    id,
    url: finalCheck.url.toString(),
    fetchedAt: new Date().toISOString(),
    statusCode: response.status,
    contentType,
    title,
    description,
    language,
    headings,
    links,
    tables,
    structuredData,
    metaTags,
    textContent,
    wordCount,
    snapshotPath: `crawls/${id}.json`,
  };

  saveCrawlSnapshot(snapshot);
  return snapshot;
}

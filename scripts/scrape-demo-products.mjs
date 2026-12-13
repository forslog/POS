#!/usr/bin/env node
/**
 * Public catalogue discovery for POS demo products.
 * Discovery only: no Supabase writes, invented prices/barcodes, image downloads,
 * or access-control bypass. Review the JSON output and reuse rights before import.
 */
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const SOURCES = {
  cad: { label: 'CAD Algérie', startUrl: 'https://www.cad-dz.com/produits/plomberie/', hosts: ['www.cad-dz.com', 'cad-dz.com'], isProductPath: (path) => /^\/produits\/plomberie\/.+/.test(path) && path !== '/produits/plomberie/' },
  energical: { label: 'Energical', startUrl: 'https://energical.com/fr/categorie-produit/sanitaire-et-plomberie/', hosts: ['energical.com', 'www.energical.com'], isProductPath: (path) => /^\/fr\/produit\/[^/]+\/?$/.test(path) },
  mbb: { label: 'MBB Algérie', startUrl: 'https://www.mbb-dz.com/', hosts: ['www.mbb-dz.com', 'mbb-dz.com'], isProductPath: (path) => /^\/\d{4}\/\d{2}\/[^/]+\.html$/i.test(path) },
};
const ALL_HOSTS = new Set(Object.values(SOURCES).flatMap((source) => source.hosts));
const USER_AGENT = 'POS-DemoCatalogueBot/1.0 (+https://github.com/forslog/POS)';
const MAX_HTML_BYTES = 2_000_000;

export function safeSourceUrl(value, base = SOURCES.cad.startUrl) {
  let url;
  try { url = new URL(value, base); } catch { return null; }
  if (url.protocol !== 'https:' || !ALL_HOSTS.has(url.hostname.toLowerCase())) return null;
  if (url.username || url.password || url.port) return null;
  url.hash = '';
  url.search = '';
  return url;
}

function sourceForUrl(url) {
  return Object.values(SOURCES).find((source) => source.hosts.includes(url.hostname.toLowerCase())) || null;
}

function decodeEntities(value = '') {
  return value.replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function plainText(html = '') {
  return decodeEntities(html.replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim();
}

function metaContent(html, key) {
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attributes = {};
    for (const attribute of match[0].matchAll(/([a-z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      attributes[attribute[1].toLowerCase()] = attribute[2] ?? attribute[3] ?? '';
    }
    if ((attributes.property || attributes.name || '').toLowerCase() === key.toLowerCase()) {
      return decodeEntities(attributes.content || '').trim();
    }
  }
  return '';
}
function jsonLdObjects(html) {
  const found = [];
  for (const match of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(decodeEntities(match[1]));
      const visit = (value) => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) return value.forEach(visit);
        found.push(value);
        for (const key of ['@graph', 'itemListElement', 'item', 'mainEntity']) if (value[key]) visit(value[key]);
      };
      visit(parsed);
    } catch { /* Ignore malformed third-party JSON-LD. */ }
  }
  return found;
}

function extractTechnicalSpecs(html) {
  const rows = [];
  for (const match of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...match[1].matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)]
      .map((cell) => plainText(cell[1])).filter(Boolean);
    if (cells.length >= 2) rows.push(cells.slice(0, 3).join(': '));
  }
  for (const match of html.matchAll(/<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi)) {
    const key = plainText(match[1]);
    const value = plainText(match[2]);
    if (key && value) rows.push(key + ': ' + value);
  }
  return [...new Set(rows)].slice(0, 40).join(' · ').slice(0, 2600);
}

function firstImage(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return firstImage(value[0]);
  if (value && typeof value === 'object') return value.url || value.contentUrl || value['@id'] || '';
  return '';
}

export function parseProductPage(html, pageUrl) {
  const url = safeSourceUrl(pageUrl);
  if (!url) throw new Error('source_url_not_allowed');
  const source = sourceForUrl(url);
  if (!source || !source.isProductPath(url.pathname)) throw new Error('source_product_path_not_allowed');
  const objects = jsonLdObjects(html);
  const product = objects.find((item) => item['@type'] === 'Product' ||
    (Array.isArray(item['@type']) && item['@type'].includes('Product'))) || null;
  const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '';
  const name = String(product?.name || metaContent(html, 'og:title') || plainText(h1)).trim();
  const bodyHtml = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] || html;
  const mainBodyHtml = bodyHtml.replace(/<(footer|nav)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const technicalSpecs = extractTechnicalSpecs(mainBodyHtml);
  const description = [
    product?.description,
    metaContent(html, 'og:description'),
    metaContent(html, 'description'),
    technicalSpecs,
  ].filter((part, index, all) => typeof part === 'string' && part.trim() && all.indexOf(part) === index)
    .join(' · ').trim() || plainText(bodyHtml);
  const rawImage = String(firstImage(product?.image) || metaContent(html, 'og:image')).trim();
  const image = rawImage ? safeSourceUrl(rawImage, url.href) : null;
  const brandValue = product?.brand;
  const brand = typeof brandValue === 'string' ? brandValue : brandValue?.name || '';
  const sku = product?.sku || product?.mpn || '';
  const gtin = product?.gtin13 || product?.gtin14 || product?.gtin12 || product?.gtin8 || '';
  const offers = Array.isArray(product?.offers) ? product.offers[0] : product?.offers;
  const priceValue = offers?.price;
  const price = priceValue !== undefined && Number.isFinite(Number(priceValue)) ? Number(priceValue) : null;
  if (!name || name.length < 3) return null;
  return {
    source: source.label,
    sourceUrl: url.href,
    sourceId: sku ? String(sku).trim() : url.pathname.replace(/\/+$/, '').split('/').at(-1),
    name: name.slice(0, 240),
    brand: String(brand || '').trim().slice(0, 120) || null,
    manufacturerReference: String(sku || '').trim().slice(0, 120) || null,
    barcode: String(gtin || '').trim() || null,
    description: description.slice(0, 4000) || null,
    imageUrl: image?.href || null,
    sourcePrice: price,
    sourceCurrency: offers?.priceCurrency ? String(offers.priceCurrency).toUpperCase() : null,
    unit: 'pièce',
    category: 'Plomberie / sanitaire',
    isDemo: true,
    isPublic: false,
    initialStock: 0,
    reuseRights: 'unverified',
    importedAt: null
  };
}


function tagAttributes(tag) {
  const attributes = {};
  for (const match of tag.matchAll(/([a-z:-]+)\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))/gi)) {
    attributes[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attributes;
}

function extractMbbImage(html, productName, sourceId, baseUrl) {
  const candidates = [...html.matchAll(/<img\\b[^>]*>/gi)].map((match) => tagAttributes(match[0]));
  const normalizedName = productName.toLocaleLowerCase();
  const ranked = candidates.map((attributes) => {
    const alt = String(attributes.alt || '').toLocaleLowerCase();
    const score = alt.includes(normalizedName) ? 2 : alt.includes(sourceId.toLocaleLowerCase()) ? 1 : 0;
    const raw = attributes['data-src'] || attributes.src || attributes.srcset?.split(',')[0]?.trim().split(/\\s+/)[0] || '';
    const url = raw ? safeSourceUrl(raw, baseUrl) : null;
    return { score, url };
  }).filter((candidate) => candidate.url);
  ranked.sort((a, b) => b.score - a.score);
  return ranked[0]?.url?.href || null;
}

export function parseMbbCataloguePage(html, pageUrl = SOURCES.mbb.startUrl) {
  const url = safeSourceUrl(pageUrl);
  const source = url ? sourceForUrl(url) : null;
  if (!url || !source || source.label !== 'MBB Algérie' || url.pathname !== '/') {
    throw new Error('mbb_catalogue_url_not_allowed');
  }

  const references = [...html.matchAll(/\\bRef(?:erence)?\\s*(?:<\\/?[^>]+>\\s*)*[:#]?\\s*([A-Z0-9][A-Z0-9-]{2,})/gi)];
  const products = [];
  const seen = new Set();

  for (let index = 0; index < references.length; index += 1) {
    const reference = String(references[index][1] || '').trim().toUpperCase();
    if (!reference || seen.has(reference)) continue;
    seen.add(reference);

    const refOffset = references[index].index ?? 0;
    const precedingHeadings = [...html.slice(0, refOffset).matchAll(/<h[1-6]\\b[^>]*>([\\s\\S]*?)<\\/h[1-6]>/gi)];
    const productHeading = precedingHeadings.reverse().find((heading) => /MBB/i.test(plainText(heading[1])));
    const nextReferenceOffset = references[index + 1]?.index ?? html.length;
    const sectionStart = productHeading?.index ?? refOffset;
    let sectionHtml = html.slice(sectionStart, nextReferenceOffset);
    const otherProductsOffset = sectionHtml.search(/<h[1-6]\\b[^>]*>\\s*Other products/i);
    if (otherProductsOffset >= 0) sectionHtml = sectionHtml.slice(0, otherProductsOffset);

    const sectionText = plainText(sectionHtml);
    const nameMatch = sectionText.match(/\\bName\\s+(.+?)(?=\\s+(?:Material|Operating Pressure|Color|Warranty|This product|Detailed specifications|View more specifications)\\b|$)/i);
    const headingName = productHeading ? plainText(productHeading[1]) : '';
    const name = String(nameMatch?.[1] || headingName).trim().replace(/\\s+/g, ' ');
    if (name.length < 3) continue;

    const sourceUrl = url.href.replace(/\\/$/, '/') + '#product-' + reference;
    products.push({
      source: source.label,
      sourceUrl,
      sourceId: reference,
      name: name.slice(0, 240),
      brand: 'MBB',
      manufacturerReference: reference,
      barcode: null,
      description: sectionText.slice(0, 4000) || null,
      imageUrl: extractMbbImage(sectionHtml, name, reference, url.href)
        || extractMbbImage(html, name, reference, url.href),
      sourcePrice: null,
      sourceCurrency: null,
      unit: 'pièce',
      category: 'Plomberie / sanitaire',
      isDemo: true,
      isPublic: false,
      initialStock: 0,
      reuseRights: 'unverified',
      importedAt: null
    });
  }

  return products;
}

function extractLinks(html, baseUrl, source) {
  const links = new Set();
  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>/gi)) {
    const url = safeSourceUrl(match[1], baseUrl);
    if (url && source.hosts.includes(url.hostname.toLowerCase()) && source.isProductPath(url.pathname)) {
      links.add(url.href);
    }
  }
  return [...links];
}

export function extractPaginationLinks(html, baseUrl, source) {
  const base = safeSourceUrl(baseUrl);
  if (!base) return [];
  const startPrefix = new URL(source.startUrl).pathname.replace(/\/+$/, '') || '/';
  const nextUrls = new Set();
  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>/gi)) {
    const tag = match[0];
    const href = match[1];
    const isPaginationTag = /\brel=["'][^"']*next[^"']*["']/i.test(tag)
      || /\bclass=["'][^"']*(?:page-numbers|next|pagination)[^"']*["']/i.test(tag)
      || /\/page\/\d+\/?$|[?&]paged=\d+/i.test(href);
    if (!isPaginationTag) continue;
    let resolved;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' || !source.hosts.includes(resolved.hostname.toLowerCase())) continue;
    if (resolved.username || resolved.password || resolved.port) continue;
    if (!resolved.pathname.startsWith(startPrefix)) continue;
    if (source.isProductPath(resolved.pathname)) continue;
    resolved.hash = '';
    if (resolved.href !== base.href) nextUrls.add(resolved.href);
  }
  return [...nextUrls];
}

function robotsAllows(robotsText, pathname) {
  let active = false;
  const rules = [];
  for (const raw of robotsText.split(/\r?\n/)) {
    const line = raw.split('#')[0].trim();
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key === 'user-agent') active = value === '*' || value.toLowerCase() === 'pos-democataloguebot';
    else if (active && (key === 'disallow' || key === 'allow') && value) rules.push({ key, value });
  }
  const matching = rules.filter((rule) => pathname.startsWith(rule.value))
    .sort((a, b) => b.value.length - a.value.length);
  return matching.length === 0 || matching[0].key === 'allow';
}

async function fetchText(url, timeoutMs = 12000) {
  const requested = new URL(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' }
    });
    const finalUrl = safeSourceUrl(response.url || url);
    if (!finalUrl || finalUrl.hostname.toLowerCase() !== requested.hostname.toLowerCase()) throw new Error('redirect_to_unapproved_host');
    if (!response.ok) throw new Error('http_' + response.status);
    const type = response.headers.get('content-type') || '';
    if (!type.includes('text/html') && !type.includes('application/xhtml+xml')) throw new Error('not_html');
    if (Number(response.headers.get('content-length') || 0) > MAX_HTML_BYTES) throw new Error('page_too_large');
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_HTML_BYTES) throw new Error('page_too_large');
    return { html: text, finalUrl: finalUrl.href };
  } finally { clearTimeout(timer); }
}

export async function scrapeCatalogue({ source: sourceKey = 'cad', startUrl, limit = 25, delayMs = 1000 } = {}) {
  const source = SOURCES[sourceKey];
  if (!source) throw new Error('unknown_source');
  const start = safeSourceUrl(startUrl || source.startUrl);
  if (!start || !source.hosts.includes(start.hostname.toLowerCase()) || start.pathname !== new URL(source.startUrl).pathname) throw new Error('start_url_not_allowed');
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('limit_must_be_1_to_100');
  if (!Number.isInteger(delayMs) || delayMs < 500 || delayMs > 10000) throw new Error('delay_must_be_500_to_10000_ms');

  const robotsResponse = await fetch(new URL('/robots.txt', start), { headers: { 'user-agent': USER_AGENT } });
  if (!robotsResponse.ok) throw new Error('robots_unavailable_http_' + robotsResponse.status);
  const robotsText = await robotsResponse.text();
  if (!robotsAllows(robotsText, start.pathname)) throw new Error('robots_disallows_catalogue');

  if (sourceKey === 'mbb') {
    const page = await fetchText(start.href);
    const discoveredProducts = parseMbbCataloguePage(page.html, page.finalUrl);
    const products = discoveredProducts.slice(0, limit);
    return {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      source: source.label,
      sourceIndexUrl: start.href,
      disclaimer: 'Discovery only. Price, barcode, image rights and product identity require human review before import.',
      counts: { discovered: discoveredProducts.length, parsed: products.length, failed: 0 },
      products,
      errors: []
    };
  }

  const indexPages = [start.href];
  const visitedIndexPages = new Set();
  const candidateSet = new Set();
  const maxIndexPages = 10;

  while (indexPages.length > 0 && visitedIndexPages.size < maxIndexPages && candidateSet.size < limit * 3) {
    const pageUrl = indexPages.shift();
    if (!pageUrl || visitedIndexPages.has(pageUrl)) continue;
    const parsedPage = new URL(pageUrl);
    if (!robotsAllows(robotsText, parsedPage.pathname)) continue;
    visitedIndexPages.add(pageUrl);
    if (visitedIndexPages.size > 1) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const index = await fetchText(pageUrl);
    for (const link of extractLinks(index.html, pageUrl, source)) {
      candidateSet.add(link);
    }
    for (const nextPage of extractPaginationLinks(index.html, pageUrl, source)) {
      if (!visitedIndexPages.has(nextPage) && !indexPages.includes(nextPage)) {
        indexPages.push(nextPage);
      }
    }
  }

  const candidates = [...candidateSet].slice(0, limit * 3);
  const products = [];
  const errors = [];
  const seen = new Set();
  for (const candidate of candidates) {
    if (products.length >= limit) break;
    const url = safeSourceUrl(candidate);
    if (!url || !robotsAllows(robotsText, url.pathname) || seen.has(url.href)) continue;
    seen.add(url.href);
    try {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      const page = await fetchText(url.href);
      const product = parseProductPage(page.html, page.finalUrl);
      if (product && !products.some((item) => item.sourceUrl === product.sourceUrl)) products.push(product);
    } catch (error) {
      errors.push({ url: url.href, error: error instanceof Error ? error.message : 'unknown_error' });
    }
  }
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: source.label,
    sourceIndexUrl: start.href,
    disclaimer: 'Discovery only. Price, barcode, image rights and product identity require human review before import.',
    counts: { discovered: candidates.length, parsed: products.length, failed: errors.length },
    products,
    errors
  };
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const parts = argv[i].split('=', 2);
    const key = parts[0];
    const value = parts[1] ?? argv[++i];
    if (key === '--source') options.source = value;
    else if (key === '--start') options.startUrl = value;
    else if (key === '--limit') options.limit = Number(value);
    else if (key === '--delay-ms') options.delayMs = Number(value);
    else if (key === '--out') options.output = value;
    else if (key === '--help') options.help = true;
    else throw new Error('unknown_argument:' + key);
  }
  return options;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write('Usage: node scripts/scrape-demo-products.mjs --source cad|energical|mbb [--limit 25] [--delay-ms 1000] [--out demo-products.json]\n');
    return;
  }
  const result = await scrapeCatalogue(args);
  const output = JSON.stringify(result, null, 2) + '\n';
  if (args.output) await writeFile(args.output, output, { encoding: 'utf8', flag: 'wx' });
  else process.stdout.write(output);
  process.stderr.write('Scrape terminé (' + result.source + '): ' + result.counts.parsed + ' fiche(s), ' +
    result.counts.failed + ' erreur(s). Aucun import en base effectué.\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write('Scrape impossible: ' + (error instanceof Error ? error.message : String(error)) + '\n');
    process.exitCode = 1;
  });
}

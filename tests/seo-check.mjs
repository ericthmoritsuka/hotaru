// Checks the search and sharing pieces build.py writes: sitemap.xml lists the
// pages a search engine should index, robots.txt points to it, and every page
// has lang="pt-BR", a title, a description, the og tags, and a canonical link
// (except the query-string templates and the noindex pages, which must not
// have one). Reads the built files; no browser.
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/seo-check.mjs

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import {ROOT, runner} from './helpers.mjs';

const {check, done} = runner();
const SITE = 'https://lojahotaru.com.br';
const read = (name) => readFileSync(join(ROOT, name), 'utf8');
const meta = (html, attr, key) => html.match(new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`))?.[1];
const canonical = (html) => html.match(/<link rel="canonical" href="([^"]*)"/)?.[1];

const INDEXED = {ajuda: 'ajuda.html', avulsas: 'avulsas.html', blog: 'blog.html', index: '', selados: 'selados.html', sobre: 'sobre.html'};
const TEMPLATES = ['carta', 'kit', 'post', 'selado'];
const PRIVATE = ['meus-pedidos', 'pedido'];
const NOINDEX = ['404', 'admin'];

await check('sitemap.xml lists exactly the indexed pages', async () => {
	const xml = read('sitemap.xml');
	const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();

	assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
	assert.deepEqual(locs, Object.values(INDEXED).map((path) => `${SITE}/${path}`).sort());
});

await check('robots.txt allows crawling and names the sitemap', async () => {
	const robots = read('robots.txt');

	assert.match(robots, /^User-agent: \*$/m);
	assert.doesNotMatch(robots, /^Disallow: \/$/m);
	assert.match(robots, new RegExp(`^Sitemap: ${SITE}/sitemap.xml$`, 'm'));
});

for (const name of [...Object.keys(INDEXED), ...TEMPLATES, ...PRIVATE, ...NOINDEX]) {
	await check(`${name}.html has lang, title, description, and og tags`, async () => {
		const html = read(`${name}.html`);
		const title = html.match(/<title>([^<]+)<\/title>/)?.[1];

		assert.match(html, /<html lang="pt-BR">/);
		assert.ok(title && title.includes('HOTARU'), 'title');
		assert.ok((meta(html, 'name', 'description') || '').length > 20, 'description');
		assert.equal(meta(html, 'property', 'og:title'), title);
		assert.equal(meta(html, 'property', 'og:description'), meta(html, 'name', 'description'));
		assert.match(meta(html, 'property', 'og:image') || '', /^https:\/\/lojahotaru\.com\.br\/assets\/.+\.(jpg|png)$/);
		assert.match(meta(html, 'property', 'og:url') || '', /^https:\/\/lojahotaru\.com\.br\//);
	});
}

await check('indexed and private pages carry their own canonical URL', async () => {
	for (const [name, path] of Object.entries(INDEXED)) assert.equal(canonical(read(`${name}.html`)), `${SITE}/${path}`, name);
	for (const name of PRIVATE) assert.equal(canonical(read(`${name}.html`)), `${SITE}/${name}.html`, name);
});

await check('templates and noindex pages have no canonical', async () => {
	for (const name of [...TEMPLATES, ...NOINDEX]) assert.equal(canonical(read(`${name}.html`)), undefined, name);
});

await check('the home page describes the store as schema.org OnlineStore', async () => {
	const raw = read('index.html').match(/<script type="application\/ld\+json">(.+?)<\/script>/)?.[1];
	const data = JSON.parse(raw);

	assert.equal(data['@type'], 'OnlineStore');
	assert.equal(data.url, `${SITE}/`);
	assert.equal(data.address.addressLocality, 'Recife');
});

await check('every static <img> has alt and dimensions', async () => {
	for (const name of [...Object.keys(INDEXED), ...TEMPLATES, ...PRIVATE]) {
		for (const [tag] of read(`${name}.html`).matchAll(/<img\b[^>]*>/g)) {
			assert.match(tag, /\balt="/, `${name}: ${tag}`);
			assert.match(tag, /\bwidth="\d+" height="\d+"/, `${name}: ${tag}`);
		}
	}
});

done();

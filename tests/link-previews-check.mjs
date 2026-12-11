// Checks previews.py, the link previews for WhatsApp: one static page per
// card (card, language, finish), sealed product, and kit, with its own og
// tags, the price as the site writes it, and a redirect to the real page;
// a sold item keeps its page with honest wording. Runs previews.py on a
// fixture of RPC rows, with no network and no images, in a temp folder.
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/link-previews-check.mjs

import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {ROOT, runner} from './helpers.mjs';

const {check, done} = runner();
const SITE = 'https://lojahotaru.com.br';
const out = mkdtempSync(join(tmpdir(), 'hotaru-previews-'));
const fixture = join(out, 'fixture.json');

const card = (id, extra) => ({
	card_id: 'sv03.5-199', catalog: 'international', condition: 'Near Mint', finish: 'Holo, 30th anniversary stamp', id, image_path: 'tcgdex/pt/sv/sv03.5/199.webp',
	in_kit: false, kind: 'single', language: 'pt', name: 'Charizard ex', number: '199', price_brl: 1450.5, published_at: '2026-12-01T00:00:00Z', rarity: 'Special Illustration Rare', set_name: '151', ...extra,
});
const rows = {
	store_bundles: [{id: 'kit-1', items: [{card_id: 'me01-001', image_path: 'tcgdex/pt/me/me01/001.webp', kind: 'single', name: 'Bulbasaur'}, {card_id: 'me01-004', image_path: null, kind: 'single', name: 'Charmander'}], name: 'Trio inicial', price: 30, sum: 36}],
	store_catalog: [
		card('a1'),
		card('a2', {condition: 'Lightly Played', price_brl: 1200}),
		card('b1', {card_id: 'me01-025', finish: 'Normal', name: 'Pikachu', number: '025', price_brl: 0.5, set_name: 'Megaevolução'}),
		{id: 'sealed-x', kind: 'sealed', name: 'Booster', price_brl: 13},
	],
	store_sealed: [{category: 'Booster', id: 'ba116d66-50bf-4afa-a714-84aa8bf2ed0b', language: 'pt', name: 'Booster Equilíbrio Perfeito', photos: ['sealed/x/1.jpg'], price_brl: 13, units: ['u1', 'u2']}],
};

const run = (data) => {
	writeFileSync(fixture, JSON.stringify(data));
	execFileSync('python3', [join(ROOT, 'previews.py'), '--fixture', fixture, '--out', out, '--no-images'], {stdio: 'pipe'});
};
const read = (path) => readFileSync(join(out, path), 'utf8');
const meta = (html, key) => html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`))?.[1];
const unescape = (text) => text.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;/g, "'");

const CHARIZARD = 'c/sv03.5-199_pt_holo-carimbo-de-30-anos.html';
const PIKACHU = 'c/me01-025_pt_normal.html';
const SEALED = 's/ba116d66-50bf-4afa-a714-84aa8bf2ed0b.html';
const KIT = 'k/kit-1.html';

try {
	run(rows);

	await check('one page per card, finish, sealed product, and kit; none for a listing or a sealed catalog row', async () => {
		for (const path of [CHARIZARD, PIKACHU, SEALED, KIT]) {
			assert.ok(existsSync(join(out, path)), path);
		}

		assert.ok(!existsSync(join(out, 'c/a1.html')));
		assert.ok(!existsSync(join(out, 's/sealed-x.html')));
	});

	await check('og tags: title with the lowest price in pt-BR, description, own url, image, type, twitter card', async () => {
		const html = read(CHARIZARD);

		assert.equal(meta(html, 'og:title'), 'Charizard ex · nº 199 · R$ 1.200,00 | HOTARU');
		assert.equal(meta(html, 'og:description'), '151 · nº 199 · Português · Near Mint, Pouco jogada · Holo, carimbo de 30 anos.');
		assert.equal(meta(html, 'og:url'), `${SITE}/${CHARIZARD}`);
		assert.equal(meta(html, 'og:type'), 'product');
		assert.equal(meta(html, 'twitter:card'), 'summary_large_image');
		assert.match(meta(html, 'og:image'), /^https:\/\/lojahotaru\.com\.br\//);
		assert.ok(meta(html, 'og:image:width') && meta(html, 'og:image:height'));
		assert.doesNotMatch(html, /noindex/);
		assert.equal(meta(read(PIKACHU), 'og:title'), 'Pikachu · nº 025 · R$ 0,50 | HOTARU');
		assert.equal(meta(read(SEALED), 'og:title'), 'Booster Equilíbrio Perfeito · R$ 13,00 | HOTARU');
		assert.equal(meta(read(KIT), 'og:title'), 'Trio inicial · R$ 30,00 | HOTARU');
		assert.equal(meta(read(KIT), 'og:description'), 'Kit · 2 cartas: Bulbasaur · Charmander. Separados: R$ 36,00.');
	});

	await check('canonical and redirect go to the real page with the query the site uses', async () => {
		const target = `${SITE}/carta.html?c=sv03.5-199&l=pt&a=${encodeURIComponent('Holo, carimbo de 30 anos')}`;
		const html = read(CHARIZARD);

		assert.equal(unescape(html.match(/<link rel="canonical" href="([^"]*)"/)[1]), target);
		assert.ok(html.includes(`location.replace(${JSON.stringify(target)})`));
		assert.match(html, /<noscript><meta http-equiv="refresh"/);
		assert.match(html, /<body>\n<p><a href="/);
		assert.ok(read(SEALED).includes(`location.replace("${SITE}/selado.html?id=ba116d66-50bf-4afa-a714-84aa8bf2ed0b")`));
		assert.ok(read(KIT).includes(`location.replace("${SITE}/kit.html?id=kit-1")`));
	});

	await check('the file name matches previewSlug and cardPreview in assets/catalogo.js', async () => {
		const js = readFileSync(join(ROOT, 'assets/catalogo.js'), 'utf8');
		const fold = (text) => String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
		const body = js.match(/const previewSlug = \(text\) => (.+);\n/)[1];
		const previewSlug = new Function('fold', 'text', `return ${body};`).bind(null, fold);
		const name = ['sv03.5-199', 'pt', 'Holo, carimbo de 30 anos'].map(previewSlug).join('_');

		assert.equal(`c/${name}.html`, CHARIZARD);
		assert.match(js, /shareButton\(cardPreview\(group\)/);
		assert.match(js, /shareButton\(`s\/\$\{previewSlug\(product\.id\)\}\.html`/);
		assert.match(js, /shareButton\(`k\/\$\{previewSlug\(kit\.id\)\}\.html`/);
	});

	await check('sitemap-itens.xml lists the real pages of the items for sale', async () => {
		const locs = [...read('sitemap-itens.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => unescape(m[1]));

		assert.equal(locs.length, 4);
		assert.ok(locs.includes(`${SITE}/selado.html?id=ba116d66-50bf-4afa-a714-84aa8bf2ed0b`));
	});

	await check('an item no longer for sale keeps its page, says so, and still redirects', async () => {
		run({...rows, store_bundles: [], store_catalog: rows.store_catalog.filter((row) => row.card_id !== 'sv03.5-199'), store_sealed: []});

		const html = read(CHARIZARD);

		assert.equal(meta(html, 'og:title'), 'Charizard ex · nº 199 · Vendida | HOTARU');
		assert.doesNotMatch(html, /R\$/);
		assert.match(html, /location\.replace\("https:\/\/lojahotaru\.com\.br\/carta\.html\?c=sv03\.5-199/);
		assert.equal(meta(read(SEALED), 'og:title'), 'Booster Equilíbrio Perfeito · Esgotado | HOTARU');
		assert.equal(meta(read(KIT), 'og:title'), 'Trio inicial · Indisponível | HOTARU');
		assert.equal(meta(read(PIKACHU), 'og:title'), 'Pikachu · nº 025 · R$ 0,50 | HOTARU');

		// A third run without them still keeps the sold pages.
		run({...rows, store_bundles: [], store_catalog: [], store_sealed: []});
		assert.equal(meta(read(CHARIZARD), 'og:title'), 'Charizard ex · nº 199 · Vendida | HOTARU');
		assert.equal(meta(read(PIKACHU), 'og:title'), 'Pikachu · nº 025 · Vendida | HOTARU');

		// Back on sale, the page shows the price again.
		run(rows);
		assert.equal(meta(read(CHARIZARD), 'og:title'), 'Charizard ex · nº 199 · R$ 1.200,00 | HOTARU');
	});

	await check('robots.txt names the items sitemap', async () => {
		assert.match(readFileSync(join(ROOT, 'robots.txt'), 'utf8'), new RegExp(`^Sitemap: ${SITE}/sitemap-itens.xml$`, 'm'));
	});
}
finally {
	rmSync(out, {force: true, recursive: true});
}

done();

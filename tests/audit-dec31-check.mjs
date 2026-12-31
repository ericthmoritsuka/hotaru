// Checks the fixes of the 2026-12-30 audit, in headless Chromium at phone
// width against the built pages served from this folder and a stand-in for
// Supabase and TCGdex. Nothing touches the real project.
//
// Covers: a price that changes at checkout scrolls to its notice, and a lost
// connection answers beside the button; a Korean card is found by its English
// name, by its set's English name, and by region; a receipt whose file says
// no type is sent; a cart with sealed products counts "itens"; a sold card's
// page offers its other versions, or its set's cards; a card's page carries
// its canonical link and its price as schema.org; the button that jumps to
// the search, and the kits in one row; Pikachu Rare has its badge; and
// previews.py stops when the catalog answers empty.
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/audit-dec31-check.mjs

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {ORIGIN, ROOT, SUPABASE, chromium, listing, noSideways, open, plain, runner, startServer} from './helpers.mjs';

const {check, done} = runner();
const PHONE = {height: 844, width: 390};

const CARDS = Array.from({length: 8}, (_, i) => listing(`sv09-00${i + 1}`, `Carta ${i + 1}`, {id: `cart-${i + 1}`, language: 'pt', price_brl: 10, set_name: 'Coleção A'}));
const KOREAN = listing('M6-001', 'Heracross (헤라크로스)', {catalog: 'ja', id: 'ko-1', language: 'ko', set_name: '스톰에메랄다'});
const PIKACHU = listing('30th-023', 'Pikachu', {id: 'pk-1', language: 'pt', rarity: 'Pikachu Rare', set_name: 'Celebração de 30 Anos'});
const SEALED = {category: 'Booster', description: null, id: '11111111-1111-4111-8111-111111111111', language: 'pt', name: 'Booster Teste', photos: [], price_brl: 20, units: ['unit-1', 'unit-2']};
const kitOf = (n, rows) => ({description: null, discount_pct: 5, id: `11111111-2222-4333-8444-55555555555${n}`, items: rows.map((row) => ({card_id: row.card_id, condition: row.condition, finish: null, image_path: row.image_path, kind: row.kind, language: row.language, listing_id: row.id, name: row.name, number: row.number, price_brl: row.price_brl, set_name: row.set_name})), name: `Kit ${n}`, price: 18, sum: 20});

const cartOf = (rows) => rows.map((row) => ({cardId: row.card_id, condition: row.condition, finish: row.finish, id: row.id, imagePath: row.image_path, language: row.language, name: row.name, number: row.number, price: row.price_brl, setName: row.set_name}));

// The page scrolls smoothly, so this waits up to two seconds for the element.
const inView = async (page, selector) => {
	for (let i = 0; i < 20; i++) {
		if (await page.locator(selector).evaluate((node) => {
			const box = node.getBoundingClientRect();

			return box.height > 0 && box.top >= 0 && box.bottom <= window.innerHeight;
		})) {
			return true;
		}

		await page.waitForTimeout(100);
	}

	return false;
};

async function fullCart(browser, state) {
	const ctx = await open(browser, PHONE, state);

	await ctx.page.goto(`${ORIGIN}/ajuda.html`);
	await ctx.page.evaluate((items) => localStorage.setItem('hotaru.cart', JSON.stringify(items)), cartOf(CARDS));
	await ctx.page.goto(`${ORIGIN}/pedido.html`);
	await ctx.page.locator('#order-submit:not([disabled])').waitFor();
	await ctx.page.fill('#order-name', 'Ana');
	await ctx.page.fill('#order-phone', '81 99999 0000');

	return ctx;
}

const server = await startServer();
const browser = await chromium.launch();

try {
	await check('a price that changes at checkout brings its notice into view', async () => {
		const state = {catalog: CARDS};
		const {context, errors, page} = await fullCart(browser, state);

		state.catalog = CARDS.map((row, i) => (i ? row : {...row, price_brl: 15}));
		await page.locator('#order-submit').click();
		await page.waitForFunction(() => /Os preços mudaram agora há pouco/.test(document.querySelector('.cart-notice').textContent));
		assert.equal(await inView(page, '.cart-notice'), true);
		assert.equal(state.calls.filter(([name]) => name === 'place_order').length, 0);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('a card taken by someone else brings its notice into view', async () => {
		const state = {catalog: CARDS, placeOrder: (args, json) => json({unavailable: [args.items[0]], unavailable_kits: []})};
		const {context, page} = await fullCart(browser, state);

		await page.locator('#order-submit').click();
		await page.waitForFunction(() => /Alguém fechou um pedido com um dos seus itens/.test(document.querySelector('.cart-notice').textContent));
		assert.equal(await inView(page, '.cart-notice'), true);
		await context.close();
	});

	await check('a lost connection at checkout answers beside the button', async () => {
		const state = {catalog: CARDS};
		const {context, page} = await fullCart(browser, state);

		state.abortRpc = ['listing_status', 'store_catalog'];
		await page.locator('#order-submit').click();
		await page.waitForFunction(() => document.querySelector('#order-error').textContent);
		assert.equal(plain(await page.locator('#order-error').textContent()), 'Não foi possível conferir o carrinho agora. Tente de novo em instantes.');
		assert.equal(await inView(page, '#order-error'), true);
		await context.close();
	});

	await check('a Korean card is found by its English name, set, and region', async () => {
		const state = {catalog: [KOREAN, ...CARDS], dex: {M6: {'M6-001': [214]}, sv09: {'sv09-001': [1]}}};
		const {context, errors, page} = await open(browser, PHONE, state);
		const total = async () => plain(await page.locator('.card-total').textContent());

		await page.goto(`${ORIGIN}/avulsas.html`);
		await page.locator('.card-region:not([disabled])').waitFor();

		for (const text of ['heracross', '헤라크로스', 'storm emeralda', '스톰에메랄다']) {
			await page.fill('.card-search', text);
			assert.equal(await total(), '1 carta', text);
		}

		await page.fill('.card-search', '');
		assert.deepEqual((await page.locator('.card-region option').allTextContents()).filter((text) => /Johto/.test(text)), ['Johto (1)']);
		await page.selectOption('.card-region', 'johto');
		assert.equal(await total(), '1 carta');
		assert.equal(plain(await page.locator('.cards-grid .card-set').last().textContent()), 'Storm Emeralda (스톰에메랄다) · nº 001');
		await page.selectOption('.card-region', '');
		await page.selectOption('.card-set-select', '스톰에메랄다');
		assert.equal(await total(), '1 carta');
		assert.match(decodeURIComponent(page.url()), /colecao=스톰에메랄다/);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('a receipt whose file says no type goes by its extension', async () => {
		const state = {catalog: CARDS};
		const {context, page} = await fullCart(browser, state);
		const sent = [];

		await context.route(`${SUPABASE}/storage/v1/object/store-receipts/**`, (route) => {
			sent.push([route.request().url(), route.request().headers()['content-type']]);

			return route.fulfill({body: '{}', contentType: 'application/json'});
		});
		await page.locator('#order-submit').click();

		const input = page.locator('input[type="file"]').first();

		await input.waitFor({state: 'attached'});
		await input.evaluate((node) => {
			const data = new DataTransfer();

			data.items.add(new File(['x'], 'Comprovante.HEIC', {type: ''}));
			node.files = data.files;
			node.dispatchEvent(new Event('change', {bubbles: true}));
		});

		await page.locator('.receipt button').click();

		for (let i = 0; i < 30 && !sent.length; i++) {
			await page.waitForTimeout(100);
		}

		assert.equal(sent.length, 1);
		assert.match(sent[0][0], /\.heic$/);
		assert.equal(sent[0][1], 'image/heic');
		await context.close();
	});

	await check('a cart with a sealed product counts itens', async () => {
		const {context, page} = await open(browser, PHONE, {catalog: CARDS, sealed: [SEALED]});

		await page.goto(`${ORIGIN}/selado.html?id=${SEALED.id}`);
		await page.locator('.buy-add').click();
		await page.waitForFunction(() => JSON.parse(localStorage.getItem('hotaru.cart') || '[]').length === 1);
		assert.equal(await page.locator('.cart-link').getAttribute('aria-label'), 'Carrinho, 1 item');
		await page.goto(`${ORIGIN}/pedido.html`);
		await page.locator('#order-submit:not([disabled])').waitFor();
		assert.equal(plain(await page.locator('#order-submit').textContent()), 'Fechar pedido com 1 item');
		assert.equal(plain(await page.locator('.cart-total').textContent()), 'Total: R$ 20,00 (1 item)');
		await context.close();
	});

	await check('a sealed product added keeps what another tab put in the cart meanwhile', async () => {
		const {context, page} = await open(browser, PHONE, {catalog: CARDS, sealed: [SEALED]});

		await page.goto(`${ORIGIN}/selado.html?id=${SEALED.id}`);
		await page.locator('.buy-add').waitFor();
		await context.route(`${SUPABASE}/rest/v1/rpc/listing_status`, async (route) => {
			await page.evaluate((items) => localStorage.setItem('hotaru.cart', JSON.stringify(items)), cartOf(CARDS.slice(0, 1)));
			await route.fallback();
		});
		await page.locator('.buy-add').click();
		await page.waitForFunction(() => JSON.parse(localStorage.getItem('hotaru.cart') || '[]').some((item) => item.kind === 'sealed'));
		assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('hotaru.cart')).map((item) => item.id)), ['cart-1', 'unit-1']);
		await context.close();
	});

	await check('a sold card offers its other versions, or its set', async () => {
		const {context, errors, page} = await open(browser, PHONE, {catalog: CARDS});

		await page.goto(`${ORIGIN}/carta.html?c=sv09-001&l=ko&a=Normal`);
		await page.locator('.card-near .card-item').first().waitFor();
		assert.match(plain(await page.locator('main').innerText()), /Carta 1: esta versão da carta não está mais à venda\. Outras versões à venda/);
		assert.equal(await page.locator('.card-near .card-item').count(), 1);
		assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex');

		await page.goto(`${ORIGIN}/carta.html?c=sv09-099&l=pt&a=Normal`);
		await page.locator('.card-near .card-item').first().waitFor();
		assert.match(plain(await page.locator('main').innerText()), /Esta carta não está mais à venda\. Da mesma coleção/);
		assert.equal(await page.locator('.card-near .card-item').count(), 4);

		await page.goto(`${ORIGIN}/carta.html?c=xy1-001&l=pt&a=Normal`);
		await page.getByRole('link', {name: 'Ver as cartas à venda'}).waitFor();
		assert.equal(await page.locator('.card-near').count(), 0);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('a card\'s page says its address and price to search engines', async () => {
		const {context, page} = await open(browser, PHONE, {catalog: [KOREAN, PIKACHU]});

		await page.goto(`${ORIGIN}/carta.html?c=30th-023&l=pt&a=Normal`);
		await page.locator('#product-ld').waitFor({state: 'attached'});

		const data = JSON.parse(await page.locator('#product-ld').textContent());

		assert.equal(data['@type'], 'Product');
		assert.equal(data.offers.price, '10.00');
		assert.equal(data.offers.priceCurrency, 'BRL');
		assert.equal(await page.locator('link[rel="canonical"]').count(), 1);
		assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://lojahotaru.com.br/carta.html?c=30th-023&l=pt&a=Normal');
		assert.equal(await page.locator('meta[name="description"]').count(), 1);
		assert.match(plain(await page.locator('meta[name="description"]').getAttribute('content')), /Celebração de 30 Anos · nº 023 · Português · Near Mint\. R\$ 10,00 na HOTARU\./);

		// Pikachu Rare says what it is.
		await page.locator('.card-facts [data-finish-kind="rarity-pikachu-rare"]').click();
		await page.locator('.finish-pop').waitFor();
		assert.match(plain(await page.locator('.finish-pop').innerText()), /Um dos 30 Pikachu da coleção de 30 anos/);
		assert.ok(await page.locator('.finish-pop img').evaluate(async (img) => {
			await img.decode();

			return img.naturalWidth;
		}) === 448);
		await context.close();
	});

	await check('on a phone, a button jumps to the search and the kits take one row', async () => {
		const kits = [1, 2, 3, 4, 5].map((n) => kitOf(n, CARDS.slice(0, 2)));
		const {context, errors, page} = await open(browser, PHONE, {bundles: kits, catalog: CARDS});

		await page.goto(`${ORIGIN}/avulsas.html`);
		await page.locator('.search-jump').waitFor();

		const tops = await page.locator('.kits-all .kit-item').evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)));

		assert.equal(tops.length, 5);
		assert.equal(new Set(tops).size, 1, 'the kits share one row');
		await noSideways(page, assert, 'avulsas.html');
		await page.locator('.search-jump').click();
		assert.equal(await inView(page, '.card-search'), true);
		assert.equal(await page.evaluate(() => document.activeElement.classList.contains('card-search')), true);
		assert.deepEqual(errors, []);
		await context.close();

		const wide = await open(browser, {height: 900, width: 1280}, {bundles: kits, catalog: CARDS});

		await wide.page.goto(`${ORIGIN}/avulsas.html`);
		await wide.page.locator('[data-catalog="all"] .card-item').first().waitFor();
		assert.equal(await wide.page.locator('.search-jump').isVisible(), false);
		await wide.context.close();
	});

	await check('every page links to the help page', async () => {
		for (const name of ['index', 'avulsas', 'pedido', 'carta']) {
			assert.match(readFileSync(join(ROOT, `${name}.html`), 'utf8'), /<a href="ajuda\.html">Perguntas frequentes<\/a>/, name);
		}
	});
}
finally {
	await browser.close();
	server.kill();
}

await check('previews.py stops when the catalog answers empty', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'hotaru-previews-'));

	try {
		const fixture = join(dir, 'data.json');
		const rows = Array.from({length: 12}, (_, i) => listing(`sv09-${100 + i}`, `Carta ${i}`));
		const run = (catalog, ...more) => {
			writeFileSync(fixture, JSON.stringify({store_bundles: [], store_catalog: catalog, store_sealed: []}));

			return spawnSync('python3', [join(ROOT, 'previews.py'), '--no-images', '--out', join(dir, 'out'), '--fixture', fixture, ...more], {encoding: 'utf8'});
		};

		assert.match(run(rows).stdout, /^12 à venda, 0 fora/);

		const state = readFileSync(join(dir, 'out', '_link-previews.json'), 'utf8');
		const stopped = run([]);

		assert.notEqual(stopped.status, 0);
		assert.match(stopped.stderr, /store_catalog veio vazio, mas havia 12 cartas/);
		assert.equal(readFileSync(join(dir, 'out', '_link-previews.json'), 'utf8'), state, 'nothing was written');
		assert.match(run(rows.slice(0, 1)).stdout, /^1 à venda, 11 fora/);
		assert.match(run([]).stdout, /^0 à venda, 12 fora/);
		assert.match(run([], '--allow-empty').stdout, /^0 à venda, 12 fora/);
	}
	finally {
		rmSync(dir, {recursive: true});
	}
});

done();

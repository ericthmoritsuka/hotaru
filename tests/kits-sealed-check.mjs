// Checks HOTARU's kits with sealed products (assets/catalogo.js, Eric
// 2026-11-30: a kit may mix cards and sealed products, or hold sealed ones
// alone) in headless Chromium at phone width, against the built pages served
// from this folder and a stand-in for the Supabase calls, shaped as
// pokemon-card-tracker's supabase/store-hardening.sql answers store_bundles
// (each item names its kind; a sealed item's card_id is its product's ID).
// The data is invented. Nothing touches the real project.
//
// Covers: a mixed kit's tile and kit.html show the sealed item with its
// product photo and name and link it to selado.html, and count "itens"; a
// kit of cards alone still counts "cartas"; the cart's kit line counts
// "itens" too; and no sideways scrolling.
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/kits-sealed-check.mjs

import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8000 + Math.floor(Math.random() * 900);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const SUPABASE = 'https://ehdkbxrjxsypegbtrxbw.supabase.co';
const MIXED = '21111111-2222-4333-8444-555555555555';
const CARDS = '31111111-2222-4333-8444-555555555555';
const BOX = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const card = (id, cardId, name, number) => ({card_id: cardId, condition: 'Near Mint', finish: null, image_path: `tcgdex/en/mep/${number}.webp`, kind: 'single', language: 'en', listing_id: id, name, number, price_brl: 5, set_name: 'MEP Black Star Promos'});
const sealed = {card_id: BOX, condition: null, finish: null, image_path: `sealed/${BOX}/caixa.jpg`, kind: 'sealed', language: 'pt', listing_id: 'sealed-unit-1', name: 'Booster Box Teste', number: null, price_brl: 50, set_name: 'Booster Box'};

const KITS = [
	{description: null, discount_pct: 10, id: MIXED, items: [card('c-spr', 'mep-001', 'Sprigatito', '001'), sealed], name: 'Kit misto', price: 49.5, sum: 55},
	{description: null, discount_pct: 5, id: CARDS, items: [card('c-fue', 'mep-002', 'Fuecoco', '002'), card('c-qua', 'mep-003', 'Quaxly', '003')], name: 'Duo', price: 9.5, sum: 10},
];

function startServer() {
	const child = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], {cwd: ROOT, stdio: 'ignore'});

	return new Promise((resolve) => setTimeout(() => resolve(child), 800));
}

async function phone(browser) {
	const context = await browser.newContext({viewport: {height: 844, width: 390}});
	const page = await context.newPage();
	const errors = [];
	const pictures = [];

	page.on('pageerror', (err) => errors.push(err.message));
	await context.route('**/*', (route) => {
		const url = route.request().url();

		if (url.startsWith(ORIGIN)) {
			return route.continue();
		}

		if (url.startsWith(`${SUPABASE}/storage/`)) {
			pictures.push(url);

			return route.fulfill({body: '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="63"><rect width="63" height="63" fill="#c84"/></svg>', contentType: 'image/svg+xml'});
		}

		if (!url.startsWith(`${SUPABASE}/rest/v1/rpc/`)) {
			return route.abort();
		}

		const name = url.split('/rpc/')[1];
		const args = route.request().postDataJSON() || {};
		const json = (body) => route.fulfill({body: JSON.stringify(body), contentType: 'application/json'});

		if (name === 'store_bundles') {
			return json(KITS);
		}

		if (name === 'store_catalog' || name === 'store_sealed' || name === 'store_featured' || name === 'store_posts_public') {
			return json([]);
		}

		if (name === 'listing_status') {
			return json(Object.fromEntries((args.ids || []).map((id) => [id, 'available'])));
		}

		return route.fulfill({body: JSON.stringify({code: 'PGRST202', message: name}), contentType: 'application/json', status: 404});
	});

	return {context, errors, page, pictures};
}

const plain = (text) => String(text).replace(/\s+/g, ' ').trim();
const text = async (locator) => plain(await locator.textContent());

async function noSideways(page, label) {
	const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

	assert.ok(wide <= 0, `${label} scrolls sideways by ${wide}px`);
}

let passed = 0;

async function check(label, run) {
	await run();
	passed++;
	console.log(`ok - ${label}`);
}

const server = await startServer();
const browser = await chromium.launch();

try {
	const {context, errors, page, pictures} = await phone(browser);

	await check('a mixed kit\'s tile counts itens and shows the product photo; a kit of cards still counts cartas', async () => {
		await page.goto(`${ORIGIN}/avulsas.html`);
		await page.locator('[data-catalog="kits"] .kit-item').first().waitFor();

		const tiles = page.locator('[data-catalog="kits"] .kit-item');
		const mixed = tiles.filter({has: page.locator('h3', {hasText: 'Kit misto'})});
		const duo = tiles.filter({has: page.locator('h3', {hasText: 'Duo'})});

		assert.equal(await text(mixed.locator('.kind')), 'Kit · 2 itens');
		assert.equal(await text(mixed.locator('.card-set')), 'Sprigatito · Booster Box Teste');
		assert.equal(await text(duo.locator('.kind')), 'Kit · 2 cartas');
		assert.equal(await mixed.locator('.kit-fan img').count(), 2);
		assert.ok(pictures.some((url) => url.endsWith(`/storage/v1/object/public/store/sealed/${BOX}/caixa.low.webp`)), 'the product photo is read from the store bucket, as its small copy');
		await noSideways(page, 'avulsas');
	});

	await check('kit.html shows the sealed item with its photo and name, linked to selado.html', async () => {
		await page.goto(`${ORIGIN}/kit.html?id=${MIXED}`);
		await page.locator('.kit-cards .kit-card').first().waitFor();
		assert.equal(await text(page.locator('.kit-detail .eyebrow')), 'Kit · 2 itens');

		const box = page.locator('.kit-cards .kit-sealed');

		assert.equal(await box.count(), 1);
		assert.equal(await text(box.locator('.kit-card-name')), 'Booster Box Teste');
		assert.equal(await box.locator('.kit-card-name a').getAttribute('href'), `selado.html?id=${BOX}`);
		assert.equal(await text(box.locator('.kit-card-meta')), 'Selado · Booster Box · Português');
		assert.equal(await text(box.locator('.kit-card-alone')), 'Separado: R$ 50,00');
		assert.match(await box.locator('img').getAttribute('src'), new RegExp(`/storage/v1/object/public/store/sealed/${BOX}/caixa\\.low\\.webp$`));
		assert.match(await page.locator('.kit-cards .kit-card:not(.kit-sealed) .kit-card-name a').getAttribute('href'), /^carta\.html\?c=mep-001/);
		assert.equal(await text(page.locator('.kit-saving')), 'Separados, os itens custam R$ 55,00: no kit, você economiza R$ 5,50.');
		await noSideways(page, 'kit.html');
		await page.screenshot({fullPage: true, path: `${process.env.SHOTS || '/tmp'}/hotaru-kit-selado.png`});
	});

	await check('the cart\'s line for a mixed kit counts itens', async () => {
		await page.locator('.buy-actions button').click();
		await page.waitForFunction(() => JSON.parse(localStorage.getItem('hotaru.cart') || '[]').length === 1);
		await page.goto(`${ORIGIN}/pedido.html`);
		await page.locator(`.cart-item[data-id="${MIXED}"]`).waitFor();
		assert.match(await text(page.locator(`.cart-item[data-id="${MIXED}"] .cart-meta`)), /^2 itens: Sprigatito, Near Mint · Booster Box Teste$/);
	});

	assert.deepEqual(errors, []);
	await context.close();
	console.log(`\n${passed} checks passed.`);
}
finally {
	await browser.close();
	server.kill();
}

// Checks the grid thumbnails and the kits block of avulsas.html, in headless
// Chromium against the built pages served from this folder and a stand-in for
// Supabase and TCGdex. Nothing touches the real project.
//
// Covers: a card copied from TCGdex (tcgdex/... in the bucket) shows the
// bucket's small copy (<nº>.low.webp) in the grid, and the full photo on its
// card page; nothing is read from assets.tcgdex.net; a photo of our own
// (own/<id>.jpg) and a sealed product's photo (sealed/<product>/<name>.jpg)
// show their small copies (<name>.low.webp) in the grids and the full photo
// on their pages; a path with no small copy shows the photo itself; when
// the small copy is missing, the grid falls back to the full photo, not to
// the name box;
// when store_bundles answers after store_catalog, the cards wait for the kits
// block, so the kits never push a painted grid down.
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/thumbs-check.mjs

import assert from 'node:assert/strict';

import {ORIGIN, SUPABASE, chromium, listing, open, runner, startServer} from './helpers.mjs';

const {check, done} = runner();

const CATALOG = [
	listing('sv-001', 'Carta TCGdex', {image_path: 'tcgdex/pt/sv/sv09/001.webp', language: 'pt', price_brl: 30}),
	listing('sv-002', 'Carta foto', {image_path: 'own/abc_1.jpg', price_brl: 20}),
];
const BOX = '0b5c6f2e-1d2a-4c3b-9e8f-7a6b5c4d3e2f';
const SEALED = [{category: 'Booster Box', description: 'Uma caixa.', id: BOX, language: 'pt', name: 'Caixa teste', photos: [`sealed/${BOX}/a1b2.jpg`, `sealed/${BOX}/c3d4.png`], price_brl: 800, units: ['u-1']}];
const KIT = {description: null, discount_pct: 5, id: '11111111-2222-4333-8444-555555555555', items: CATALOG.map((row) => ({card_id: row.card_id, condition: row.condition, finish: null, image_path: row.image_path, language: row.language, listing_id: row.id, name: row.name, number: row.number, price_brl: row.price_brl, set_name: row.set_name})), name: 'Kit teste', price: 45, sum: 50};
const THUMB = `${SUPABASE}/storage/v1/object/public/store/tcgdex/pt/sv/sv09/001.low.webp`;
const FULL = `${SUPABASE}/storage/v1/object/public/store/tcgdex/pt/sv/sv09/001.webp`;
const STORE = `${SUPABASE}/storage/v1/object/public/store`;
const OWN_THUMB = `${STORE}/own/abc_1.low.webp`;
const OWN = `${STORE}/own/abc_1.jpg`;
const BOX_THUMB = `${STORE}/sealed/${BOX}/a1b2.low.webp`;
const BOX_FULL = `${STORE}/sealed/${BOX}/a1b2.jpg`;

const server = await startServer();
const browser = await chromium.launch();
const viewport = {height: 780, width: 360};

try {
	await check('the grid shows the small copy, the card page the full photo', async () => {
		const state = {catalog: CATALOG};
		const {context, errors, page} = await open(browser, viewport, state);

		await page.goto(`${ORIGIN}/avulsas.html`);
		await page.locator('.cards-grid img.card-pic').first().waitFor();

		const srcs = await page.locator('.cards-grid img.card-pic').evaluateAll((imgs) => imgs.map((img) => img.getAttribute('src')));

		assert.deepEqual(srcs.sort(), [OWN_THUMB, THUMB].sort());
		assert.ok(!state.requests.some((url) => url.includes('assets.tcgdex.net')), 'no TCGdex hot-link');
		assert.equal(await page.locator('.cards-grid img.card-pic').first().getAttribute('loading'), 'lazy');
		await page.goto(`${ORIGIN}/carta.html?c=sv-001&l=pt`);
		await page.locator('.card-detail img.card-pic').waitFor();
		assert.equal(await page.locator('.card-detail img.card-pic').getAttribute('src'), FULL);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('a sealed product shows its small copy in the grid, and its page the full photo', async () => {
		const {context, errors, page} = await open(browser, viewport, {catalog: [], sealed: SEALED});

		await page.goto(`${ORIGIN}/selados.html`);
		await page.locator('img.sealed-pic').first().waitFor();
		assert.equal(await page.locator('img.sealed-pic').first().getAttribute('src'), BOX_THUMB);
		await page.goto(`${ORIGIN}/selado.html?id=${BOX}`);
		await page.locator('img.sealed-pic').first().waitFor();
		assert.equal(await page.locator('img.sealed-pic').first().getAttribute('src'), BOX_FULL);
		assert.deepEqual(await page.locator('.sealed-thumb img').evaluateAll((imgs) => imgs.map((img) => img.getAttribute('src'))), [BOX_THUMB, `${STORE}/sealed/${BOX}/c3d4.low.webp`]);
		await page.locator('.sealed-thumb').nth(1).click();
		assert.equal(await page.locator('img.sealed-pic').first().getAttribute('src'), `${STORE}/sealed/${BOX}/c3d4.png`, 'a tap shows the full photo');
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('a path with no small copy shows the photo itself', async () => {
		const odd = [listing('sv-003', 'Carta antiga', {image_path: 'own/a/b.jpg', price_brl: 20})];
		const {context, errors, page} = await open(browser, viewport, {catalog: odd});

		await page.goto(`${ORIGIN}/avulsas.html`);
		await page.locator('.cards-grid img.card-pic').first().waitFor();
		assert.equal(await page.locator('.cards-grid img.card-pic').first().getAttribute('src'), `${STORE}/own/a/b.jpg`);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('a missing thumbnail falls back to the full photo', async () => {
		const state = {catalog: CATALOG, thumbs: 'missing'};
		const {context, errors, page} = await open(browser, viewport, state);

		await page.goto(`${ORIGIN}/avulsas.html`);
		await page.waitForFunction((fulls) => fulls.every((full) => [...document.querySelectorAll('.cards-grid img.card-pic')].some((img) => img.complete && img.naturalWidth > 0 && img.src === full)), [FULL, OWN]);
		assert.ok(state.requests.includes(THUMB) && state.requests.includes(OWN_THUMB), 'the thumbnails were tried first');
		assert.equal(await page.locator('.cards-grid .card-pic-none').count(), 0);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('late kits do not push the painted cards down', async () => {
		const {context, errors, page} = await open(browser, viewport, {bundles: [KIT], catalog: CATALOG});

		await context.route(`${SUPABASE}/rest/v1/rpc/store_bundles`, async (route) => {
			await new Promise((resolve) => setTimeout(resolve, 1500));
			await route.fulfill({body: JSON.stringify([KIT]), contentType: 'application/json'});
		});
		await page.goto(`${ORIGIN}/avulsas.html`);
		await page.locator('[data-catalog="all"] .card-item').first().waitFor();
		assert.equal(await page.locator('.kits-all').isVisible(), true, 'the kits block is there when the cards appear');

		const top = await page.locator('[data-catalog="all"] .cards-grid').evaluate((node) => node.getBoundingClientRect().top);

		await page.waitForTimeout(500);
		assert.equal(await page.locator('[data-catalog="all"] .cards-grid').evaluate((node) => node.getBoundingClientRect().top), top);
		assert.deepEqual(errors, []);
		await context.close();
	});
}
finally {
	await browser.close();
	server.kill();
}

done();

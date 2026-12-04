// Checks that the kits block of avulsas.html never pushes the cards down, in
// headless Chromium against the built pages served from this folder and a
// stand-in for Supabase. Nothing touches the real project.
//
// Covers: when store_bundles answers after store_catalog, the cards wait for
// the kits block, so the kits never push a painted grid down (CLS 0.45 on a
// slow connection before).
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/avulsas-kits-check.mjs

import assert from 'node:assert/strict';

import {ORIGIN, SUPABASE, chromium, listing, open, runner, startServer} from './helpers.mjs';

const {check, done} = runner();

const CATALOG = [
	listing('sv-001', 'Carta TCGdex', {image_path: 'tcgdex/pt/sv/sv09/001.webp', language: 'pt', price_brl: 30}),
	listing('sv-002', 'Carta foto', {image_path: 'own/abc/foto.jpg', price_brl: 20}),
];
const KIT = {description: null, discount_pct: 5, id: '11111111-2222-4333-8444-555555555555', items: CATALOG.map((row) => ({card_id: row.card_id, condition: row.condition, finish: null, image_path: row.image_path, language: row.language, listing_id: row.id, name: row.name, number: row.number, price_brl: row.price_brl, set_name: row.set_name})), name: 'Kit teste', price: 45, sum: 50};

const server = await startServer();
const browser = await chromium.launch();
const viewport = {height: 780, width: 360};

try {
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

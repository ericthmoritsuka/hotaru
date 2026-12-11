// Checks the Compartilhar button (link previews, 2026-12-10) in headless
// Chromium, against the built pages and a stand-in for Supabase: on
// carta.html, selado.html and kit.html it sits below the buy box at 390 px
// with no sideways scroll; it shares the static preview page from
// previews.py (c/, s/, k/) through navigator.share; without that, it opens
// a WhatsApp link with the name and the URL and copies the URL; and when the
// preview page does not exist yet, it shares the page's own address.
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/share-check.mjs [screenshot-folder]

import assert from 'node:assert/strict';
import {join} from 'node:path';

import {ORIGIN, chromium, listing, noSideways, open, runner, startServer} from './helpers.mjs';

const SHOTS = process.argv[2] || null;
const {check, done} = runner();

const MEW = listing('30th-158', 'Mew ex', {finish: 'Holo, 30th anniversary stamp', id: 'c-mew', price_brl: 300});
const KIT = '11111111-2222-4333-8444-555555555555';
const state = () => ({
	bundles: [{id: KIT, items: [{card_id: MEW.card_id, image_path: MEW.image_path, kind: 'single', language: 'en', listing_id: 'c-mew', name: 'Mew ex', price_brl: 300}], name: 'Kit Mew', price: 280, sum: 300}],
	catalog: [MEW],
	sealed: [{category: 'Booster', id: 'p-box', language: 'pt', name: 'Booster Box', photos: ['sealed/box.webp'], price_brl: 800, units: ['u-1']}],
});
const PAGES = [
	['carta', `/carta.html?c=30th-158&l=en&a=${encodeURIComponent('Holo, carimbo de 30 anos')}`, '/c/30th-158_en_holo-carimbo-de-30-anos.html'],
	['selado', '/selado.html?id=p-box', '/s/p-box.html'],
	['kit', `/kit.html?id=${KIT}`, `/k/${KIT}.html`],
];

const server = await startServer();
const browser = await chromium.launch();

// The preview pages are written by the workflow, not by build.py: answer them
// here, or answer 404 when missing is set.
async function previews(page, missing = false) {
	await page.route(/\/(c|s|k)\/[^/]+\.html$/, (route) => route.fulfill(missing ? {body: 'no', status: 404} : {body: '<!doctype html>', contentType: 'text/html'}));
}

try {
	const {context, errors, page} = await open(browser, {height: 844, width: 390}, state());

	await previews(page);
	await page.addInitScript(() => {
		window.shared = [];
		navigator.share = async (data) => {
			window.shared.push(data);
		};
	});

	for (const [name, path, preview] of PAGES) {
		await check(`390 px, ${name}: Compartilhar sits below the buy box and shares ${preview}`, async () => {
			await page.goto(`${ORIGIN}${path}`);

			const button = page.getByRole('button', {name: 'Compartilhar'});

			await button.waitFor();

			const buy = await page.locator('.buy-box').first().boundingBox();
			const box = await button.boundingBox();

			assert.ok(box.y >= buy.y + buy.height - 1, 'below the buy box');
			assert.ok(box.x >= 0 && box.x + box.width <= 390, 'inside the screen');
			await noSideways(page, assert, name);

			if (SHOTS) {
				await page.screenshot({fullPage: false, path: join(SHOTS, `share-${name}-390.png`)});
			}

			await button.click();
			await page.waitForFunction(() => window.shared.length);

			const [data] = await page.evaluate(() => window.shared.splice(0));

			assert.equal(data.url, `${ORIGIN}${preview}`);
			assert.match(data.title, /\| HOTARU$/);
		});
	}

	await check('a preview page not written yet: shares the page itself', async () => {
		await page.unrouteAll({behavior: 'ignoreErrors'});
		await previews(page, true);
		await page.goto(`${ORIGIN}${PAGES[1][1]}`);
		await page.getByRole('button', {name: 'Compartilhar'}).click();
		await page.waitForFunction(() => window.shared.length);

		const [data] = await page.evaluate(() => window.shared.splice(0));

		assert.equal(data.url, `${ORIGIN}${PAGES[1][1]}`);
	});

	assert.deepEqual(errors, []);
	await context.close();

	await check('without navigator.share: opens WhatsApp with the name and link, and copies the link', async () => {
		const desk = await open(browser, {height: 800, width: 1280}, state(), {permissions: ['clipboard-read', 'clipboard-write']});

		await previews(desk.page);
		await desk.page.addInitScript(() => {
			window.opened = [];
			window.open = (url) => {
				window.opened.push(url);
			};
		});
		await desk.page.goto(`${ORIGIN}${PAGES[2][1]}`);
		await desk.page.getByRole('button', {name: 'Compartilhar'}).click();
		await desk.page.getByText('Link copiado.').waitFor();

		const [url] = await desk.page.evaluate(() => window.opened);

		assert.equal(url, `https://wa.me/?text=${encodeURIComponent(`Kit Mew ${ORIGIN}${PAGES[2][2]}`)}`);
		assert.equal(await desk.page.evaluate(() => navigator.clipboard.readText()), `${ORIGIN}${PAGES[2][2]}`);
		await desk.context.close();
	});
}
finally {
	await browser.close();
	server.kill();
}

done();

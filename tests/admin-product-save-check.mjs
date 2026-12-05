// Checks that saving a sealed product again after a lost response does not
// apply the quantity change twice (2026-12 review, Low 3) in headless
// Chromium, against the built pages served from this folder, a signed-in
// session put straight into storage, and a stand-in for Supabase whose
// save_product applies the typed difference against expected_available, as
// supabase/store-hardening.sql in the tracker repo does. Nothing touches the
// real project.
//
// Covers: a save whose response is lost reloads the product from
// store_products_admin, says "Confira: o valor foi recarregado do servidor.",
// and the next save sends the reloaded expected_available, so 2 to 3 stays 3;
// when the reload also fails, Salvar stays off.
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/admin-product-save-check.mjs

import assert from 'node:assert/strict';

import {ORIGIN, chromium, open, plain, runner, startServer} from './helpers.mjs';

const {check, done} = runner();

const server = await startServer();
const browser = await chromium.launch();

const session = () => ({
	access_token: 'test-token',
	expires_at: Math.floor(Date.now() / 1000) + 3600,
	expires_in: 3600,
	refresh_token: 'test-refresh',
	token_type: 'bearer',
	user: {app_metadata: {}, aud: 'authenticated', email: 'owner@example.test', id: '00000000-0000-0000-0000-00000000000a', role: 'authenticated', user_metadata: {}},
});

// dropSaves: how many next save_product responses are lost after the change
// is made. failList: store_products_admin fails after the first read.
async function adminPage({dropSaves = 0, failList = false} = {}) {
	const db = {
		calls: [],
		products: [{active: true, available: 2, category: 'Booster Box', description: null, id: '11111111-2222-4333-8444-555555555555', language: null, name: 'Box Teste', photos: [], price_brl: 100, reserved: 0, sold: 0}],
	};
	const ctx = await open(browser, {height: 900, width: 1100}, {});

	await ctx.context.route(/\/rest\/v1\/rpc\/(store_products_admin|save_product)$/, async (route) => {
		const name = route.request().url().split('/rpc/')[1];
		const args = route.request().postDataJSON() || {};
		const json = (body, status = 200) => route.fulfill({body: JSON.stringify(body), contentType: 'application/json', status});

		db.calls.push([name, args]);

		if (name === 'store_products_admin') {
			if (failList && db.calls.filter(([one]) => one === name).length > 1) {
				return route.abort();
			}

			return json(db.products);
		}

		const p = args.product;
		const found = db.products.find((one) => one.id === p.id);
		const have = found.available;
		const target = !p.active ? 0 : p.expected_available == null ? p.quantity : Math.min(Math.max(have + p.quantity - p.expected_available, 0), 99);

		Object.assign(found, {available: target, name: p.name});

		if (dropSaves > 0) {
			dropSaves--;

			return route.abort();
		}

		return json(found);
	});
	await ctx.page.goto(`${ORIGIN}/admin.html`);
	await ctx.page.evaluate((value) => localStorage.setItem('hotaru-admin-auth', JSON.stringify(value)), session());
	await ctx.page.goto(`${ORIGIN}/admin.html`);
	await ctx.page.locator('.admin-edit').first().waitFor();

	return {...ctx, db};
}

try {
	await check('L3: after a lost save response, the form reloads the quantity, and saving again does not apply 2 to 3 twice', async () => {
		const {context, db, errors, page} = await adminPage({dropSaves: 1});

		await page.locator('.admin-edit').first().click();
		await page.fill('#admin-quantity', '3');
		await page.click('#admin-save');
		await page.locator('#admin-status:has-text("Confira: o valor foi recarregado do servidor.")').waitFor();
		assert.equal(db.products[0].available, 3, 'the first save went through');
		assert.equal(await page.inputValue('#admin-quantity'), '3');
		assert.equal(await page.locator('#admin-save').isDisabled(), false);
		await page.click('#admin-save');
		await page.locator('.admin-done:has-text("Box Teste: salvo. À venda: 3.")').waitFor();

		const saves = db.calls.filter(([name]) => name === 'save_product').map(([, args]) => args.product.expected_available);

		assert.deepEqual(saves, [2, 3]);
		assert.equal(db.products[0].available, 3);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('L3: when the reload fails too, Salvar stays off and says to reopen the product', async () => {
		const {context, page} = await adminPage({dropSaves: 1, failList: true});

		await page.locator('.admin-edit').first().click();
		await page.fill('#admin-quantity', '3');
		await page.click('#admin-save');
		await page.locator('#admin-status:has-text("toque em Voltar e abra o produto de novo")').waitFor();
		assert.equal(await page.locator('#admin-save').isDisabled(), true);
		await context.close();
	});
}
finally {
	await browser.close();
	server.kill();
}

done();

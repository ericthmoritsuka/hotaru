// Checks admin.html's Entrega tab (the card tracker's plans/hotaru-delivery-
// plan.md) in headless Chromium, against the built pages served from this
// folder, a signed-in session put straight into storage, and a stand-in for
// Supabase that keeps the zones in memory. Nothing touches the real project.
//
// Covers: the tab lists every zone with its zone, fee, and state; Novo
// bairro adds one (a fee of 0 is grátis); Editar changes a fee; Desligar and
// Ligar flip a zone; the arrows reorder; Excluir asks first; the note and
// free-delivery amount save; before the delivery SQL, the tab says what to
// run.
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/admin-delivery-check.mjs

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

// The delivery calls, as store-hardening.sql version 7 answers them.
async function adminPage({installed = true} = {}) {
	const db = {
		calls: [],
		settings: {free_above_cents: null, note: null},
		zones: [
			{active: true, bairro: 'Boa Vista', fee_cents: 800, id: 'z1', sort_order: 1, zone: 'Zona 1'},
			{active: false, bairro: 'Pina', fee_cents: 1200, id: 'z2', sort_order: 2, zone: 'Zona 2'},
		],
	};
	const ctx = await open(browser, {height: 900, width: 1100}, {});

	await ctx.context.route(/\/rest\/v1\/rpc\/(store_products_admin|store_delivery_admin|save_delivery_zone|delete_delivery_zone|reorder_delivery_zones|save_delivery_settings)$/, async (route) => {
		const name = route.request().url().split('/rpc/')[1];
		const args = route.request().postDataJSON() || {};
		const json = (body, status = 200) => route.fulfill({body: JSON.stringify(body), contentType: 'application/json', status});

		db.calls.push([name, args]);

		if (name === 'store_products_admin') {
			return json([]);
		}

		if (!installed) {
			return json({code: 'PGRST202', message: name}, 404);
		}

		const sorted = () => [...db.zones].sort((a, b) => a.sort_order - b.sort_order);

		if (name === 'store_delivery_admin') {
			return json({...db.settings, zones: sorted()});
		}

		if (name === 'save_delivery_zone') {
			const zone = args.zone;
			const found = db.zones.find((one) => one.id === zone.id);
			const row = {active: zone.active !== false, bairro: zone.bairro, fee_cents: zone.fee_cents, id: zone.id || `z${db.zones.length + 1}`, sort_order: found ? found.sort_order : db.zones.length + 1, zone: zone.zone};

			db.zones = found ? db.zones.map((one) => (one.id === zone.id ? row : one)) : [...db.zones, row];

			return json(row);
		}

		if (name === 'delete_delivery_zone') {
			db.zones = db.zones.filter((one) => one.id !== args.zone_id);

			return json(null);
		}

		if (name === 'reorder_delivery_zones') {
			args.ids.forEach((id, n) => {
				db.zones.find((one) => one.id === id).sort_order = n + 1;
			});

			return json(null);
		}

		db.settings = {...args.settings};

		return json(db.settings);
	});
	await ctx.page.goto(`${ORIGIN}/admin.html`);
	await ctx.page.evaluate((value) => localStorage.setItem('hotaru-admin-auth', JSON.stringify(value)), session());
	await ctx.page.goto(`${ORIGIN}/admin.html`);
	await ctx.page.locator('#admin-tab-entrega').waitFor();

	return {...ctx, db};
}

const rows = (page) => page.locator('.admin-zone').evaluateAll((all) => all.map((one) => one.querySelector('.admin-product-name').textContent + ' | ' + one.querySelector('.admin-product-meta').textContent.replace(/\s+/g, ' ')));

try {
	const {context, db, errors, page} = await adminPage();

	page.on('dialog', (dialog) => dialog.accept());

	await check('the Entrega tab lists every zone with its zone, fee, and state', async () => {
		await page.click('#admin-tab-entrega');
		await page.locator('.admin-zone').first().waitFor();
		assert.deepEqual(await rows(page), ['Boa Vista | Zona 1 · R$ 8,00', 'Pina | Zona 2 · R$ 12,00 · desligado']);
		assert.equal(plain(await page.locator('.admin-head h2').textContent()), 'Bairros (1 ligados de 2)');
	});

	await check('Novo bairro adds a zone, and a fee of 0 is grátis', async () => {
		await page.click('#admin-zone-new');
		await page.fill('#zone-bairro', 'Recife');
		await page.fill('#zone-zone', 'Zona 1');
		await page.fill('#zone-fee', '0');
		await page.click('#zone-save');
		await page.locator('.admin-done').waitFor();
		assert.deepEqual(await rows(page), ['Boa Vista | Zona 1 · R$ 8,00', 'Pina | Zona 2 · R$ 12,00 · desligado', 'Recife | Zona 1 · grátis']);
		assert.deepEqual(db.calls.find(([name]) => name === 'save_delivery_zone')[1].zone, {active: true, bairro: 'Recife', fee_cents: 0, id: null, zone: 'Zona 1'});
	});

	await check('Editar changes a fee, and a fee that is not a price is refused here', async () => {
		await page.locator('#admin-zone-z1 button:has-text("Editar")').click();
		await page.fill('#zone-fee', 'oito');
		await page.click('#zone-save');
		assert.equal(plain(await page.locator('.admin-form .admin-note').textContent()), 'Escreva a taxa em reais, como 8,00, ou 0 para grátis.');
		await page.fill('#zone-fee', '9,50');
		await page.click('#zone-save');
		await page.locator('.admin-done').waitFor();
		assert.equal((await rows(page))[0], 'Boa Vista | Zona 1 · R$ 9,50');
	});

	await check('Ligar and Desligar flip a zone, and the arrows reorder', async () => {
		await page.locator('#admin-zone-z2 button:has-text("Ligar")').click();
		await page.locator('.admin-done:has-text("Pina: ligado.")').waitFor();
		assert.equal((await rows(page))[1], 'Pina | Zona 2 · R$ 12,00');
		await page.locator('#admin-zone-z3 button[aria-label="Subir Recife"]').click();
		await page.waitForFunction(() => document.querySelectorAll('.admin-zone')[1] && document.querySelectorAll('.admin-zone')[1].id === 'admin-zone-z3');
		assert.deepEqual(db.calls.filter(([name]) => name === 'reorder_delivery_zones').at(-1)[1], {ids: ['z1', 'z3', 'z2']});
		assert.equal(await page.locator('#admin-zone-z1 button[aria-label="Subir Boa Vista"]').isDisabled(), true);
	});

	await check('Excluir asks first and removes the zone', async () => {
		await page.locator('#admin-zone-z2 button:has-text("Excluir")').click();
		await page.locator('.admin-done:has-text("Pina: excluído.")').waitFor();
		assert.equal(await page.locator('#admin-zone-z2').count(), 0);
	});

	await check('the delivery note and the free-delivery amount save', async () => {
		await page.fill('#delivery-note', 'Entregas às terças e quintas, depois das 18h');
		await page.fill('#delivery-free', '100,00');
		await page.click('#delivery-settings-save');
		await page.locator('.admin-done:has-text("Aviso salvo.")').waitFor();
		assert.deepEqual(db.settings, {free_above_cents: 10000, note: 'Entregas às terças e quintas, depois das 18h'});
		assert.equal(await page.inputValue('#delivery-free'), '100,00');
		assert.deepEqual(errors, []);
	});
	await context.close();

	await check('before the delivery SQL, the tab says what to run', async () => {
		const ctx = await adminPage({installed: false});

		await ctx.page.click('#admin-tab-entrega');
		await ctx.page.locator('.admin-note:has-text("store-hardening.sql")').waitFor();
		assert.equal(plain(await ctx.page.locator('.admin-note').last().textContent()), 'A entrega ainda não está no banco: rode supabase/store-hardening.sql (versão 7) do card tracker no Supabase.');
		await ctx.context.close();
	});
}
finally {
	await browser.close();
	server.kill();
}

done();

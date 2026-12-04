// Checks that closing an order is safe to retry (developer review M3) in
// headless Chromium, against the built pages served from this folder and a
// stand-in for Supabase whose place_order keeps orders by request_id, as
// supabase/store-hardening.sql (version 4) in the tracker repo does. Nothing
// touches the real project.
//
// Covers: the server makes the order but the response is dropped; the
// buyer's cards then read as reserved, yet Fechar pedido stays on, and the
// retry sends the same request_id and the same cards, gets the same order
// back, and shows the success screen, with one order made; after a lost
// response the retry keeps the lost request_id even when the cart or the
// delivery changed (review M1), and survives a reload; a 5xx or non-JSON
// reply counts as a lost response; a changed cart with no lost response gets
// a new request_id; an attempt older than 48 hours is dropped, and a reply
// whose hold has passed never shows as placed (review H1); a database
// without the request_id argument (PGRST202) still closes the order, by
// calling again without it.
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/order-retry-check.mjs

import assert from 'node:assert/strict';

import {ORIGIN, chromium, listing, open, plain, runner, startServer} from './helpers.mjs';

const {check, done} = runner();

const ONE = listing('sv-001', 'Carta Um', {id: 'c-1', price_brl: 30});
const TWO = listing('sv-002', 'Carta Dois', {id: 'c-2', price_brl: 20});
const cartItem = (row) => ({cardId: row.card_id, condition: 'Near Mint', finish: null, id: row.id, imagePath: null, language: 'en', name: row.name, number: row.number, price: row.price_brl, setName: 'Teste'});

const server = await startServer();
const browser = await chromium.launch();

// A place_order that behaves like the server (store-hardening.sql v8): a
// request_id whose order is pending gets it back, before any delivery
// check; one whose order expired (server.expired) makes a new order; a card
// already reserved is taken. drop: how many next responses are lost after
// the order is made. garble: how many next responses, after the order is
// made, are a 502 HTML page. legacy: the database has no request_id argument
// yet. past: the next new order's hold has already passed.
function fakeServer(state, {legacy = false} = {}) {
	const server = {calls: [], drop: 0, expired: new Set(), garble: 0, lose: 0, orders: new Map(), past: false, statusDown: false};

	server.install = (context) => context.route('**/rest/v1/rpc/place_order', async (route) => {
		const args = route.request().postDataJSON();
		const ids = args.items || [];

		server.calls.push(args);

		// lose: the call never reaches the server, so nothing is made.
		if (server.lose > 0) {
			server.lose -= 1;

			return route.abort();
		}

		if (legacy && 'request_id' in args) {
			return route.fulfill({body: JSON.stringify({code: 'PGRST202', message: 'Could not find the function public.place_order(buyer_name, buyer_note, buyer_phone, items, request_id) in the schema cache'}), contentType: 'application/json', status: 404});
		}

		let order = args.request_id && server.orders.get(args.request_id);

		if (order && server.expired.has(order.code)) {
			order = null;
		}

		if (!order) {
			const taken = ids.filter((id) => state.status[id] === 'reserved');

			if (taken.length) {
				return route.fulfill({body: JSON.stringify({unavailable: taken, unavailable_kits: []}), contentType: 'application/json'});
			}

			ids.forEach((id) => {
				state.status[id] = 'reserved';
			});
			server.made = (server.made || 0) + 1;
			order = {code: `HTR-${String(41 + server.made).padStart(4, '0')}`, receipt_token: `99999999-8888-4777-8666-${String(555555555554 + server.made)}`, reserved_until: new Date(Date.now() + (server.past ? -60e3 : 48 * 3600e3)).toISOString(), total: ids.length ? 50 : 0, ...(args.delivery ? {delivery_fee: 8} : {})};
			Object.defineProperty(order, 'held', {enumerable: false, value: {delivery: args.delivery ? 'address' : 'handoff', ids}});
			server.past = false;
			server.orders.set(args.request_id || `none-${server.made}`, order);
		}

		if (server.garble > 0) {
			server.garble -= 1;

			return route.fulfill({body: '<html><body>502 Bad Gateway</body></html>', contentType: 'text/html', status: 502});
		}

		if (server.drop > 0) {
			server.drop -= 1;

			return route.abort();
		}

		return route.fulfill({body: JSON.stringify(order), contentType: 'application/json'});
	});

	// order_status, as the server's: each order's items (with listing_id)
	// and its delivery method and fee.
	server.installStatus = (context) => context.route('**/rest/v1/rpc/order_status', (route) => {
		if (server.statusDown) {
			return route.abort();
		}

		const {tokens} = route.request().postDataJSON();
		const rows = [...server.orders.values()].filter((order) => tokens.includes(order.receipt_token)).map((order) => ({
			code: order.code,
			created_at: new Date().toISOString(),
			delivery_fee: order.delivery_fee || 0,
			delivery_method: order.held.delivery,
			items: order.held.ids.map((id) => {
				const row = state.catalog.find((one) => one.id === id);

				return {bundle_id: null, bundle_name: null, card_id: row.card_id, language: row.language, listing_id: row.id, name: row.name, number: row.number, price_brl: row.price_brl, set_name: row.set_name};
			}),
			reserved_until: order.reserved_until,
			status: 'pending',
			token: order.receipt_token,
			total: order.total,
		}));

		return route.fulfill({body: JSON.stringify(rows), contentType: 'application/json'});
	});

	return server;
}

async function ready(page) {
	await page.waitForFunction(() => document.getElementById('order-submit') && !document.getElementById('order-submit').disabled);
	await page.fill('#order-name', 'Bia');
	await page.fill('#order-phone', '81 98888-0000');
}

async function cartPage(state, items, options, before = null) {
	const ctx = await open(browser, {height: 844, width: 390}, state);
	const fake = fakeServer(state, options);

	await fake.install(ctx.context);
	await fake.installStatus(ctx.context);
	await ctx.page.goto(`${ORIGIN}/pedido.html`);
	await ctx.page.evaluate((list) => localStorage.setItem('hotaru.cart', JSON.stringify(list)), items.map(cartItem));

	if (before) {
		await ctx.page.evaluate(before);
	}

	await ctx.page.goto(`${ORIGIN}/pedido.html`);

	if (state.delivery) {
		await ctx.page.waitForFunction(() => performance.getEntriesByType('resource').some((entry) => entry.name.includes('/rpc/store_delivery')));
		await ctx.page.waitForTimeout(200);
	}

	await ready(ctx.page);

	return {...ctx, fake};
}

const ZONES = {free_above_cents: null, note: '', zones: [{bairro: 'Boa Vista', fee_cents: 800, zone: 'Zona 1'}]};
const lostError = (page) => page.waitForFunction(() => document.getElementById('order-error').textContent.includes('a conexão caiu'));
const savedOrders = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('hotaru.orders') || '[]').map((one) => one.token));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

try {
	await check('a dropped response, then a retry, makes one order and shows the success screen', async () => {
		const state = {catalog: [ONE, TWO], status: {}};
		const {context, errors, fake, page} = await cartPage(state, [ONE, TWO]);

		fake.drop = 1;
		await page.click('#order-submit');
		await page.waitForFunction(() => document.getElementById('order-error').textContent.includes('a conexão caiu'));
		assert.match(plain(await page.locator('#order-error').textContent()), /Toque em Fechar pedido de novo: se ele já tinha sido registrado, aparece o mesmo pedido, sem reservar as cartas outra vez\./);
		assert.equal(fake.orders.size, 1, 'the server made the order');

		// The page now reads the buyer's own cards as reserved; the retry
		// must still go out, with the same attempt.
		await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
		await page.waitForFunction(() => !document.getElementById('order-submit').disabled);
		assert.equal(await page.locator('.cart-off').count(), 0, 'the lost order\'s cards are not shown as taken');
		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();

		assert.equal(fake.calls.length, 2);
		assert.match(fake.calls[0].request_id, UUID);
		assert.equal(fake.calls[1].request_id, fake.calls[0].request_id, 'the retry sends the same request_id');
		assert.deepEqual(fake.calls[1].items, fake.calls[0].items);
		assert.equal(fake.orders.size, 1, 'one order');
		assert.match(plain(await page.locator('.order-done h2').textContent()), /HTR-0042/);
		assert.equal(await page.evaluate(() => localStorage.getItem('hotaru.orderAttempt')), null, 'the attempt ends with the order');
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('M1: after a lost response, a changed cart retries with the lost request_id first', async () => {
		const state = {catalog: [ONE, TWO], status: {}};
		const {context, errors, fake, page} = await cartPage(state, [ONE, TWO]);

		fake.drop = 1;
		await page.click('#order-submit');
		await lostError(page);
		await page.waitForFunction(() => !document.getElementById('order-submit').disabled);

		// The buyer takes a card out: the lost order may exist, so the same
		// request_id goes first and the server hands that order back.
		await page.click('button[aria-label="Remover Carta Dois"]');
		await page.waitForFunction(() => !document.getElementById('order-submit').disabled);
		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		assert.equal(fake.calls.length, 2);
		assert.equal(fake.calls[1].request_id, fake.calls[0].request_id, 'the lost request_id is tried first');
		assert.equal(fake.orders.size, 1, 'one order');
		assert.match(plain(await page.locator('.order-done h2').textContent()), /HTR-0042/);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('a changed cart with no lost response gets a new request_id', async () => {
		const state = {catalog: [ONE, TWO], status: {}};
		const {context, errors, fake, page} = await cartPage(state, [ONE, TWO]);

		// The server answers with an error: no order, nothing lost.
		await context.route('**/rest/v1/rpc/place_order', (route) => route.fulfill({body: JSON.stringify({code: '22023', message: 'Type a name of up to 80 characters.'}), contentType: 'application/json', status: 400}), {times: 1});
		await page.click('#order-submit');
		await page.waitForFunction(() => document.getElementById('order-error').textContent.includes('O pedido não foi fechado.'));
		const first = await page.evaluate(() => JSON.parse(localStorage.getItem('hotaru.orderAttempt')).id);

		await page.click('button[aria-label="Remover Carta Dois"]');
		await page.waitForFunction(() => !document.getElementById('order-submit').disabled);
		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		assert.equal(fake.calls.length, 1);
		assert.match(fake.calls[0].request_id, UUID);
		assert.notEqual(fake.calls[0].request_id, first);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('M1 scenario A: lost response, switch to hand-off and change the cart, tap again: the original order and delivery on the done screen, Meus pedidos, and the new card kept', async () => {
		const THREE = listing('sv-003', 'Carta Tres', {id: 'c-3', price_brl: 15});
		const state = {catalog: [ONE, TWO, THREE], delivery: ZONES, status: {}};
		const {context, errors, fake, page} = await cartPage(state, [ONE, TWO]);

		await page.check('#delivery-address');
		await page.selectOption('#delivery-bairro', 'Boa Vista');
		await page.fill('#delivery-street', 'Rua da Aurora');
		await page.fill('#delivery-number', '100');
		fake.drop = 1;
		await page.click('#order-submit');
		await lostError(page);

		// The buyer switches to hand-off, takes a card out, and adds another.
		await page.check('#delivery-handoff');
		await page.click('button[aria-label="Remover Carta Dois"]');
		await page.evaluate((item) => {
			localStorage.setItem('hotaru.cart', JSON.stringify([...JSON.parse(localStorage.getItem('hotaru.cart')), item]));
			window.dispatchEvent(new StorageEvent('storage', {key: 'hotaru.cart'}));
		}, cartItem(THREE));
		await page.reload();
		await ready(page);
		await page.waitForFunction(() => document.querySelectorAll('.cart-item').length === 2);
		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		assert.equal(fake.calls.length, 2);
		assert.equal(fake.calls[1].request_id, fake.calls[0].request_id, 'the same request_id after the cart and delivery changed');
		assert.equal(fake.orders.size, 1, 'one order');
		assert.match(plain(await page.locator('.order-done h2').textContent()), /HTR-0042/);
		const listed = await page.locator('.order-done .order-items li').allTextContents();

		assert.equal(listed.length, 2, 'the original two items');
		assert.ok(listed[0].includes('Carta Um') && listed[1].includes('Carta Dois'), `the original items: ${listed}`);
		assert.equal(plain(await page.locator('.order-done .order-delivery').textContent()), 'Entrega no seu endereço: R$ 8,00, já no total.', 'the original delivery');
		assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('hotaru.cart')).map((item) => item.id)), ['c-3'], 'the newly added card stays in the cart');
		assert.deepEqual(await savedOrders(page), ['99999999-8888-4777-8666-555555555555'], 'saved to hotaru.orders');
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('M1: the first call never reached the server, the cart changed: the retry with the lost id places a new order, and the done screen lists the current cart (order_status)', async () => {
		const THREE = listing('sv-003', 'Carta Tres', {id: 'c-3', price_brl: 15});
		const state = {catalog: [ONE, TWO, THREE], status: {}};
		const {context, errors, fake, page} = await cartPage(state, [ONE, TWO]);

		fake.lose = 1;
		await page.click('#order-submit');
		await lostError(page);
		assert.equal(fake.orders.size, 0, 'nothing was made');
		await page.click('button[aria-label="Remover Carta Dois"]');
		await page.evaluate((item) => localStorage.setItem('hotaru.cart', JSON.stringify([...JSON.parse(localStorage.getItem('hotaru.cart')), item])), cartItem(THREE));
		await page.reload();
		await ready(page);
		await page.waitForFunction(() => document.querySelectorAll('.cart-item').length === 2);
		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		assert.equal(fake.calls[1].request_id, fake.calls[0].request_id, 'the lost request_id goes first');
		assert.deepEqual(fake.calls[1].items.sort(), ['c-1', 'c-3']);
		const listed = await page.locator('.order-done .order-items li').allTextContents();

		assert.ok(listed.length === 2 && listed.some((one) => one.includes('Carta Um')) && listed.some((one) => one.includes('Carta Tres')) && !listed.some((one) => one.includes('Carta Dois')), `the current cart's items: ${listed}`);
		assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('hotaru.cart'))), [], 'the ordered cards leave the cart');
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('M1: when order_status cannot be read, a recovered order falls back to the saved items and delivery', async () => {
		const THREE = listing('sv-003', 'Carta Tres', {id: 'c-3', price_brl: 15});
		const state = {catalog: [ONE, TWO, THREE], delivery: ZONES, status: {}};
		const {context, errors, fake, page} = await cartPage(state, [ONE, TWO]);

		await page.check('#delivery-address');
		await page.selectOption('#delivery-bairro', 'Boa Vista');
		await page.fill('#delivery-street', 'Rua da Aurora');
		await page.fill('#delivery-number', '100');
		fake.drop = 1;
		await page.click('#order-submit');
		await lostError(page);
		await page.evaluate((item) => localStorage.setItem('hotaru.cart', JSON.stringify([...JSON.parse(localStorage.getItem('hotaru.cart')), item])), cartItem(THREE));
		await page.reload();
		await ready(page);
		await page.waitForFunction(() => document.querySelectorAll('.cart-item').length === 3);
		fake.statusDown = true;
		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		const listed = await page.locator('.order-done .order-items li').allTextContents();

		assert.ok(listed.length === 2 && listed[0].includes('Carta Um') && listed[1].includes('Carta Dois'), `the saved items: ${listed}`);
		assert.equal(plain(await page.locator('.order-done .order-delivery').textContent()), 'Entrega no seu endereço: R$ 8,00, já no total.');
		assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('hotaru.cart')).map((item) => item.id)), ['c-3']);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('H1: a lost attempt older than 48 hours is dropped with its saved items', async () => {
		const state = {catalog: [ONE], status: {}};
		const old = {at: new Date(Date.now() - 49 * 3600e3).toISOString(), cart: 'card:c-9', id: 'aaaaaaaa-0000-4000-8000-000000000002', lost: ['c-9'], lostDelivery: 'address', lostItems: [cartItem(TWO)]};
		const {context, errors, fake, page} = await cartPage(state, [ONE], undefined, `localStorage.setItem('hotaru.orderAttempt', ${JSON.stringify(JSON.stringify(old))})`);

		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		assert.notEqual(fake.calls[0].request_id, old.id);
		const listed = await page.locator('.order-done .order-items li').allTextContents();

		assert.ok(listed.length === 1 && listed[0].includes('Carta Um'), `the current cart's item: ${listed}`);
		assert.equal(await page.locator('.order-done .order-delivery').count(), 0);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('M1 scenario B: lost response, reload: Fechar pedido is on and the retry recovers the order', async () => {
		const state = {catalog: [ONE, TWO], status: {}};
		const {context, errors, fake, page} = await cartPage(state, [ONE, TWO]);

		fake.drop = 1;
		await page.click('#order-submit');
		await lostError(page);
		// The check reads the cards as reserved after the reload.
		const checked = page.waitForResponse((response) => response.url().includes('/rpc/listing_status'));

		await page.reload();
		await checked;
		await ready(page);
		await page.waitForTimeout(200);
		assert.equal(await page.locator('.cart-off').count(), 0, 'the lost order\'s cards are not shown as taken after a reload');
		assert.equal(await page.locator('#order-submit').isDisabled(), false);
		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		assert.equal(fake.calls.length, 2);
		assert.equal(fake.calls[1].request_id, fake.calls[0].request_id);
		assert.equal(fake.orders.size, 1);
		assert.match(plain(await page.locator('.order-done h2').textContent()), /HTR-0042/);
		assert.deepEqual(await savedOrders(page), ['99999999-8888-4777-8666-555555555555']);
		assert.equal(await page.evaluate(() => localStorage.getItem('hotaru.orderAttempt')), null);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('M1: a 502 HTML reply counts as a lost response, and the retry recovers the order', async () => {
		const state = {catalog: [ONE], status: {}};
		const {context, errors, fake, page} = await cartPage(state, [ONE]);

		fake.garble = 1;
		await page.click('#order-submit');
		await lostError(page);
		await page.waitForFunction(() => !document.getElementById('order-submit').disabled);
		assert.equal(await page.locator('.cart-off').count(), 0);
		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		assert.equal(fake.calls[1].request_id, fake.calls[0].request_id);
		assert.equal(fake.orders.size, 1);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('H1: an attempt older than 48 hours is dropped, and a new request_id goes out', async () => {
		const state = {catalog: [ONE], status: {}};
		const old = {at: new Date(Date.now() - 49 * 3600e3).toISOString(), cart: 'card:c-1', id: 'aaaaaaaa-0000-4000-8000-000000000001', lost: ['c-1']};
		const {context, errors, fake, page} = await cartPage(state, [ONE], undefined, `localStorage.setItem('hotaru.orderAttempt', ${JSON.stringify(JSON.stringify(old))})`);

		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		assert.match(fake.calls[0].request_id, UUID);
		assert.notEqual(fake.calls[0].request_id, old.id);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('H1: the server replaces an expired order: a lost attempt replayed after the hold gets a new order', async () => {
		const state = {catalog: [ONE], status: {}};
		const {context, errors, fake, page} = await cartPage(state, [ONE]);

		fake.drop = 1;
		await page.click('#order-submit');
		await lostError(page);
		fake.expired.add('HTR-0042');
		state.status = {};
		await page.waitForFunction(() => !document.getElementById('order-submit').disabled);
		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		assert.equal(fake.calls[1].request_id, fake.calls[0].request_id);
		assert.match(plain(await page.locator('.order-done h2').textContent()), /HTR-0043/);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('H1: a reply whose hold has passed shows a message and keeps the cart', async () => {
		const state = {catalog: [ONE], status: {}};
		const {context, errors, fake, page} = await cartPage(state, [ONE]);

		fake.past = true;
		await page.click('#order-submit');
		await page.waitForFunction(() => document.body.textContent.includes('Esse pedido venceu'));
		assert.equal(await page.locator('.order-done').count(), 0, 'no confirmation');
		assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('hotaru.cart')).length), 1, 'the cart is kept');
		assert.equal(await page.evaluate(() => localStorage.getItem('hotaru.lastOrder')), null);
		assert.deepEqual(await savedOrders(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('a database without request_id (before the SQL runs) still closes the order', async () => {
		const state = {catalog: [ONE], status: {}};
		const {context, errors, fake, page} = await cartPage(state, [ONE], {legacy: true});

		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		assert.equal(fake.calls.length, 2);
		assert.ok('request_id' in fake.calls[0]);
		assert.ok(!('request_id' in fake.calls[1]), 'the second call leaves request_id out');
		assert.equal(fake.orders.size, 1);
		assert.deepEqual(errors, []);
		await context.close();
	});
}
finally {
	await browser.close();
	server.kill();
}

done();

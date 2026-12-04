// Checks local delivery by bairro at checkout (pedido.html; the card
// tracker's plans/hotaru-delivery-plan.md) in headless Chromium, against the
// built pages served from this folder and a stand-in for Supabase whose
// store_delivery answers the zones. Nothing touches the real project.
//
// Covers: with no active zone (or no store_delivery yet) the form has no
// delivery choice and sends no delivery, as before; with zones, the choice
// shows hand-off by default and the address form only when chosen, with
// each bairro's zone and fee, the out-of-area line, the delivery-days note,
// the free-delivery line, and the Pix-first line; the total adds the fee and
// drops it at the free-delivery amount; a missing bairro, street, or number
// is said before anything is sent; the payload carries method, bairro, and
// address but never a fee; the confirmation and Meus pedidos show the fee
// line and keep no address in the browser; an address order says the cards go
// to the address and the owner calls before delivery, a hand-off order keeps
// the old arrange-by-phone line, in the confirmation and in Meus pedidos; the
// server's delivery errors are shown in Portuguese.
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/delivery-check.mjs

import assert from 'node:assert/strict';

import {ORIGIN, chromium, listing, noSideways, open, plain, runner, startServer} from './helpers.mjs';

const {check, done} = runner();

const CARD = listing('sv-001', 'Carta Um', {id: 'c-1', price_brl: 30});
const CART = [{cardId: 'sv-001', condition: 'Near Mint', finish: null, id: 'c-1', imagePath: null, language: 'en', name: 'Carta Um', number: '001', price: 30, setName: 'Teste'}];
const ZONES = {
	free_above_cents: 10000,
	note: 'Entregas às terças e quintas, depois das 18h',
	zones: [
		{bairro: 'Boa Vista', fee_cents: 800, zone: 'Zona 1'},
		{bairro: 'Casa Forte', fee_cents: 1800, zone: 'Zona 3'},
	],
};

const CANCEL = ' Sem pagamento até o prazo, o pedido é cancelado e as cartas voltam para o catálogo.';
const HANDOFF_AFTER = 'Depois de pagar, é só aguardar: o Eric confere o pagamento e combina a entrega com você pelo telefone que você deixou.' + CANCEL;
const ADDRESS_AFTER = 'Depois de pagar, é só aguardar: o Eric confere o pagamento. As cartas vão ser entregues no endereço que você informou. Antes de sair para a entrega, a gente avisa você pelo telefone que você deixou.' + CANCEL;

const server = await startServer();
const browser = await chromium.launch();

async function cartPage(state, cart = CART, viewport = {height: 844, width: 390}) {
	const ctx = await open(browser, viewport, state);

	await ctx.page.goto(`${ORIGIN}/pedido.html`);
	await ctx.page.evaluate((items) => localStorage.setItem('hotaru.cart', JSON.stringify(items)), cart);
	await ctx.page.goto(`${ORIGIN}/pedido.html`);
	await ctx.page.waitForFunction(() => document.getElementById('order-submit') && !document.getElementById('order-submit').disabled);
	// store_delivery has answered (or failed) once its call is in.
	await ctx.page.waitForFunction(() => performance.getEntriesByType('resource').some((entry) => entry.name.includes('/rpc/store_delivery')));
	await ctx.page.waitForTimeout(200);

	return ctx;
}

const fill = async (page) => {
	await page.fill('#order-name', 'Bia');
	await page.fill('#order-phone', '81 98888-0000');
};

const placed = (state) => state.calls.filter(([name]) => name === 'place_order').map(([, args]) => args);

try {
	await check('with no store_delivery yet, there is no delivery choice, and the order sends no delivery', async () => {
		const state = {catalog: [CARD]};
		const {context, errors, page} = await cartPage(state);

		assert.equal(await page.locator('.delivery-choice').isVisible(), false);
		assert.equal(plain(await page.locator('.cart-total').textContent()), 'Total: R$ 30,00 (1 carta)');
		await fill(page);
		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		assert.equal(placed(state).length, 1);
		assert.equal('delivery' in placed(state)[0], false);
		assert.equal(await page.locator('.order-delivery').count(), 0);
		assert.equal(plain(await page.locator('.order-done .order-after').textContent()), HANDOFF_AFTER);
		assert.deepEqual(errors, []);
		await context.close();
	});

	await check('with zero active zones, the choice stays hidden', async () => {
		const state = {catalog: [CARD], delivery: {free_above_cents: null, note: 'x', zones: []}};
		const {context, errors, page} = await cartPage(state);

		assert.equal(await page.locator('.delivery-choice').isVisible(), false);
		assert.equal(await page.locator('#delivery-address').isVisible(), false);
		assert.deepEqual(errors, []);
		await context.close();
	});

	const state = {
		catalog: [CARD],
		delivery: ZONES,
		placeOrder: (args, json) => json({code: 'HTR-0042', delivery_fee: args.delivery ? 8 : 0, receipt_token: '99999999-8888-4777-8666-555555555555', reserved_until: new Date(Date.now() + 48 * 3600e3).toISOString(), total: args.delivery ? 38 : 30}),
	};
	const {context, errors, page} = await cartPage(state);

	await check('with zones, the choice shows hand-off by default and the address form only when chosen', async () => {
		assert.equal(await page.locator('.delivery-choice').isVisible(), true);
		assert.equal(plain(await page.locator('label[for="delivery-handoff"]').textContent()), 'Retirar em mãos no trabalho (grátis)');
		assert.equal(plain(await page.locator('label[for="delivery-address"]').textContent()), 'Entrega no meu endereço');
		assert.equal(await page.locator('#delivery-handoff').isChecked(), true);
		assert.equal(await page.locator('.delivery-address').isVisible(), false);
		assert.equal(plain(await page.locator('.cart-total').textContent()), 'Total: R$ 30,00 (1 carta)');

		await page.check('#delivery-address');
		assert.equal(await page.locator('.delivery-address').isVisible(), true);
		assert.deepEqual((await page.locator('#delivery-bairro option').allTextContents()).map(plain), ['Escolha o bairro', 'Boa Vista · Zona 1 · R$ 8,00', 'Casa Forte · Zona 3 · R$ 18,00']);
		assert.equal(plain(await page.locator('.delivery-missing').textContent()), 'Seu bairro não está na lista? Ainda não entregamos aí.');
		assert.equal(plain(await page.locator('.delivery-note').textContent()), 'Entregas às terças e quintas, depois das 18h');
		assert.equal(plain(await page.locator('.delivery-free').textContent()), 'Entrega grátis em pedidos a partir de R$ 100,00 em itens.');
		assert.equal(plain(await page.locator('.delivery-pix').textContent()), 'O Pix vem antes da entrega: o Eric sai para entregar depois de confirmar o pagamento.');
		for (const id of ['delivery-street', 'delivery-number', 'delivery-complement', 'delivery-reference']) {
			assert.equal(await page.locator(`#${id}`).isVisible(), true, id);
		}
	});

	await check('the total adds the bairro\'s fee and follows a change of bairro', async () => {
		await page.selectOption('#delivery-bairro', 'Boa Vista');
		assert.equal(plain(await page.locator('.cart-total').textContent()), 'Itens: R$ 30,00 (1 carta) · Entrega: R$ 8,00 · Total: R$ 38,00');
		await page.selectOption('#delivery-bairro', 'Casa Forte');
		assert.equal(plain(await page.locator('.cart-total').textContent()), 'Itens: R$ 30,00 (1 carta) · Entrega: R$ 18,00 · Total: R$ 48,00');
		await page.check('#delivery-handoff');
		assert.equal(plain(await page.locator('.cart-total').textContent()), 'Total: R$ 30,00 (1 carta)');
		assert.equal(await page.locator('.delivery-address').isVisible(), false);
		await page.check('#delivery-address');
		assert.equal(plain(await page.locator('.cart-total').textContent()), 'Itens: R$ 30,00 (1 carta) · Entrega: R$ 18,00 · Total: R$ 48,00', 'the bairro is kept');
	});

	await check('a missing bairro, street, or number is said before anything is sent', async () => {
		await fill(page);
		await page.selectOption('#delivery-bairro', '');
		await page.click('#order-submit');
		assert.equal(plain(await page.locator('#order-error').textContent()), 'Escolha o seu bairro.');
		assert.equal(await page.locator('#delivery-bairro').getAttribute('aria-invalid'), 'true');
		await page.selectOption('#delivery-bairro', 'Boa Vista');
		await page.click('#order-submit');
		assert.equal(plain(await page.locator('#order-error').textContent()), 'Escreva a rua.');
		await page.fill('#delivery-street', 'Rua da Aurora');
		await page.click('#order-submit');
		assert.equal(plain(await page.locator('#order-error').textContent()), 'Escreva o número.');
		assert.equal(placed(state).length, 0);
	});

	await check('the order sends the method, bairro, and address, never a fee, and the confirmation shows the fee', async () => {
		await page.fill('#delivery-number', '100');
		await page.fill('#delivery-complement', 'apto 2');
		await page.fill('#delivery-reference', 'perto da ponte');
		await page.click('#order-submit');
		await page.locator('.order-done').waitFor();
		assert.deepEqual(placed(state)[0].delivery, {bairro: 'Boa Vista', complement: 'apto 2', method: 'address', number: '100', reference: 'perto da ponte', street: 'Rua da Aurora'});
		assert.ok(!JSON.stringify(placed(state)[0]).includes('fee'), 'no fee in the payload');
		assert.equal(plain(await page.locator('.order-done .order-total').textContent()), 'Total: R$ 38,00');
		assert.equal(plain(await page.locator('.order-done .order-delivery').textContent()), 'Entrega no seu endereço: R$ 8,00, já no total.');
		assert.equal(await page.locator('.order-done .cart-changed').count(), 0, 'the total matches what the cart showed');
		assert.equal(plain(await page.locator('.order-done .order-after').textContent()), ADDRESS_AFTER);
		assert.ok(!(await page.locator('.order-done').textContent()).includes('combina a entrega'), 'no hand-off wording on an address order');
		const kept = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))));
		assert.ok(!kept.includes('Aurora') && !kept.includes('perto da ponte'), 'the address is not kept in the browser');
		assert.deepEqual(errors, []);
	});
	await context.close();

	await check('at the free-delivery amount the fee is grátis', async () => {
		const rich = listing('sv-002', 'Carta Dois', {id: 'c-2', price_brl: 100});
		const ctx = await cartPage({catalog: [rich], delivery: ZONES}, [{...CART[0], cardId: 'sv-002', id: 'c-2', name: 'Carta Dois', price: 100}]);

		await ctx.page.check('#delivery-address');
		await ctx.page.selectOption('#delivery-bairro', 'Casa Forte');
		assert.equal(plain(await ctx.page.locator('.cart-total').textContent()), 'Itens: R$ 100,00 (1 carta) · Entrega: grátis · Total: R$ 100,00');
		assert.deepEqual(ctx.errors, []);
		await ctx.context.close();
	});

	await check('at 360 px the address form fits, each total part stays on one line, and the choices are 40 px tall', async () => {
		const ctx = await cartPage({catalog: [CARD], delivery: ZONES}, CART, {height: 780, width: 360});

		await ctx.page.check('#delivery-address');
		await ctx.page.selectOption('#delivery-bairro', 'Boa Vista');
		await noSideways(ctx.page, assert, 'pedido.html with the address form');
		for (const span of await ctx.page.locator('.cart-total span').all()) {
			const box = await span.evaluate((one) => one.getClientRects().length);

			assert.equal(box, 1, `${await span.textContent()} breaks across lines`);
		}
		for (const id of ['delivery-handoff', 'delivery-address']) {
			assert.ok((await ctx.page.locator(`label[for="${id}"]`).boundingBox()).height >= 40, id);
		}
		assert.ok((await ctx.page.locator('#order-submit').boundingBox()).height >= 40, 'submit');
		await ctx.context.close();
	});

	await check('Meus pedidos shows the fee line of an address order, and nothing for a hand-off', async () => {
		const row = (code, method, fee, total) => ({code, created_at: new Date().toISOString(), delivered_at: null, delivery_fee: fee, delivery_method: method, items: [{bundle_id: null, bundle_name: null, card_id: 'sv-001', condition: 'Near Mint', finish: 'Normal', image_path: null, kind: 'single', language: 'en', name: 'Carta Um', number: '001', price_brl: 30, set_name: 'Teste'}], paid_at: new Date().toISOString(), receipt_at: null, reserved_until: new Date(Date.now() + 3600e3).toISOString(), status: 'paid', token: `99999999-8888-4777-8666-55555555555${code.slice(-1)}`, total});
		const ctx = await open(browser, {height: 844, width: 390}, {orders: [row('HTR-0001', 'address', 8, 38), row('HTR-0002', 'handoff', 0, 30)]});

		await ctx.page.goto(`${ORIGIN}/meus-pedidos.html`);
		await ctx.page.evaluate(() => localStorage.setItem('hotaru.orders', JSON.stringify([{at: '2026-12-03T10:00:00Z', token: '99999999-8888-4777-8666-555555555551'}, {at: '2026-12-03T10:00:00Z', token: '99999999-8888-4777-8666-555555555552'}])));
		await ctx.page.goto(`${ORIGIN}/meus-pedidos.html`);
		await ctx.page.locator('#mine-HTR-0001').waitFor();
		assert.equal(plain(await ctx.page.locator('#mine-HTR-0001 .order-delivery').textContent()), 'Entrega no seu endereço: R$ 8,00, já no total.');
		assert.equal(plain(await ctx.page.locator('#mine-HTR-0001 .order-total').textContent()), 'Total: R$ 38,00');
		assert.equal(await ctx.page.locator('#mine-HTR-0002 .order-delivery').count(), 0);
		assert.equal(plain(await ctx.page.locator('#mine-HTR-0001 .mine-state').textContent()), 'Pagamento confirmado. As cartas vão ser entregues no endereço que você informou, e a gente avisa você antes de sair para a entrega.');
		assert.equal(plain(await ctx.page.locator('#mine-HTR-0002 .mine-state').textContent()), 'Pagamento confirmado. O Eric vai combinar a entrega com você.');
		assert.deepEqual(ctx.errors, []);
		await ctx.context.close();
	});

	await check('the server\'s delivery errors are shown in Portuguese', async () => {
		const messages = {
			'Choose hand-off or delivery.': 'Escolha entre retirar em mãos e receber no seu endereço.',
			'The complement holds up to 80 characters.': 'O complemento leva até 80 caracteres.',
			'The reference point holds up to 120 characters.': 'O ponto de referência leva até 120 caracteres.',
			'Type the house number of up to 20 characters.': 'Escreva o número da casa ou do prédio, com até 20 caracteres.',
			'Type the street of up to 120 characters.': 'Escreva a rua, com até 120 caracteres.',
			'We do not deliver to this bairro yet.': 'Ainda não entregamos nesse bairro. Escolha outro bairro ou a retirada em mãos.',
		};
		let answer = '';
		const ctx = await cartPage({catalog: [CARD], delivery: ZONES, placeOrder: (args, json) => json({code: 'P0001', message: answer}, 400)});

		await fill(ctx.page);
		await ctx.page.check('#delivery-address');
		await ctx.page.selectOption('#delivery-bairro', 'Boa Vista');
		await ctx.page.fill('#delivery-street', 'Rua da Aurora');
		await ctx.page.fill('#delivery-number', '100');

		for (const [english, portuguese] of Object.entries(messages)) {
			answer = english;
			await ctx.page.click('#order-submit');
			await ctx.page.waitForFunction((text) => document.getElementById('order-error').textContent.includes(text), portuguese);
			assert.equal(plain(await ctx.page.locator('#order-error').textContent()), `O pedido não foi fechado. ${portuguese}`);
		}

		assert.deepEqual(ctx.errors, []);
		await ctx.context.close();
	});
}
finally {
	await browser.close();
	server.kill();
}

done();

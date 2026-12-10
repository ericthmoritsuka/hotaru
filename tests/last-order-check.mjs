// Checks the last order on the cart page and the last-hour warning
// (2026-12 review, Medium 1 and 2) in headless Chromium, against the built
// pages served from this folder and a stand-in for Supabase whose
// order_status answers what the test sets. Nothing touches the real project.
//
// Covers: the cart asks order_status for the last order before showing its
// Pix; the Pix shows only while the server says pending, with the server's
// reserved_until, even past it (a receipt waiting for Eric); a cancelled or
// paid order shows its state in one line and no Pix, with or without cards in
// the cart; when order_status cannot be read, the saved order shows as
// before; Meus pedidos keeps a pending order open past its deadline and
// closes it only on the server's status; an order that expired with a
// receipt (store script v10, 7 days) says the receipt was not confirmed; in the last hour, with no receipt, the cart and Meus pedidos warn
// above the Pix, and not earlier or after a receipt.
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/last-order-check.mjs

import assert from 'node:assert/strict';

import {ORIGIN, chromium, open, plain, runner, startServer} from './helpers.mjs';

const {check, done} = runner();

const TOKEN = '99999999-8888-4777-8666-555555555555';
const HURRY = 'Faltam menos de 1 hora: pague e envie o comprovante agora para garantir as cartas.';
const inMinutes = (n) => new Date(Date.now() + n * 60e3).toISOString();
const saved = () => ({code: 'HTR-0042', delivery: 'handoff', deliveryFee: 0, items: [{language: 'en', name: 'Carta Um', number: '001', price: 30, setName: 'Teste'}], receiptToken: TOKEN, reservedUntil: inMinutes(24 * 60), total: 30});
const row = (fields) => ({code: 'HTR-0042', created_at: '2026-12-01T00:00:00Z', delivery_fee: 0, delivery_method: 'handoff', items: [{listing_id: 'c-1', language: 'en', name: 'Carta Um', number: '001', price_brl: 30, set_name: 'Teste'}], receipt_at: null, reserved_until: inMinutes(24 * 60), status: 'pending', token: TOKEN, total: 30, ...fields});
const CART = [{cardId: 'sv-002', condition: 'Near Mint', finish: null, id: 'c-2', imagePath: null, language: 'en', name: 'Carta Dois', number: '002', price: 20, setName: 'Teste'}];

const server = await startServer();
const browser = await chromium.launch();

async function cartPage(state, {cart = []} = {}) {
	const ctx = await open(browser, {height: 844, width: 390}, state);

	await ctx.page.goto(`${ORIGIN}/pedido.html`);
	await ctx.page.evaluate(([last, items]) => {
		localStorage.setItem('hotaru.lastOrder', JSON.stringify(last));
		localStorage.setItem('hotaru.cart', JSON.stringify(items));
	}, [saved(), cart]);
	await ctx.page.goto(`${ORIGIN}/pedido.html`);
	await ctx.page.waitForTimeout(600);

	return ctx;
}

const text = async (page) => plain(await page.locator('main').textContent());

try {
	await check('M1: a pending order shows the Pix with the server\'s deadline, after asking order_status', async () => {
		const state = {orders: [row({reserved_until: inMinutes(30)})]};
		const ctx = await cartPage(state);

		assert.deepEqual(state.calls.filter(([name]) => name === 'order_status').map(([, args]) => args.tokens), [[TOKEN]]);
		assert.equal(await ctx.page.locator('.order-done .pix-code').count(), 1);
		assert.equal(plain(await ctx.page.locator('.pix-hurry').textContent()), HURRY, 'the server deadline (30 min) drives the warning, not the saved 24 h');
		assert.deepEqual(ctx.errors, []);
		await ctx.context.close();
	});

	for (const [status, extra, expected] of [['cancelled', {}, /Pedido HTR-0042: Cancelado: as cartas voltaram para o catálogo\./], ['paid', {}, /Pedido HTR-0042: Pagamento confirmado\. O Eric vai combinar a entrega com você\./], ['paid', {delivered_at: '2026-12-02T00:00:00Z'}, /Pedido HTR-0042: Entregue\. Obrigado pela compra!/], ['expired', {}, /Pedido HTR-0042: Vencido/]]) {
		await check(`M1: a ${status}${extra.delivered_at ? ' and delivered' : ''} order shows its state and no Pix`, async () => {
			const ctx = await cartPage({orders: [row({status, ...extra})]});

			assert.equal(await ctx.page.locator('.pix-code').count(), 0);
			assert.equal(await ctx.page.locator('.receipt-file').count(), 0);
			assert.match(await text(ctx.page), expected);
			assert.match(await text(ctx.page), /Seu carrinho está vazio\./);
			assert.deepEqual(ctx.errors, []);
			await ctx.context.close();
		});
	}

	await check('M1: with cards in the cart, a cancelled order shows its state above the cart and no Pix', async () => {
		const ctx = await cartPage({orders: [row({status: 'cancelled'})]}, {cart: CART});

		await ctx.page.locator('.order-closed').waitFor();
		assert.equal(await ctx.page.locator('.order-open').count(), 0);
		assert.equal(await ctx.page.locator('.pix-code').count(), 0);
		assert.equal(await ctx.page.locator('#order-submit').count(), 1);
		await ctx.context.close();
	});

	await check('M1: with cards in the cart, a pending order keeps its Pix above the cart', async () => {
		const ctx = await cartPage({orders: [row({})]}, {cart: CART});

		await ctx.page.locator('.order-open summary').waitFor();
		assert.match(plain(await ctx.page.locator('.order-open summary').textContent()), /Pedido HTR-0042 aguardando pagamento/);
		await ctx.context.close();
	});

	await check('M1: a pending order past its deadline with a receipt still shows, waiting for Eric', async () => {
		const ctx = await cartPage({orders: [row({receipt_at: '2026-12-02T00:00:00Z', reserved_until: inMinutes(-10)})]});

		assert.equal(await ctx.page.locator('.order-done').count(), 1);
		assert.match(await text(ctx.page), /Comprovante enviado\./);
		assert.equal(await ctx.page.locator('.pix-hurry').count(), 0);
		await ctx.context.close();
	});

	await check('M1: when order_status cannot be read, the saved order shows as before', async () => {
		for (const fail of [{failRpc: ['order_status']}, {abortRpc: ['order_status']}]) {
			const ctx = await cartPage(fail);

			assert.equal(await ctx.page.locator('.order-done .pix-code').count(), 1);
			assert.equal(await ctx.page.locator('.pix-hurry').count(), 0);
			assert.deepEqual(ctx.errors, []);
			await ctx.context.close();
		}
	});

	await check('M1: Meus pedidos keeps a pending order past its deadline open, with the receipt state, not Vencido', async () => {
		const ctx = await open(browser, {height: 844, width: 390}, {orders: [row({receipt_at: '2026-12-02T00:00:00Z', reserved_until: inMinutes(-10)})]});

		await ctx.page.goto(`${ORIGIN}/meus-pedidos.html?p=${TOKEN}`);
		await ctx.page.locator('.mine-order').waitFor();
		assert.equal(await ctx.page.locator('.mine-order.mine-pending').count(), 1);
		assert.equal(plain(await ctx.page.locator('.mine-state').textContent()), 'Comprovante enviado: aguardando a conferência do Eric.');
		assert.match(plain(await ctx.page.locator('.mine-order').textContent()), /Comprovante enviado\. O Eric confere o pagamento/);
		assert.equal(await ctx.page.locator('.pix-code').count(), 1);
		assert.doesNotMatch(plain(await ctx.page.locator('.mine-order').textContent()), /Vencido/);
		assert.deepEqual(ctx.errors, []);
		await ctx.context.close();
	});

	await check('M1: Meus pedidos shows a server-expired order as Vencido, with no Pix', async () => {
		const ctx = await open(browser, {height: 844, width: 390}, {orders: [row({status: 'expired', reserved_until: inMinutes(-10)})]});

		await ctx.page.goto(`${ORIGIN}/meus-pedidos.html?p=${TOKEN}`);
		await ctx.page.locator('.mine-order').waitFor();
		assert.match(plain(await ctx.page.locator('.mine-state').textContent()), /^Vencido/);
		assert.equal(await ctx.page.locator('.pix-code').count(), 0);
		await ctx.context.close();
	});

	// Store script v10 (Eric, 2026-12-10): a receipt holds an order at most
	// 7 days; one that lapsed so says the receipt was not confirmed, not
	// that the payment never came, on Meus pedidos and on the cart page.
	await check('v10: an order that expired with a receipt says the receipt was not confirmed in 7 days', async () => {
		const RECEIPT = 'Vencido: o comprovante não foi confirmado em 7 dias, e as cartas voltaram para o catálogo. Fale com o Eric se você já pagou.';
		const ctx = await open(browser, {height: 844, width: 390}, {orders: [row({receipt_at: '2026-12-02T00:00:00Z', status: 'expired', reserved_until: inMinutes(-10)})]});

		await ctx.page.goto(`${ORIGIN}/meus-pedidos.html?p=${TOKEN}`);
		await ctx.page.locator('.mine-order').waitFor();
		assert.equal(plain(await ctx.page.locator('.mine-state').textContent()), RECEIPT);
		assert.deepEqual(ctx.errors, []);
		await ctx.context.close();

		const cart = await cartPage({orders: [row({receipt_at: '2026-12-02T00:00:00Z', status: 'expired'})]});

		assert.match(await text(cart.page), new RegExp(`Pedido HTR-0042: ${RECEIPT.replace(/[.]/g, '\\.')}`));
		assert.equal(await cart.page.locator('.pix-code').count(), 0);
		await cart.context.close();

		const plainExpired = await cartPage({orders: [row({status: 'expired'})]});

		assert.match(await text(plainExpired.page), /Vencido: o pagamento não chegou em 48 horas/, 'without a receipt: as before');
		await plainExpired.context.close();
	});

	await check('M2: Meus pedidos warns in the last hour, not two hours out, and not after a receipt', async () => {
		for (const [fields, warned] of [[{reserved_until: inMinutes(40)}, true], [{reserved_until: inMinutes(120)}, false], [{receipt_at: '2026-12-02T00:00:00Z', reserved_until: inMinutes(40)}, false]]) {
			const ctx = await open(browser, {height: 844, width: 390}, {orders: [row(fields)]});

			await ctx.page.goto(`${ORIGIN}/meus-pedidos.html?p=${TOKEN}`);
			await ctx.page.locator('.mine-order').waitFor();
			assert.equal(await ctx.page.locator('.pix-hurry').count(), warned ? 1 : 0, JSON.stringify(fields));

			if (warned) {
				assert.equal(plain(await ctx.page.locator('.pix-hurry').textContent()), HURRY);
				assert.ok(await ctx.page.evaluate(() => document.querySelector('.pix-hurry').compareDocumentPosition(document.querySelector('.pix-code')) & Node.DOCUMENT_POSITION_FOLLOWING), 'the warning sits above the Pix');
			}

			assert.deepEqual(ctx.errors, []);
			await ctx.context.close();
		}
	});
}
finally {
	await browser.close();
	server.kill();
}

done();

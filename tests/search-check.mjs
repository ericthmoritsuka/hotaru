// Checks the search on avulsas.html (assets/catalogo.js findByText; Eric,
// 2026-12-24): part of a name finds the card, a misspelled one finds the
// closest name when nothing matches as typed, and a number is never
// forgiven. Stand-ins for Supabase and TCGdex; nothing touches the real
// project. Also checks that assets/admin.js has the same function.
//
// Run: python3 build.py && PLAYWRIGHT=/path/to/node_modules/playwright node tests/search-check.mjs

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

import {ORIGIN, ROOT, chromium, listing, open, runner, startServer} from './helpers.mjs';

const {check, done} = runner();
const CATALOG = [
	listing('xy6-26', 'Thundurus EX', {set_name: 'Céus Estrondosos'}),
	listing('swsh1-9', 'Tornadus', {set_name: 'Espada e Escudo'}),
	listing('sv3-125', 'Charizard ex', {set_name: 'Obsidiana em Chamas'}),
	listing('sv3-26', 'Charmander', {set_name: 'Obsidiana em Chamas'}),
	listing('mew-083', 'Farfetch\'d', {set_name: '151'}),
];

const server = await startServer();
const browser = await chromium.launch();

try {
	const {context, errors, page} = await open(browser, {height: 844, width: 390}, {catalog: CATALOG, dex: {}, featured: []});

	await page.goto(`${ORIGIN}/avulsas.html`);
	await page.locator('.cards-grid .card-item').first().waitFor();

	const find = async (typed) => {
		await page.locator('.card-search').fill(typed);

		return (await page.locator('.cards-grid h3').allTextContents()).sort();
	};

	await check('part of a name, in any order with the set', async () => {
		assert.deepEqual(await find('thund'), ['Thundurus EX']);
		assert.deepEqual(await find('durus'), ['Thundurus EX']);
		assert.deepEqual(await find('ceus thun'), ['Thundurus EX']);
		assert.deepEqual(await find('char'), ['Charizard ex', 'Charmander']);
	});

	await check('a misspelled name finds the closest one', async () => {
		assert.deepEqual(await find('thunderus'), ['Thundurus EX']);
		assert.deepEqual(await find('tundurus'), ['Thundurus EX']);
		assert.deepEqual(await find('charzard ex'), ['Charizard ex']);
		assert.deepEqual(await find('farfetchd'), ['Farfetch\'d']);
	});

	await check('nothing close, or a wrong number, finds nothing', async () => {
		assert.deepEqual(await find('zzzzzz'), []);
		assert.deepEqual(await find('charizard 999'), []);
		assert.equal((await find('')).length, CATALOG.length);
	});

	await check('no page errors', async () => assert.deepEqual(errors, []));

	await context.close();

	await check('the admin has the same search', async () => {
		const body = async (file) => {
			const lines = (await readFile(join(ROOT, 'assets', file), 'utf8')).split('\n').map((line) => line.trim());
			const from = lines.findIndex((line) => line.startsWith('const editsToStart'));

			return lines.slice(from, lines.findIndex((line, i) => i > from && line.startsWith('const best =')) + 4).join('\n');
		};

		assert.ok((await body('admin.js')).length > 500);
		assert.equal(await body('admin.js'), await body('catalogo.js'));
	});
}
finally {
	await browser.close();
	server.kill();
}

done();

// O catálogo de cartas da HOTARU: lê no navegador as cartas à venda que o
// Eric publica pela tela Shop do card tracker (função store_catalog do
// Supabase; plano em pokemon-card-tracker, plans/hotaru-catalog-plan.md,
// etapa 3). Não há build: um preço salvo no tracker aparece aqui na próxima
// visita.
//
// Quatro lugares usam o mesmo script, cada um marcado por data-catalog:
//   home    na home, as cartas mais recentes, logo depois da hero; a seção
//           inteira fica escondida quando não há nenhuma carta à venda
//   all     avulsas.html, todas as cartas, com busca e filtros
//   card    carta.html?c=<id da carta>&l=<idioma>&a=<acabamento>, uma carta
//           num acabamento, com Adicionar
//           ao carrinho
//   order   pedido.html, o carrinho, o pedido e o Pix
//   sealed, sealedone, homesealed  selados.html, selado.html?id=<produto> e
//           a seção de selados da home (etapa 4), lidos de store_sealed
//   homekits, kits, kit  a seção Kits da home, os kits no alto de
//           avulsas.html e kit.html?id=<kit>, lidos de store_bundles
// Toda página carrega o script, para o link Carrinho do cabeçalho mostrar
// quantas cartas há nele.
//
// Comprar (etapa 5, regras do Eric em 2026-11-24): o carrinho fica neste
// navegador e não reserva nada; muitas pessoas podem ter a mesma carta no
// carrinho. Quem fecha o pedido primeiro fica com ela (place_order no
// Supabase), e ela some do catálogo. O carrinho aberto avisa quando uma
// carta foi reservada por outra pessoa ou não está mais à venda. Fechado o
// pedido, a página mostra o Pix copia e cola e o QR Code (assets/pix.js);
// sem pagamento em 48 horas, o pedido é cancelado e as cartas voltam. O
// site não fala em frete, envio ou parcelamento, que não existem.
//
// Todo texto vindo do banco entra na página como texto (textContent), nunca
// como HTML.
//
// O artista da carta (Eric, 2026-11-24) não está no catálogo: a página da
// carta o lê no TCGdex, que responde a qualquer site. Se o TCGdex não
// responder, a linha simplesmente não aparece.
//
// A região de cada Pokémon (filtro Região de avulsas.html, 2026-11-26)
// também vem do TCGdex, pelo número da Pokédex; sem resposta, o filtro não
// aparece.

(() => {
	'use strict';

	const SUPABASE_URL = 'https://ehdkbxrjxsypegbtrxbw.supabase.co';
	// A chave publicável do projeto: pública de propósito, só abre o que as
	// regras do banco deixam um visitante ler.
	const SUPABASE_KEY = 'sb_publishable_Ycfz9bobfuvHWdDKjaoQQA_LDYmm0vJ';
	const EMAIL = 'hotaru.loja@gmail.com';
	const TCGDEX = 'https://api.tcgdex.net/v2';
	// Os idiomas ocidentais que o TCGdex lê pelo idioma da cópia; um catálogo
	// asiático (ja, ko, zh-tw...) é lido pelo próprio código.
	const WESTERN = new Set(['de', 'en', 'es', 'fr', 'it', 'pt']);
	const HOME_LIMIT = 8;
	// O carrossel da home (Eric, 2026-11-24): até tantas cartas, as de maior
	// preço primeiro, passando sozinho a cada tanto até alguém mexer nele.
	const CAROUSEL_LIMIT = 12;
	const CAROUSEL_EVERY_MS = 4500;
	const CART_KEY = 'hotaru.cart';
	const LAST_ORDER_KEY = 'hotaru.lastOrder';
	// O carrinho aberto confere as cartas a cada minuto.
	const RECHECK_MS = 60000;
	const MAX_ORDER = 20;
	// O comprovante: foto, captura ou PDF de até 5 MB, como o bucket
	// store-receipts aceita.
	const RECEIPT_TYPES = {'application/pdf': 'pdf', 'image/heic': 'heic', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp'};
	const RECEIPT_BY_EXT = {heic: 'image/heic', jpeg: 'image/jpeg', jpg: 'image/jpeg', pdf: 'application/pdf', png: 'image/png', webp: 'image/webp'};
	const RECEIPT_MAX = 5 * 1024 * 1024;

	const LANGUAGES = {
		de: 'Alemão',
		en: 'Inglês',
		es: 'Espanhol',
		fr: 'Francês',
		it: 'Italiano',
		ja: 'Japonês',
		ko: 'Coreano',
		pt: 'Português',
		'zh-cn': 'Chinês simplificado',
		'zh-tw': 'Chinês tradicional',
	};

	// As raridades em inglês, como o tracker publica e o TCGdex escreve
	// (Eric, 2026-11-27: "todas as raridades devem ir em inglês"), só com as
	// maiúsculas uniformizadas ("Illustration rare" vira Illustration Rare) e
	// Holo Rare junto com Rare Holo. Uma que não está aqui aparece como veio.
	const RARITIES = {
		'ace spec rare': 'ACE SPEC Rare',
		'amazing rare': 'Amazing Rare',
		'black white rare': 'Black White Rare',
		common: 'Common',
		'double rare': 'Double Rare',
		'full art trainer': 'Full Art Trainer',
		'futuristic rare': 'Futuristic Rare',
		'holo rare': 'Rare Holo',
		'holo rare v': 'Holo Rare V',
		'holo rare vmax': 'Holo Rare VMAX',
		'holo rare vstar': 'Holo Rare VSTAR',
		'hyper rare': 'Hyper Rare',
		'illustration rare': 'Illustration Rare',
		'mega hyper rare': 'Mega Hyper Rare',
		'pikachu rare': 'Pikachu Rare',
		promo: 'Promo',
		'radiant rare': 'Radiant Rare',
		rare: 'Rare',
		'rare holo': 'Rare Holo',
		'secret rare': 'Secret Rare',
		'shiny rare': 'Shiny Rare',
		'shiny rare v': 'Shiny Rare V',
		'shiny rare vmax': 'Shiny Rare VMAX',
		'shiny ultra rare': 'Shiny Ultra Rare',
		'special illustration rare': 'Special Illustration Rare',
		'ultra rare': 'Ultra Rare',
		uncommon: 'Uncommon',
	};

	const rarityName = (rarity) => (rarity && String(rarity).toLowerCase() !== 'none' ? RARITIES[String(rarity).toLowerCase()] || rarity : null);

	// O acabamento como o tracker escreve ("Normal, 30th anniversary
	// stamp"). Só o stamp dos 30 anos vira português aqui, porque o texto
	// também é o endereço da carta (a=) nos anúncios que já estão no ar; o
	// resto, readFinish separa em partes.
	const FINISH_WORDS = [
		[/\b30th anniversary stamp\b/gi, 'carimbo de 30 anos'],
		[/\breverse holo\b/gi, 'Reverse Holo'],
	];

	const finishName = (finish) => FINISH_WORDS.reduce((text, [pattern, word]) => text.replace(pattern, word), String(finish || '')) || null;

	// Cada acabamento de uma carta tem o seu preço e o seu anúncio (Eric,
	// 2026-11-24).
	const plainFinish = (finish) => !finish || /^normal$/i.test(String(finish).trim());

	// As etiquetas da carta (Eric, 2026-11-26), lidas do acabamento que o
	// tracker publica: "Tipo, subtipo, padrão, stamps, tamanho", como
	// js/prices.js finishName o escreve a partir da variante do TCGdex
	// ("Reverse holo, Poké Ball pattern", "Normal, Shadowless, 1st Edition
	// stamp", "Holo, Cosmos foil, Jumbo"), ou a palavra da cópia importada
	// ("1st Edition", "Unlimited", "Unlimited holo"). Cada parte vira uma
	// etiqueta com o nome que a comunidade usa:
	//   brilho   o padrão antes do tipo: "Poké Ball Reverse Holo", "Cosmos
	//            Holo" (Eric: o nome do padrão e depois o acabamento)
	//   edição   1ª Edição, Shadowless e Unlimited (em inglês, como os
	//            colecionadores falam; Eric)
	//   stamp    Stamp 30 anos, Stamp 25 anos e os outros stamps
	//   promo    as cartas promocionais (a raridade Promo)
	//   tamanho  Jumbo
	const PATTERN_NAMES = {
		cosmos: 'Cosmos', 'cracked ice': 'Cracked Ice', duskball: 'Dusk Ball', energy: 'Energy', friendball: 'Friend Ball',
		galaxy: 'Galaxy', gold: 'Gold', greatball: 'Great Ball', league: 'League', loveball: 'Love Ball', 'master ball': 'Master Ball',
		masterball: 'Master Ball', 'poke ball': 'Poké Ball', pokeball: 'Poké Ball', 'poké ball': 'Poké Ball', quickball: 'Quick Ball',
		starlight: 'Starlight', 'team rocket': 'Team Rocket', tinsel: 'Tinsel', ultraball: 'Ultra Ball',
	};
	const EDITION_NAMES = {'1999-2000 copyright': 'Copyright 1999-2000', '1st edition': '1ª Edição', shadowless: 'Shadowless', unlimited: 'Unlimited'};
	const STAMP_NAMES = {
		'25th celebration': '25 anos', '30 anos': '30 anos', '30th anniversary': '30 anos', 'player rewards program': 'Play! Pokémon',
		'pokemon center': 'Pokémon Center', 'pre release': 'Pré-lançamento', 'set logo': 'Logo da coleção', staff: 'Staff',
	};

	// Toda carta de uma coleção carimbada tem o stamp, mas o tracker só o
	// escreve quando a cópia aponta para a variante do TCGdex que o tem: as
	// comuns e raras Holo dos 30 anos chegam como "Holo", e o TCGdex nem
	// marca o logo dos 25 anos impresso nas cartas de Celebrações (cel25-18
	// Zamazenta V, conferido na imagem em 2026-11-26). Por isso a coleção
	// decide, e o stamp escrito no acabamento também conta.
	const STAMPED_SETS = {'30th': '30 anos', cel25: '25 anos'};
	// Cartas avulsas com o stamp que o TCGdex não registra: as três promos
	// Mega Evolução dos 30 anos (Rowlet, Litten e Popplio) trazem o stamp do
	// Pikachu, conferido pelo Eric nas cartas dele em 2026-11-27. Pela
	// carta, não pelo acabamento, para não mudar o texto do acabamento.
	const STAMPED_CARDS = {'mep-043': '30 anos', 'mep-044': '30 anos', 'mep-045': '30 anos'};

	const titleCase = (text) => String(text).replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
	const setOf = (cardId) => String(cardId || '').replace(/-[^-]*$/, '');

	function readFinish(finish, cardId = '', rarity = '') {
		const info = {editions: [], jumbo: false, other: [], pattern: null, promo: /^promo$/i.test(String(rarity || '').trim()), stamps: [], type: null};
		const add = (list, name) => (list.includes(name) ? null : list.push(name));

		for (const part of String(finish || '').split(',').map((one) => one.trim()).filter(Boolean)) {
			const word = part.toLowerCase();
			let match;

			if (word === 'normal' || word === 'holo' || word === 'reverse holo') {
				info.type = word === 'normal' ? 'Normal' : word === 'holo' ? 'Holo' : 'Reverse Holo';
			}
			else if (word === 'unlimited holo') {
				info.type = 'Holo';
				add(info.editions, 'Unlimited');
			}
			else if (EDITION_NAMES[word]) {
				add(info.editions, EDITION_NAMES[word]);
			}
			else if ((match = word.match(/^(.+) stamp$/))) {
				if (match[1] === '1st edition') {
					add(info.editions, '1ª Edição');
				}
				else {
					add(info.stamps, STAMP_NAMES[match[1]] || titleCase(match[1]));
				}
			}
			else if ((match = word.match(/^carimbo de (.+)$/))) {
				add(info.stamps, STAMP_NAMES[match[1]] || match[1]);
			}
			else if ((match = word.match(/^(.+) (?:pattern|foil)$/))) {
				info.pattern = PATTERN_NAMES[match[1]] || titleCase(match[1]);
			}
			else if (word === 'jumbo') {
				info.jumbo = true;
			}
			else {
				info.other.push(part);
			}
		}

		if (STAMPED_SETS[setOf(cardId)]) {
			add(info.stamps, STAMPED_SETS[setOf(cardId)]);
		}

		if (STAMPED_CARDS[cardId]) {
			add(info.stamps, STAMPED_CARDS[cardId]);
		}

		return info;
	}

	// O brilho como a etiqueta o escreve: o padrão antes do tipo, e nada no
	// Normal simples.
	function shineLabel(info) {
		const type = info.type === 'Normal' && info.pattern ? null : info.type;
		const words = [info.pattern, type === 'Normal' ? null : type].filter(Boolean).join(' ');

		return [words, ...info.other].filter(Boolean).join(', ') || null;
	}

	const stampLabel = (name) => `Stamp ${name}`;

	// As etiquetas, na ordem do canto da foto: o brilho (dourado) em cima,
	// depois as marcas (escuras): edição, stamps, promo e tamanho. help é o
	// balão (HELP), quando há um.
	function badgesOf(info) {
		const shine = shineLabel(info);
		const shineHelp = info.type === 'Reverse Holo' ? 'reverse' : info.type === 'Holo' ? 'holo' : null;
		const EDITION_HELP = {'1ª Edição': 'first', Shadowless: 'shadowless', Unlimited: 'unlimited'};
		const STAMP_HELP = {'25 anos': 'stamp25', '30 anos': 'stamp30'};

		return [
			shine ? {help: shineHelp, label: shine, pattern: info.pattern, shine: true} : null,
			...info.editions.map((name) => ({help: EDITION_HELP[name] || null, label: name})),
			...info.stamps.map((name) => ({help: STAMP_HELP[name] || null, label: stampLabel(name)})),
			info.promo ? {help: 'promo', label: 'Promo'} : null,
			info.jumbo ? {help: null, label: 'Jumbo'} : null,
		].filter(Boolean);
	}

	// O que cada etiqueta quer dizer (Eric, 2026-11-26). Os brilhos mostram
	// duas cartinhas desenhadas, e as edições duas molduras; os stamps, a 1ª
	// Edição e a estrela das promos mostram um recorte de uma carta de
	// verdade, da imagem do TCGdex que o site já usa (nada desenhado por nós):
	//   stamp-30-anos.webp    Lugia 30th-121, canto da ilustração
	//   stamp-25-anos.webp    Zamazenta V cel25-18, canto da ilustração
	//   primeira-edicao.webp  Moltres base3-27 (Fossil), stamp Edition 1
	//   promo-estrela.webp    Cottonee mep-018, código, número e estrela PROMO
	const HELP = {
		first: {
			picture: {alt: 'O stamp Edition 1 à esquerda, logo abaixo da ilustração de uma carta do Fossil.', height: 150, src: 'assets/primeira-edicao.webp', width: 280},
			text: 'A primeira tiragem das coleções da época da Wizards (1999 a 2002), com o stamp Edition 1 à esquerda, logo abaixo da ilustração. Costuma valer mais que a mesma carta Unlimited.',
			title: '1ª Edição',
		},
		holo: {
			minis: 'shine',
			text: 'A carta tem brilho holográfico. Na maioria das cartas, o brilho fica só na ilustração; nas especiais, como as ex e as ilustrações raras, ele pode cobrir a carta inteira.',
			title: 'Holo',
		},
		promo: {
			picture: {alt: 'O canto de uma carta promocional: o código MEP, o número 018 sem o total da coleção e a estrela preta escrita PROMO.', height: 128, src: 'assets/promo-estrela.webp', width: 448},
			text: 'Uma carta promocional: sai em produtos especiais e eventos, não nos boosters das coleções. Tem a estrela preta escrita PROMO ao lado do número, que vem sem o total da coleção (018, e não 018/191).',
			title: 'Promo',
		},
		reverse: {
			minis: 'shine',
			text: 'O brilho fica em volta: na moldura, no fundo e na área do texto, e a ilustração não brilha. É uma versão especial, e a mesma carta também existe sem esse brilho em volta.',
			title: 'Reverse Holo',
		},
		shadowless: {
			minis: 'edition',
			text: 'Uma das primeiras tiragens do Base Set, de 1999: a moldura da ilustração não tem a sombra do lado direito, que a tiragem Unlimited ganhou depois.',
			title: 'Shadowless',
		},
		stamp25: {
			picture: {alt: 'O stamp dos 25 anos no canto da ilustração de uma carta: o rosto do Pikachu com 2 e 5 nas bochechas.', height: 180, src: 'assets/stamp-25-anos.webp', width: 280},
			text: 'O símbolo dos 25 anos de Pokémon: o Pikachu com 2 e 5 nas bochechas, no canto da ilustração. Vem impresso em todas as cartas da coleção Celebrações.',
			title: 'Stamp 25 anos',
		},
		stamp30: {
			picture: {alt: 'O stamp dos 30 anos no canto da ilustração de uma carta: o rosto do Pikachu com 3 e 0 nas bochechas.', height: 180, src: 'assets/stamp-30-anos.webp', width: 280},
			text: 'O símbolo dos 30 anos de Pokémon: o Pikachu com 3 e 0 nas bochechas, no canto da ilustração. Vem impresso em todas as cartas da coleção Celebração de 30 Anos.',
			title: 'Stamp 30 anos',
		},
		unlimited: {
			minis: 'edition',
			text: 'A tiragem comum das primeiras coleções, depois da 1ª Edição (e, no Base Set, da Shadowless): sem o stamp Edition 1, e com a sombra do lado direito da moldura da ilustração.',
			title: 'Unlimited',
		},
	};

	// O padrão do brilho, antes do texto do Holo ou do Reverse Holo.
	const PATTERN_TEXT = {
		Cosmos: 'O brilho tem o padrão Cosmos: círculos e pontos que lembram um céu estrelado, comum nas cartas promocionais.',
		'Master Ball': 'O brilho tem o desenho de várias Master Balls, em vez do brilho liso; costuma ser mais rara que a Poké Ball Reverse Holo da mesma carta.',
		'Poké Ball': 'O brilho tem o desenho de várias Poké Balls, em vez do brilho liso.',
	};
	const patternText = (pattern) => PATTERN_TEXT[pattern] || `O brilho tem um padrão próprio, ${pattern}, em vez do brilho liso.`;

	// O estado e a raridade (Eric, 2026-11-27). O tracker publica o estado em
	// inglês e por extenso (js/scan/session.js CONDITIONS: Near Mint, Lightly
	// Played, Moderately Played, Heavily Played, Damaged). A carta é tida como
	// Near Mint, então só quem tem outro estado ganha a etiqueta; os balões
	// seguem os padrões de estado da TCGplayer (outubro de 2026). Um valor que
	// não está aqui aparece como veio, sem balão, e nunca some.
	const CONDITIONS = {
		'damaged': {abbr: 'DMG', name: 'Danificada', rank: 4, text: 'Rasgo, furo, dobra forte, contato com água, tinta ou informação ilegível.'},
		'heavily played': {abbr: 'HP', name: 'Muito jogada', rank: 3, text: 'Desgaste forte: bordas brancas, riscos grandes e dobras maiores, mas a carta continua inteira.'},
		'lightly played': {abbr: 'LP', name: 'Pouco jogada', rank: 1, text: 'Sinais leves de manuseio: bordas um pouco gastas, alguns riscos e, no máximo, uma dobra pequena (até cerca de 1 cm), sem rasgos.'},
		'moderately played': {abbr: 'MP', name: 'Jogada', rank: 2, text: 'Uso visível: bordas e cantos gastos, riscos e arranhões, dobras de até cerca de 2 cm e um pouco de sujeira.'},
		'near mint': {abbr: 'NM', name: 'Near Mint', rank: 0},
	};
	const CONDITION_ABBRS = Object.fromEntries(Object.entries(CONDITIONS).map(([key, one]) => [one.abbr.toLowerCase(), key]));

	// Do valor do tracker ao estado conhecido, ou null.
	const conditionOf = (value) => {
		const word = String(value || '').trim().toLowerCase();

		return CONDITIONS[word] || CONDITIONS[CONDITION_ABBRS[word]] || null;
	};
	const isNearMint = (value) => !String(value || '').trim() || conditionOf(value) === CONDITIONS['near mint'];

	// A etiqueta de um estado (abreviado no tile, por extenso onde o texto
	// já o escreve), ou null no Near Mint.
	function conditionBadge(value, {full = false} = {}) {
		const one = conditionOf(value);

		if (isNearMint(value)) {
			return null;
		}

		return one
			? {cls: 'cond-tag', help: `cond-${one.abbr.toLowerCase()}`, label: full ? String(value).trim() : one.abbr, title: `${one.abbr} · ${one.name}`}
			: {cls: 'cond-tag', help: null, label: String(value).trim()};
	}

	// O estado de um tile: sem etiqueta quando alguma cópia é Near Mint (ou
	// não tem estado); senão, o da cópia mais próxima do Near Mint. Um valor
	// desconhecido conta como o pior.
	function groupCondition(group) {
		const values = (group.copies || []).map((row) => row.condition);

		if (!values.length || values.some(isNearMint)) {
			return null;
		}

		const rank = (value) => (conditionOf(value) ? conditionOf(value).rank : 9);

		return values.reduce((best, value) => (rank(value) < rank(best) ? value : best));
	}

	// Da raridade Double Rare (ex) para cima, com o que cada uma é e o
	// símbolo ao lado do número (Eric, 2026-11-27). Fora daqui, nenhuma
	// etiqueta: Common, Uncommon, Rare, Rare Holo, e a Promo, que tem a sua.
	// Ficam de fora também as da geração anterior (Holo Rare V, VMAX e VSTAR,
	// Radiant, Shiny, Amazing Rare), até o Eric decidir.
	//
	// Cada uma mostra o canto de uma carta de verdade, como a estrela das
	// promos: o código, o número e o símbolo, da imagem do TCGdex, em
	// assets/raridade-<raridade>.webp:
	//   double-rare                Greninja ex 30th-021
	//   illustration-rare          Moltres 30th-130
	//   special-illustration-rare  Greninja ex 30th-148
	//   hyper-rare                 Pecharunt ex sv06.5-095
	//   mega-hyper-rare            Mega Lucario ex me01-188
	//   ace-spec-rare              Dangerous Laser sv06.5-058
	//   ultra-rare                 Kingdra ex sv06.5-080
	//   secret-rare                Charizard VMAX swsh3.5-74
	//   futuristic-rare            Mew ex 30th-158 em cima, Mewtwo ex 30th-157 embaixo
	// O Futuristic Rare: Kicks & Grips, 2026-09-09 (a arte e a estrela da cor
	// da carta), e as duas cartas no TCGdex; o Eric pediu que elas fossem
	// exemplos, sem dizer que são as únicas.
	const HIGH_RARITIES = {
		'ace spec rare': {
			alt: 'O canto de uma carta ACE SPEC: o código SFA, o número 058/064 e uma estrela rosa.',
			text: 'Uma carta de Treinador ou de Energia de efeito poderoso; cada baralho pode ter só uma carta ACE SPEC. Tem uma estrela rosa ao lado do número.',
		},
		'double rare': {
			alt: 'O canto de uma carta Double Rare: o código 30C, o número 021/128 e duas estrelas pretas.',
			text: 'A raridade dos Pokémon ex de arte comum, com duas estrelas pretas ao lado do número.',
		},
		'futuristic rare': {
			alt: 'O canto de duas cartas Futuristic Rare: o Mew ex 158/128 com uma estrela verde-água e o Mewtwo ex 157/128 com uma estrela roxa.',
			height: 260,
			text: 'Uma raridade que estreou na coleção de 30 anos: o Pokémon com textura metálica e cores holográficas, num cenário futurista. A estrela ao lado do número tem a cor da carta. O Mew ex e o Mewtwo ex são exemplos.',
		},
		'hyper rare': {
			alt: 'O canto de uma carta Hyper Rare: o código SFA, o número 095/064 e três estrelas douradas.',
			text: 'Uma versão da carta com acabamento dourado, com três estrelas douradas ao lado do número.',
		},
		'illustration rare': {
			alt: 'O canto de uma carta Illustration Rare: o código 30C, o número 130/128 e uma estrela dourada.',
			text: 'A ilustração ocupa a carta inteira. Tem uma estrela dourada ao lado do número.',
		},
		'mega hyper rare': {
			alt: 'O canto de uma carta Mega Hyper Rare: o código MEG, o número 188/132 e uma estrela dourada de quatro pontas com borda preta.',
			text: 'A raridade mais alta das coleções Mega Evolução, com uma estrela dourada de quatro pontas e borda preta ao lado do número.',
		},
		// A numeração própria e a silhueta, lidas nas cartas 30th-023 a
		// 30th-051 que a loja vende.
		'pikachu rare': {
			alt: 'O canto de uma carta Pikachu Rare: o código 30C, o número 023/128 e uma etiqueta amarela com a silhueta do Pikachu e o número 01/30.',
			text: 'Um dos 30 Pikachu da coleção de 30 anos. Além do número da coleção, a carta tem uma numeração própria, de 01 a 30, ao lado da silhueta do Pikachu.',
		},
		'secret rare': {
			alt: 'O canto de uma carta Secret Rare: o número 074/073, maior que o total da coleção.',
			text: 'O número da carta é maior que o total da coleção, como 074/073.',
		},
		'special illustration rare': {
			alt: 'O canto de uma carta Special Illustration Rare: o código 30C, o número 148/128 e duas estrelas douradas.',
			text: 'A ilustração ocupa a carta inteira, numa carta de Pokémon ex ou de Treinador. Tem duas estrelas douradas ao lado do número.',
		},
		'ultra rare': {
			alt: 'O canto de uma carta Ultra Rare: o código SFA, o número 080/064 e duas estrelas brancas.',
			text: 'Uma carta de arte completa, em geral um Pokémon ex ou um Treinador, com duas estrelas brancas ao lado do número.',
		},
	};
	const HIGH_RARITY_BY_NAME = Object.fromEntries(Object.keys(HIGH_RARITIES).map((key) => [RARITIES[key], key]));

	const rarityBadge = (name) => (HIGH_RARITY_BY_NAME[name] ? {help: `rarity-${HIGH_RARITY_BY_NAME[name].replace(/ /g, '-')}`, label: name} : null);

	// As etiquetas do estado e da raridade de um tile, depois das do
	// acabamento.
	const markBadges = (group) => [rarityBadge(group.rarity), conditionBadge(groupCondition(group))].filter(Boolean);

	// O estado como texto (a ficha, as linhas de compra, o kit e o carrinho):
	// o valor do tracker, com o "?" do balão quando ele tem um, no formato de
	// withFinishHelp. Near Mint e sem estado ficam como texto.
	const conditionPart = (value) => conditionBadge(value, {full: true}) || (String(value || '').trim() || null);

	for (const one of Object.values(CONDITIONS)) {
		if (one.text) {
			HELP[`cond-${one.abbr.toLowerCase()}`] = {text: one.text, title: `${one.abbr} · ${one.name}`};
		}
	}

	for (const [key, {alt, height = 128, text}] of Object.entries(HIGH_RARITIES)) {
		const slug = key.replace(/ /g, '-');

		HELP[`rarity-${slug}`] = {picture: {alt, height, src: `assets/raridade-${slug}.webp`, width: 448}, text, title: RARITIES[key]};
	}

	const helpAttrs = (badge, cls) => ({
		'aria-expanded': 'false',
		'aria-label': `${badge.title || badge.label}: o que é?`,
		class: cls,
		'data-finish-kind': badge.help,
		'data-pattern': badge.pattern || null,
		'data-title': badge.title || badge.label,
		type: 'button',
	});

	const helpMark = () => el('span', {'aria-hidden': 'true', class: 'finish-tag-i'}, '?');

	// Uma etiqueta no canto da foto, como as do resto do site (.tag).
	function badgeTag(badge) {
		const cls = `tag ${badge.shine ? 'foil finish-tag' : badge.cls || 'stamp-tag'}`;

		return badge.help
			? el('button', helpAttrs(badge, `${cls} finish-tag-help`), badge.label, helpMark())
			: el('span', {class: cls}, badge.label);
	}

	// Na foto de um tile, só o brilho (Holo, Reverse Holo...), para as etiquetas
	// não taparem o nome da carta; a página da carta mostra a pilha inteira.
	function finishTags(group, {tile = false} = {}) {
		const badges = [...badgesOf(readFinish(group.finish, group.cardId, group.rarity)), ...markBadges(group)];
		const shown = tile ? badges.filter((badge) => badge.shine) : badges;

		return shown.length ? el('div', {class: 'finish-tags'}, shown.map(badgeTag)) : null;
	}

	// O resto das etiquetas de um tile, como texto abaixo da coleção: edição,
	// stamp, promo, tamanho, raridade e estado, cada uma com o seu "?".
	function cardMarks(group) {
		const badges = [...badgesOf(readFinish(group.finish, group.cardId, group.rarity)).filter((badge) => !badge.shine), ...markBadges(group)];

		return badges.length ? el('p', {class: 'card-marks'}, withFinishHelp([], badges)) : null;
	}

	// O mesmo balão onde a etiqueta aparece como texto (a ficha e as linhas
	// de compra da carta, Também à venda, o kit e o carrinho): um "?" logo
	// depois do nome.
	const badgeHelp = (badge) => (badge && badge.help ? el('button', helpAttrs(badge, 'finish-help'), helpMark()) : null);

	// As etiquetas de um acabamento como texto, sem a promo (a raridade já
	// a diz): o brilho (ou Normal, com normal), as edições, os stamps e o
	// tamanho.
	function finishWords(finish, cardId, {normal = false} = {}) {
		const badges = badgesOf({...readFinish(finish, cardId), promo: false});

		return !normal || badges.some((badge) => badge.shine) ? badges : [{label: 'Normal', shine: true}, ...badges];
	}

	// Uma parte de texto com o seu "?", quando a parte é uma etiqueta.
	const textWithHelp = (part) => (typeof part === 'string' || !part ? part : [part.label, badgeHelp(part)]);

	// Um texto com partes separadas por " · ", com o "?" logo depois de
	// cada etiqueta que tem balão.
	const withFinishHelp = (parts, badges) => [...parts.filter(Boolean), ...badges].flatMap((part, i) => [
		i ? ' · ' : null,
		typeof part === 'string' ? part : part.label,
		typeof part === 'string' ? null : badgeHelp(part),
	]);

	// O nome da carta com as etiquetas do acabamento, para títulos, alt e
	// e-mail.
	const finishSummary = (group) => finishWords(group.finish, group.cardId).map((badge) => badge.label).join(', ');

	// Uma cartinha desenhada: moldura, ilustração e duas linhas de texto; o
	// brilho vai na ilustração (Holo) ou na moldura (Reverse Holo), e a
	// sombra da moldura da ilustração marca a Unlimited.
	const miniCard = (kind, current) => el('figure', {class: `finish-mini finish-mini-${kind}${current ? ' is-current' : ''}`},
		el('span', {'aria-hidden': 'true', class: 'finish-mini-card'},
			el('span', {class: 'finish-mini-art'}),
			el('span', {class: 'finish-mini-line'}),
			el('span', {class: 'finish-mini-line finish-mini-line-short'})
		),
		el('figcaption', null, HELP[kind].title)
	);

	// O conteúdo do balão de uma etiqueta. Sai sem os null: o balão de um
	// estado ou de uma raridade não tem figura nem miniaturas, e o
	// replaceChildren do DOM, ao contrário do el, escreveria "null".
	function helpContent(button) {
		const kind = button.dataset.finishKind;
		const help = HELP[kind];
		const pattern = button.dataset.pattern;
		const pairs = {edition: ['shadowless', 'unlimited'], shine: ['holo', 'reverse']};

		return [
			el('p', {class: `finish-pop-title${help.picture || help.minis ? '' : ' finish-pop-title-alone'}`}, button.dataset.title || help.title),
			help.picture
				? el('img', {alt: help.picture.alt, class: 'finish-pop-stamp', height: String(help.picture.height), src: help.picture.src, width: String(help.picture.width)})
				: help.minis ? el('div', {class: 'finish-pop-cards'}, pairs[help.minis].map((one) => miniCard(one, one === kind))) : null,
			el('p', {class: 'finish-pop-text'}, pattern ? `${patternText(pattern)} ${help.text}` : help.text),
		].filter(Boolean);
	}

	// O balão é um só na página, preso ao body, para não ser cortado pela
	// foto (overflow hidden) nem pelo carrossel; abre com um toque ou
	// clique, e também ao passar o mouse onde há mouse.
	const finishPop = {button: null, node: null, timer: 0};

	function finishPopNode() {
		if (!finishPop.node) {
			finishPop.node = el('div', {class: 'finish-pop', hidden: true, id: 'finish-pop', role: 'tooltip'});
			finishPop.node.addEventListener('mouseenter', () => clearTimeout(finishPop.timer));
			finishPop.node.addEventListener('mouseleave', () => closeFinishPopSoon());
			document.body.append(finishPop.node);
		}

		return finishPop.node;
	}

	function placeFinishPop() {
		const {button, node} = finishPop;

		if (!button || !node) {
			return;
		}

		const gutter = 16;
		const spot = button.getBoundingClientRect();
		const width = node.offsetWidth;
		const height = node.offsetHeight;
		const left = Math.min(Math.max(spot.left, gutter), window.innerWidth - width - gutter);
		const below = spot.bottom + 8;
		const top = below + height > window.innerHeight - gutter && spot.top - 8 - height >= gutter ? spot.top - 8 - height : below;

		node.style.left = `${Math.max(left, gutter)}px`;
		// Nem embaixo nem em cima cabendo, o balão fica a uma margem da borda
		// da tela, em vez de encostar nela.
		node.style.top = `${Math.max(gutter, Math.min(top, window.innerHeight - height - gutter))}px`;
	}

	function openFinishPop(button) {
		clearTimeout(finishPop.timer);

		if (finishPop.button === button) {
			return;
		}

		closeFinishPop();

		const node = finishPopNode();

		node.replaceChildren(...helpContent(button));
		node.hidden = false;
		node.classList.remove('is-away');
		finishPop.button = button;
		button.setAttribute('aria-expanded', 'true');
		button.setAttribute('aria-describedby', 'finish-pop');
		placeFinishPop();
	}

	function closeFinishPop() {
		clearTimeout(finishPop.timer);

		if (finishPop.button) {
			finishPop.button.setAttribute('aria-expanded', 'false');
			finishPop.button.removeAttribute('aria-describedby');
		}

		if (finishPop.node) {
			finishPop.node.hidden = true;
		}

		finishPop.button = null;
	}

	function closeFinishPopSoon() {
		clearTimeout(finishPop.timer);
		finishPop.timer = setTimeout(closeFinishPop, 200);
	}

	// Os eventos ficam no document, então valem para toda etiqueta que o
	// catálogo desenhar depois (grade, carrossel, página da carta).
	function watchFinishTags() {
		const hover = window.matchMedia('(hover: hover) and (pointer: fine)');
		const tagOf = (event) => (event.target instanceof Element ? event.target.closest('[data-finish-kind]') : null);

		document.addEventListener('click', (event) => {
			const button = tagOf(event);

			if (button) {
				event.preventDefault();
				event.stopPropagation();

				if (finishPop.button === button && !hover.matches) {
					closeFinishPop();
				}
				else {
					openFinishPop(button);
				}

				return;
			}

			if (finishPop.node && !finishPop.node.contains(event.target)) {
				closeFinishPop();
			}
		}, true);
		document.addEventListener('mouseover', (event) => {
			const button = tagOf(event);

			if (button && hover.matches) {
				openFinishPop(button);
			}
		});
		document.addEventListener('mouseout', (event) => {
			const button = tagOf(event);

			if (button && hover.matches && !button.contains(event.relatedTarget)) {
				closeFinishPopSoon();
			}
		});
		// Um balão aberto pelo teclado fecha quando o foco vai para outro lugar
		// (o Tab seguia para a etiqueta de baixo e deixava o balão da de cima).
		document.addEventListener('focusin', (event) => {
			if (finishPop.button && event.target !== finishPop.button && !(finishPop.node && finishPop.node.contains(event.target))) {
				closeFinishPop();
			}
		});
		document.addEventListener('keydown', (event) => {
			if (event.key === 'Escape' && finishPop.button) {
				const button = finishPop.button;

				closeFinishPop();
				button.focus();
			}
		});
		// Rolando a página ou o carrossel, o balão acompanha a etiqueta, e
		// some enquanto ela está fora da tela ou da faixa do carrossel (sem
		// fechar: a rolagem suave do Tab até a etiqueta passa por fora).
		const followFinishTag = () => {
			if (!finishPop.button) {
				return;
			}

			const spot = finishPop.button.getBoundingClientRect();
			const track = finishPop.button.closest('.carousel-track');
			const area = track ? track.getBoundingClientRect() : {bottom: window.innerHeight, left: 0, right: window.innerWidth, top: 0};
			const seen = finishPop.button.isConnected && spot.bottom > area.top && spot.top < area.bottom && spot.right > area.left && spot.left < area.right;

			finishPop.node.classList.toggle('is-away', !seen);

			if (seen) {
				placeFinishPop();
			}
		};

		document.addEventListener('scroll', followFinishTag, {capture: true, passive: true});
		window.addEventListener('resize', followFinishTag, {passive: true});
	}

	const languageName = (code) => LANGUAGES[String(code || '').toLowerCase()] || (code ? String(code).toUpperCase() : '');

	const brl = (value) => {
		if (!Number.isFinite(Number(value))) {
			return 'R$ ?';
		}

		const [whole, cents] = (Math.round(Number(value) * 100) / 100).toFixed(2).split('.');

		return `R$ ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${cents}`;
	};

	const fold = (text) => String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

	// A busca, como no card tracker (js/search-match.js, findByText): cada
	// palavra vale em qualquer parte do texto ("thund" acha Thundurus) e em
	// qualquer ordem. Só quando nada tem todas elas, um erro de digitação é
	// perdoado (um numa palavra de 4 a 7 letras, dois numa de 8 ou mais), e
	// ficam os nomes mais parecidos. Números não são perdoados.
	// assets/admin.js tem a mesma função: é um módulo, e este arquivo não.
	const editsToStart = (word, token) => {
		const limit = word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0;

		if (!limit || !/^[a-z]+$/.test(word) || !/^[a-z]+$/.test(token) || token.length < word.length - limit) {
			return Infinity;
		}

		let before = null;
		let last = Array.from({length: token.length + 1}, (_, j) => j);

		for (let i = 1; i <= word.length; i++) {
			const row = [i];

			for (let j = 1; j <= token.length; j++) {
				row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (word[i - 1] === token[j - 1] ? 0 : 1));

				if (before && j > 1 && word[i - 1] === token[j - 2] && word[i - 2] === token[j - 1]) {
					row[j] = Math.min(row[j], before[j - 2] + 1);
				}
			}

			before = last;
			last = row;
		}

		// O nome inteiro, ou o começo dele a partir de 4 letras.
		const edits = Math.min(...last.filter((_, j) => j === token.length || j >= Math.max(4, word.length - limit)));

		return edits <= limit ? edits : Infinity;
	};

	function findByText(items, typed, textOf) {
		const plain = (word) => word.replace(/[^\p{L}\p{N}♀♂]/gu, '');
		const words = fold(typed).split(/\s+/).filter(Boolean);

		if (!words.length) {
			return items;
		}

		const read = items.map((item) => {
			const tokens = fold(textOf(item)).split(/\s+/).flatMap((token) => [token, plain(token)]);

			return {item, text: tokens.join(' '), tokens: [...new Set(tokens)]};
		});
		const found = read.filter(({text}) => words.every((word) => text.includes(word)));

		if (found.length) {
			return found.map(({item}) => item);
		}

		const scored = read.map(({item, text, tokens}) => ({
			edits: words.reduce((sum, word) => sum + (text.includes(word) ? 0 : Math.min(Infinity, ...tokens.map((token) => editsToStart(word, token)))), 0),
			item,
		}));
		const best = Math.min(...scored.map(({edits}) => edits));

		return best === Infinity ? [] : scored.filter(({edits}) => edits === best).map(({item}) => item);
	}

	const pictureUrl = (path) => (path ? `${SUPABASE_URL}/storage/v1/object/public/store/${path.split('/').map(encodeURIComponent).join('/')}` : null);

	// Cria um elemento: attrs vira atributos (on* vira evento), children vira
	// filhos, e uma string vira texto.
	function el(tag, attrs, ...children) {
		const node = document.createElement(tag);

		for (const [key, value] of Object.entries(attrs || {})) {
			if (value === null || value === undefined || value === false) {
				continue;
			}

			if (key.startsWith('on') && typeof value === 'function') {
				node.addEventListener(key.slice(2), value);
			}
			else {
				node.setAttribute(key, value === true ? '' : String(value));
			}
		}

		for (const child of children.flat(Infinity)) {
			if (child !== null && child !== undefined && child !== false) {
				node.append(child instanceof Node ? child : document.createTextNode(String(child)));
			}
		}

		return node;
	}

	// Uma foto que não carrega vira o quadro com o nome, o mesmo das cartas
	// sem foto, em vez de um espaço vazio com o texto alternativo escuro.
	function withFallback(img, text = null) {
		img.addEventListener('error', () => img.replaceWith(el('span', {class: `${img.className} card-pic-none`}, text)), {once: true});

		return img;
	}

	// A miniatura de uma foto para as grades, o carrinho e o leque do kit,
	// que a mostram com 56 a 100 px. O plano do Supabase não redimensiona
	// imagens (render/image responde FeatureNotEnabled), então o card
	// tracker guarda ao lado de cada foto uma cópia pequena,
	// <nome>.low.webp no lugar de <nome>.<ext> (js/shop.js lowPicturePath,
	// a mesma regra daqui):
	// - tcgdex/<idioma>/<série>/<coleção>/<nº>.webp, a high do TCGdex (até
	//   600 px): a low dele (245 × 337, ~20 KB). Nada vem direto do TCGdex:
	//   o tracker copia as fotos porque assets.tcgdex.net já caiu (DESIGN.md
	//   do tracker, "Cache card images; never hot-link them").
	// - own/<id>.webp ou .jpg (foto nossa de uma carta) e sealed/<id>.webp
	//   ou .jpg ou sealed/<produto>/<nome>.webp, .jpg ou .png (selado): uma
	//   cópia de ~360 px feita no aparelho, pelo tracker ou pelo admin.
	// Qualquer outro caminho sai inteiro.
	const LOW_PATHS = [
		/^(tcgdex\/[a-z]{2}(?:-[a-z]{2})?\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9_-]+)\.webp$/,
		/^(own\/[A-Za-z0-9_-]{1,64})\.(?:webp|jpg)$/,
		/^(sealed\/[A-Za-z0-9_-]{1,64})\.(?:webp|jpg)$/,
		/^(sealed\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[A-Za-z0-9_-]{1,64})\.(?:webp|jpg|png)$/,
	];
	const thumbUrl = (path) => {
		const match = LOW_PATHS.map((pattern) => pattern.exec(path || '')).find(Boolean);

		return pictureUrl(match ? `${match[1]}.low.webp` : path);
	};

	// Uma miniatura: se a cópia pequena ainda não existir (uma carta que o
	// tracker publicou antes dela), a foto inteira do bucket; se nem ela, o
	// quadro com o nome (withFallback).
	function thumb(path, attrs, text = null) {
		const full = pictureUrl(path);
		const src = thumbUrl(path);
		// O tamanho já está reservado no CSS (aspect-ratio 63 / 88).
		const img = el('img', {decoding: 'async', loading: 'lazy', ...attrs, src});

		if (src === full) {
			return withFallback(img, text);
		}

		img.addEventListener('error', () => {
			withFallback(img, text);
			img.src = full;
		}, {once: true});

		return img;
	}

	// A descrição de um selado aceita um Markdown mínimo, que vira nós da
	// página (nunca HTML): uma linha em branco separa parágrafos, linhas que
	// começam com "- " (ou "* " e "• ") viram lista, **texto** vira negrito e
	// *texto* vira itálico. Qualquer outra coisa aparece como foi escrita.
	const LIST_ITEM = /^[-*•]\s+/;
	const EMPHASIS = /\*\*(.+?)\*\*|\*([^\s*](?:[^*]*[^\s*])?)\*/g;

	function inlineText(text) {
		const parts = [];
		let last = 0;

		for (const match of text.matchAll(EMPHASIS)) {
			parts.push(text.slice(last, match.index));
			parts.push(match[1] === undefined ? el('em', null, match[2]) : el('strong', null, inlineText(match[1])));
			last = match.index + match[0].length;
		}

		parts.push(text.slice(last));

		return parts.filter((part) => part !== '');
	}

	function richText(text) {
		const blocks = [];

		for (const chunk of String(text || '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)) {
			let lines = [];
			let items = [];

			const flush = () => {
				if (lines.length) {
					blocks.push(el('p', null, lines.map((line, i) => [i ? el('br') : null, inlineText(line)])));
				}

				if (items.length) {
					blocks.push(el('ul', null, items.map((item) => el('li', null, inlineText(item)))));
				}

				lines = [];
				items = [];
			};

			for (const raw of chunk.split('\n')) {
				const line = raw.trim();

				if (!line) {
					continue;
				}

				if (LIST_ITEM.test(line)) {
					if (lines.length) {
						flush();
					}

					items.push(line.replace(LIST_ITEM, ''));
				}
				else {
					if (items.length) {
						flush();
					}

					lines.push(line);
				}
			}

			flush();
		}

		return blocks;
	}

	// Um prazo para uma chamada de rede: sem ele, uma resposta que não chega
	// deixa a página em "Carregando" e o botão de fechar o pedido desligado
	// para sempre. Navegadores sem AbortSignal.timeout esperam como antes.
	const timeoutSignal = (ms) => (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined);
	const RPC_TIMEOUT_MS = 15000;
	const TCGDEX_TIMEOUT_MS = 8000;

	// Chama uma função pública do Supabase. Lança o erro do banco, com a
	// mensagem dele, quando a resposta não é 2xx; sem resposta no prazo, lança
	// um erro com network: true.
	async function rpc(name, args = {}) {
		const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
			body: JSON.stringify(args),
			headers: {apikey: SUPABASE_KEY, 'Content-Type': 'application/json'},
			method: 'POST',
			signal: timeoutSignal(RPC_TIMEOUT_MS),
		}).catch((err) => {
			throw Object.assign(new Error(`${name}: sem resposta`), {network: true, cause: err});
		});
		const body = await response.json().catch(() => null);

		if (!response.ok) {
			throw Object.assign(new Error((body && body.message) || `${name} ${response.status}`), {code: body && body.code, nonJson: body === null, status: response.status});
		}

		return body;
	}

	async function readCatalog() {
		const rows = await rpc('store_catalog');

		return Array.isArray(rows) ? rows : [];
	}

	// Os destaques (Eric, 2026-11-25): cartas, coleções e selados que ele
	// escolhe em admin.html para aparecer primeiro, na ordem dele
	// (store_featured, supabase/store-featured.sql no card tracker). Sem
	// resposta do banco, não há destaque e as páginas ficam como antes. As
	// cartas e os selados leem a mesma resposta.
	let featuredRead = null;

	function readFeatured() {
		featuredRead = featuredRead || rpc('store_featured').then((rows) => (Array.isArray(rows) ? rows : []), () => []);

		return featuredRead;
	}

	// ------------------------------------------------------------ cart

	// O carrinho: as cópias escolhidas, com o que a página precisa para
	// mostrá-las sem ler o catálogo de novo.
	function readCart() {
		try {
			const value = JSON.parse(localStorage.getItem(CART_KEY) || '[]');

			// Uma entrada sem preço de verdade (um localStorage mexido à mão)
			// sairia como "R$ NaN" no carrinho.
			return Array.isArray(value) ? value.filter((item) => item && typeof item.id === 'string' && typeof item.price === 'number' && Number.isFinite(item.price)) : [];
		}
		catch {
			return [];
		}
	}

	function writeCart(items) {
		try {
			localStorage.setItem(CART_KEY, JSON.stringify(items));
		}
		catch {
			// Sem armazenamento: o carrinho dura só esta página.
		}

		drawCartCount(items);
		document.dispatchEvent(new Event(CART_EVENT));
	}

	// Tudo que mostra o carrinho (os botões Adicionar, as linhas de compra,
	// o contador) se redesenha quando ele muda, nesta página ou em outra aba
	// (o evento storage). Um botão que saiu da página deixa de ouvir.
	const CART_EVENT = 'hotaru:cart';

	function onCart(node, redraw) {
		const run = () => {
			if (!node.isConnected) {
				document.removeEventListener(CART_EVENT, run);

				return;
			}

			redraw();
		};

		document.addEventListener(CART_EVENT, run);
	}

	// O limite de cartas por pedido, para os botões o dizerem em vez de
	// esperarem o toque.
	const cartFull = () => cardCount(readCart()) >= MAX_ORDER;

	// Relê o catálogo e redesenha o que mudou; start() o liga (a leitura de
	// uma página aberta há tempo, e antes de pôr uma cópia no carrinho).
	let refreshNow = () => {};

	// Um aviso curto no pé da tela, para o que acontece fora do botão apertado.
	let toastTimer = 0;

	function toast(text) {
		let node = document.getElementById('toast');

		if (!node) {
			node = el('div', {class: 'toast', id: 'toast', role: 'status'});
			document.body.append(node);
		}

		node.textContent = text;
		node.hidden = false;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => {
			node.hidden = true;
		}, 6000);
	}

	// Confere no Supabase, na hora de pôr no carrinho, quais destas cópias
	// ainda estão à venda (uma página aberta há tempo pode mostrar cartas que
	// outra pessoa já reservou). Sem resposta, deixa passar: o carrinho
	// confere de novo.
	async function liveOnly(ids) {
		try {
			const states = await rpc('listing_status', {ids});

			return ids.filter((id) => (states || {})[id] === 'available');
		}
		catch {
			return ids;
		}
	}

	// As cópias que o carrinho leva: as avulsas e as de cada kit.
	const cartIds = (items = readCart()) => new Set(items.flatMap((item) => (item.kind === 'kit' ? item.ids || [] : [item.id])));

	// Quantas cartas o carrinho leva: um kit conta as suas.
	const cardCount = (items) => items.reduce((n, item) => n + (item.kind === 'kit' ? (item.ids || []).length : 1), 0);

	// O carrinho contado: "3 cartas" quando só tem cartas, e "3 itens" quando
	// leva um selado, sozinho ou num kit.
	const cartText = (items) => {
		const n = cardCount(items);
		const cards = items.every((item) => (item.kind === 'kit' ? onlyCards(item.items || []) : item.kind !== 'sealed'));

		return cards ? kitCards(n) : n === 1 ? '1 item' : `${n} itens`;
	};

	function drawCartCount(items = readCart()) {
		for (const node of document.querySelectorAll('[data-cart-count]')) {
			node.textContent = String(cardCount(items));
			node.hidden = !items.length;
		}

		for (const link of document.querySelectorAll('.orders-link')) {
			link.hidden = !readOrders().length;
		}

		for (const link of document.querySelectorAll('.cart-link')) {
			link.setAttribute('aria-label', `Carrinho, ${cartText(items)}`);
		}
	}

	const cartItem = (row) => ({
		cardId: row.card_id,
		condition: row.condition || null,
		finish: row.finish ? finishName(row.finish) : null,
		id: row.id,
		imagePath: row.image_path || null,
		language: row.language || '',
		name: row.name,
		number: row.number || null,
		price: Number(row.price_brl),
		setName: row.set_name || null,
	});

	// Uma carta do catálogo: do Eric (single) ou de outra pessoa, consignada
	// (consigned; plans/hotaru-consignment-plan.md no card tracker). O
	// comprador vê as duas do mesmo jeito.
	const isCardRow = (row) => row.kind === 'single' || row.kind === 'consigned';

	// Uma carta à venda por carta, idioma e acabamento, com quantas cópias
	// há, os estados delas e o menor preço.
	function groupCards(rows) {
		const groups = new Map();

		for (const row of rows) {
			if (!isCardRow(row) || !row.card_id) {
				continue;
			}

			const finish = row.finish ? finishName(row.finish) : null;
			const key = `${row.card_id}|${row.language || ''}|${finish || ''}`;

			if (!groups.has(key)) {
				groups.set(key, {
					cardId: row.card_id,
					catalog: row.catalog || 'international',
					conditions: new Set(),
					copies: [],
					finish,
					imagePath: null,
					key,
					language: row.language || '',
					name: row.name,
					newest: '',
					number: row.number,
					price: Infinity,
					rarity: rarityName(row.rarity),
					setName: row.set_name,
				});
			}

			const group = groups.get(key);

			group.copies.push(row);
			group.price = Math.min(group.price, Number(row.price_brl));
			group.imagePath = group.imagePath || row.image_path;
			group.newest = String(row.published_at || '') > group.newest ? String(row.published_at) : group.newest;

			if (row.condition) {
				group.conditions.add(row.condition);
			}

		}

		// Uma carta avulsa sai primeiro de uma cópia que não está num kit
		// (Eric, 2026-11-25), para o kit continuar inteiro.
		for (const group of groups.values()) {
			group.copies.sort((a, b) => Number(Boolean(a.in_kit)) - Number(Boolean(b.in_kit)));
		}

		return [...groups.values()];
	}

	// ------------------------------------------------------------ regions

	// A região de cada Pokémon, para o filtro Região de avulsas.html (pedido
	// de clientes em 2026-11-26: quem coleciona Kanto não quer procurar set
	// por set). Mesma regra do card tracker (js/checklists.js, REGIONS e
	// regionTag): a região sai do número da Pokédex Nacional, e uma forma
	// regional fica na região da forma, então Exeggutor de Alola é Alola, não
	// Kanto. Trainers e Energias não têm número nem região.
	const REGIONS = [
		{first: 1, id: 'kanto', last: 151, name: 'Kanto'},
		{first: 152, id: 'johto', last: 251, name: 'Johto'},
		{first: 252, id: 'hoenn', last: 386, name: 'Hoenn'},
		{first: 387, id: 'sinnoh', last: 493, name: 'Sinnoh'},
		{first: 494, id: 'unova', last: 649, name: 'Unova'},
		{first: 650, id: 'kalos', last: 721, name: 'Kalos'},
		{first: 722, id: 'alola', last: 809, name: 'Alola'},
		{first: 810, id: 'galar', last: 898, name: 'Galar'},
		{first: 899, id: 'hisui', last: 905, name: 'Hisui'},
		{first: 906, id: 'paldea', last: 1025, name: 'Paldea'},
	];

	// A forma regional no nome, como o TCGdex escreve em inglês ("Alolan
	// Vulpix") e em português ("Exeggutor de Alola", "Meowth de Galar").
	const FORM_NAMES = [
		[/(^|\s)alolan\s|\sde alola(\s|$)/i, 'alola'],
		[/(^|\s)galarian\s|\sde galar(\s|$)/i, 'galar'],
		[/(^|\s)hisuian\s|\sde hisui(\s|$)/i, 'hisui'],
		[/(^|\s)paldean\s|\sde paldea(\s|$)/i, 'paldea'],
	];

	// Os ids das regiões de uma carta, pelos números da Pokédex e pelo nome.
	function regionsOf(dexIds, name) {
		const ids = (dexIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);

		if (!ids.length) {
			return [];
		}

		const form = FORM_NAMES.find(([pattern]) => pattern.test(String(name || '')));

		if (form) {
			return [form[1]];
		}

		return [...new Set(ids.map((n) => REGIONS.find((region) => n >= region.first && n <= region.last)).filter(Boolean).map((region) => region.id))];
	}

	// Os números da Pokédex vêm do TCGdex, que o catálogo não guarda: uma
	// consulta GraphQL por coleção traz os da coleção inteira, como o card
	// tracker faz (js/catalog.js, cardDetailsQuery). A resposta fica neste
	// navegador por uma semana, e a coleção é lida de novo antes disso só
	// quando falta nela uma carta à venda (o TCGdex completa uma coleção nova
	// aos poucos). As cartas coreanas e japonesas ficam no catálogo japonês,
	// que o TCGdex responde com @locale (js/catalog.js localeOf, no card
	// tracker); uma carta de outro catálogo fica sem região.
	const DEX_LOCALES = {international: '', ja: ' @locale(lang: "ja")'};
	const DEX_KEY = 'hotaru.dex';
	const DEX_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
	const TCGDEX_GRAPHQL = `${TCGDEX}/graphql`;

	const setIdOf = (cardId) => {
		const cut = String(cardId).lastIndexOf('-');

		return cut > 0 ? String(cardId).slice(0, cut) : null;
	};

	function readDexCache() {
		try {
			const value = JSON.parse(localStorage.getItem(DEX_KEY) || '{}');

			return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
		}
		catch {
			return {};
		}
	}

	// Uma coleção que ninguém pediu em 30 dias sai do guardado, para ele não
	// crescer sem fim.
	const DEX_PRUNE_MS = 30 * 24 * 60 * 60 * 1000;

	function writeDexCache(cache) {
		const now = Date.now();

		for (const [setId, saved] of Object.entries(cache)) {
			if (!saved || now - Number(saved.seen || saved.at || 0) > DEX_PRUNE_MS) {
				delete cache[setId];
			}
		}

		try {
			localStorage.setItem(DEX_KEY, JSON.stringify(cache));
		}
		catch {
			// Navegador sem espaço ou em modo privado: lê de novo na próxima.
		}
	}

	// {id da carta: [números]} de uma coleção. Lança quando o TCGdex falha.
	async function readSetDex(setId, locale) {
		const query = `{ cards(filters: {id: ${JSON.stringify(`${setId}-`)}}, pagination: {page: 1, itemsPerPage: 1000})${locale} { id dexId } }`;
		const response = await fetch(TCGDEX_GRAPHQL, {body: JSON.stringify({query}), headers: {'content-type': 'application/json'}, method: 'POST', signal: timeoutSignal(TCGDEX_TIMEOUT_MS)});

		if (!response.ok) {
			throw new Error(`TCGdex ${response.status}`);
		}

		const body = await response.json();
		const cards = body && body.data && Array.isArray(body.data.cards) ? body.data.cards : null;

		if (!cards) {
			throw new Error('TCGdex sem dados');
		}

		const out = {};

		// O filtro de id acha qualquer id que contenha o texto, então a
		// coleção exata é conferida.
		for (const card of cards) {
			if (card && typeof card.id === 'string' && setIdOf(card.id) === setId) {
				out[card.id] = Array.isArray(card.dexId) ? card.dexId.filter(Number.isInteger) : [];
			}
		}

		return out;
	}

	// Põe group.regions (ids) em cada carta dos catálogos de DEX_LOCALES.
	// Resolve true quando ao menos uma coleção respondeu.
	async function addRegions(groups) {
		const cache = readDexCache();
		const now = Date.now();
		const bySet = new Map();

		for (const group of groups) {
			const setId = Object.hasOwn(DEX_LOCALES, group.catalog) ? setIdOf(group.cardId) : null;

			if (setId) {
				// A coleção internacional fica guardada só pelo id, como sempre.
				const key = group.catalog === 'international' ? setId : `${group.catalog}|${setId}`;

				bySet.set(key, [...(bySet.get(key) || []), group]);
			}
		}

		let answered = false;

		await Promise.all([...bySet].map(async ([key, members]) => {
			const saved = cache[key];
			// Uma carta que o TCGdex não devolveu da última vez também conta como
			// lida (misses), em vez de pedir a coleção toda a cada visita.
			const known = (group) => Object.hasOwn(saved.cards, group.cardId) || now - Number((saved.misses || {})[group.cardId] || 0) < DEX_KEEP_MS;
			const fresh = saved && saved.cards && now - Number(saved.at || 0) < DEX_KEEP_MS && members.every(known);

			if (!fresh) {
				try {
					const cards = await readSetDex(setIdOf(members[0].cardId), DEX_LOCALES[members[0].catalog]);
					const misses = {...((saved && saved.misses) || {})};

					for (const group of members) {
						if (!Object.hasOwn(cards, group.cardId)) {
							misses[group.cardId] = now;
						}
					}

					cache[key] = {at: now, cards, misses, seen: now};
				}
				catch {
					// Sem rede ou TCGdex fora do ar: usa o que estiver guardado.
				}
			}

			const cards = cache[key] && cache[key].cards;

			if (!cards) {
				return;
			}

			cache[key].seen = now;

			answered = true;

			for (const group of members) {
				group.regions = regionsOf(cards[group.cardId], group.name);
			}
		}));

		writeDexCache(cache);

		return answered;
	}

	const cardHref = (group) => `carta.html?c=${encodeURIComponent(group.cardId)}&l=${encodeURIComponent(group.language)}${group.finish ? `&a=${encodeURIComponent(group.finish)}` : ''}`;

	// O nome da carta com o acabamento, quando não é o Normal simples.
	const fullName = (group) => (finishSummary(group) ? `${group.name} (${finishSummary(group)})` : group.name);

	const available = (n) => (n === 1 ? '1 disponível' : `${n} disponíveis`);

	// O nome de uma coleção japonesa ou coreana vem como na carta, em outra
	// escrita. O nome conhecido em letras latinas vai na frente, e a busca acha
	// os dois; o endereço, os destaques e o filtro continuam pelo nome
	// original. Uma coleção que não está aqui aparece como veio.
	const SET_NAMES = {
		'ストームエメラルダ': 'Storm Emeralda',
		'스톰에메랄다': 'Storm Emeralda',
	};
	const setLabel = (name) => (SET_NAMES[name] ? `${SET_NAMES[name]} (${name})` : name || null);

	const setLine = (group) => [setLabel(group.setName), group.number ? `nº ${group.number}` : null].filter(Boolean).join(' · ');

	function shot(group, {link = true} = {}) {
		const url = pictureUrl(group.imagePath);
		const alt = `${fullName(group)}, ${setLine(group)}`;
		// Na grade, a miniatura; na página da carta (link: false), a foto inteira.
		const inner = url
			? link
				? thumb(group.imagePath, {alt, class: 'card-pic'}, group.name)
				: withFallback(el('img', {alt, class: 'card-pic', decoding: 'async', loading: 'lazy', src: url}), group.name)
			: el('span', {class: 'card-pic card-pic-none'}, group.name);

		// No tile, a etiqueta fica fora do link da foto, irmã dele num
		// invólucro (.shot-wrap, que a posiciona no pé da foto), porque ela
		// pode ser um botão.
		return link
			? el('div', {class: 'shot-wrap'}, finishTags(group, {tile: true}), el('a', {class: 'shot card-shot', href: cardHref(group), tabindex: '-1', 'aria-hidden': 'true'}, inner))
			: el('div', {class: 'shot card-shot'}, finishTags(group), inner);
	}

	// O carrinho direto da grade (Eric, 2026-11-24): uma carta cujas cópias
	// são todas iguais (estado, acabamento e preço) entra com um toque; uma
	// com cópias diferentes leva à página da carta, para escolher qual.
	const variantKey = (row) => [row.condition || '', row.finish || '', row.price_brl].join('|');

	function quickAdd(group) {
		const same = new Set(group.copies.map(variantKey)).size === 1;
		// O ícone do sprite, o mesmo carrinho do cabeçalho; texto fixo, sem
		// dado do banco.
		const icon = () => {
			const span = el('span', {'aria-hidden': 'true', class: 'quick-icon'});

			span.innerHTML = '<svg width="16" height="16"><use href="#i-cart"/></svg>';

			return span;
		};
		const label = (text) => [icon(), text];

		if (!same) {
			return el('a', {'aria-label': `Escolher a cópia de ${fullName(group)}`, class: 'quick-add quick-choose', href: cardHref(group)}, 'Escolher');
		}

		const button = el('button', {class: 'quick-add', type: 'button'});

		function draw() {
			const inCart = cartIds();
			const free = group.copies.filter((row) => !inCart.has(row.id));
			const there = group.copies.length - free.length;
			// No limite do pedido, todo botão que ainda adicionaria algo diz isso.
			const capped = free.length > 0 && cartFull();

			button.disabled = !free.length || capped;
			button.classList.toggle('quick-in', there > 0);
			button.setAttribute('aria-label', capped ? `Um pedido leva até ${MAX_ORDER} itens` : free.length ? `Adicionar ${fullName(group)} ao carrinho` : `${fullName(group)}: todas no carrinho`);
			button.replaceChildren(...label(capped ? `Limite de ${MAX_ORDER}` : there ? `No carrinho${there > 1 ? ` (${there})` : ''}` : 'Adicionar'));
		}

		button.addEventListener('click', async () => {
			const inCart = cartIds();
			const free = group.copies.filter((row) => !inCart.has(row.id));

			if (!free.length || cartFull()) {
				return;
			}

			// Confere se a cópia ainda está à venda antes de pôr no carrinho.
			button.disabled = true;

			const live = new Set(await liveOnly(free.map((row) => row.id)));
			const next = free.find((row) => live.has(row.id));

			if (!next) {
				draw();
				toast('Essa carta acabou de ser reservada por outra pessoa.');
				refreshNow();

				return;
			}

			writeCart([...readCart(), cartItem(next)]);
			draw();
		});
		onCart(button, draw);
		draw();

		return button;
	}

	// A marca de um destaque, antes do tipo do anúncio.
	const featuredMark = () => el('span', {class: 'featured-mark'}, 'Destaque');

	function tile(group) {
		return el('article', {class: 'product card-item'},
			shot(group),
			el('div', {class: 'meta'},
				el('span', {class: 'kind'}, group.featured ? featuredMark() : null, ['Carta', languageName(group.language)].filter(Boolean).join(' · ')),
				el('h3', null, el('a', {'aria-label': finishSummary(group) ? fullName(group) : null, href: cardHref(group)}, group.name)),
				el('p', {class: 'card-set'}, setLine(group)),
				cardMarks(group),
				el('div', {class: 'price'}, el('strong', null, brl(group.price))),
				el('div', {class: 'card-foot'},
					el('p', {class: 'card-count'}, available(group.copies.length)),
					quickAdd(group)
				)
			)
		);
	}

	const mailto = (group) => {
		const what = `${group.name} (${[setLine(group), languageName(group.language), finishSummary(group)].filter(Boolean).join(', ')})`;
		const subject = `Quero a carta ${what}`;
		const body = `Olá, Eric!\n\nTenho interesse na carta ${what}, por ${brl(group.price)}.\n\nQuantidade: 1\n\nNome:\n`;

		return `mailto:${EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
	};

	const message = (text, cls = 'card-note') => el('p', {class: cls, role: 'status'}, text);

	// ------------------------------------------------------------ share

	// O link com prévia (Eric, 2026-12-10): previews.py grava a cada 3 horas
	// uma página estática por item, com a foto, o nome e o preço nas tags og,
	// que o WhatsApp mostra; ela leva na hora à página de verdade. O nome do
	// arquivo sai da mesma regra de slug de previews.py.
	const previewSlug = (text) => fold(text).replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '');
	const SHARE_CHECK_MS = 1500;
	const cardPreview = (group) => `c/${[previewSlug(group.cardId), previewSlug(group.language) || 'x', ...(group.finish ? [previewSlug(group.finish)] : [])].join('_')}.html`;

	// Compartilhar: a folha de compartilhar do aparelho, ou o WhatsApp e o link
	// copiado. Um item publicado depois da última rodada de previews.py ainda
	// não tem página de prévia; aí vai o endereço da própria página.
	function shareButton(path, name) {
		const status = el('p', {'aria-live': 'polite', class: 'share-status', role: 'status'});
		const button = el('button', {class: 'btn share-btn', onclick: async () => {
			let url = new URL(path, window.location.href).href;

			try {
				// Curto de propósito: o celular só abre a folha de compartilhar
				// (e o navegador só deixa abrir o WhatsApp) enquanto o toque
				// ainda vale, uns poucos segundos. Sem resposta a tempo, vai o
				// endereço da própria página.
				const head = await fetch(url, {method: 'HEAD', signal: timeoutSignal(SHARE_CHECK_MS)});

				if (!head.ok) {
					url = window.location.href;
				}
			}
			catch {
				url = window.location.href;
			}

			if (navigator.share) {
				try {
					await navigator.share({text: name, title: `${name} | HOTARU`, url});
				}
				catch {
					// Fechou a folha sem compartilhar.
				}

				return;
			}

			window.open(`https://wa.me/?text=${encodeURIComponent(`${name} ${url}`)}`, '_blank', 'noopener');

			try {
				await navigator.clipboard.writeText(url);
				status.textContent = 'Link copiado.';
			}
			catch {
				status.textContent = url;
			}
		}, type: 'button'}, 'Compartilhar');

		return el('div', {class: 'share-box'}, button, status);
	}

	// O último passo do caminho de uma página de produto é o nome dele
	// (revisão de QA, QA-28); até a página carregar, fica "Carta", "Kit" ou
	// "Selado".
	// O que um buscador lê de uma carta, um selado ou um kit: a descrição, o
	// endereço certo (canonical) e o produto com o preço (schema.org). O HTML
	// destas páginas é um molde sem nada disso, porque o que está à venda só se
	// sabe aqui. Com null, a página diz que não há produto e sai da busca.
	const SITE = 'https://lojahotaru.com.br';

	function describePage(item) {
		const put = (selector, make) => {
			const old = document.head.querySelector(selector);

			if (old) {
				old.remove();
			}

			if (item || selector === 'meta[name="robots"]') {
				const node = make();

				if (node) {
					document.head.append(node);
				}
			}
		};
		const url = item && `${SITE}/${item.path}`;
		const description = item && `${item.description}. ${brl(item.price)} na HOTARU.`;

		put('meta[name="robots"]', () => (item ? null : el('meta', {content: 'noindex', name: 'robots'})));

		if (item) {
			put('meta[name="description"]', () => el('meta', {content: description, name: 'description'}));
		}

		put('link[rel="canonical"]', () => el('link', {href: url, rel: 'canonical'}));
		put('#product-ld', () => el('script', {id: 'product-ld', type: 'application/ld+json'}, JSON.stringify({
			'@context': 'https://schema.org',
			'@type': 'Product',
			description: item.description,
			...(item.image ? {image: item.image} : {}),
			name: item.name,
			offers: {
				'@type': 'Offer',
				availability: 'https://schema.org/InStock',
				price: Number(item.price).toFixed(2),
				priceCurrency: 'BRL',
				seller: {'@type': 'Organization', name: 'HOTARU'},
				url,
			},
		})));
	}

	function setCrumb(text) {
		const node = document.querySelector('[data-crumb]');

		if (node) {
			node.textContent = text;
		}
	}

	// -------------------------------------------------------- featured

	// Uma carta em destaque é um anúncio: a carta num idioma e num
	// acabamento, com a mesma chave que groupCards dá a ele.
	const featuredKey = (item) => `${item.card_id}|${item.language || ''}|${(item.finish && finishName(item.finish)) || ''}`;

	// Os destaques de cartas na ordem do Eric: {group} para uma carta,
	// {set, groups} para uma coleção inteira. O que não está à venda agora
	// fica de fora e volta sozinho quando estiver. Marca os anúncios em
	// destaque, para o tile mostrar a marca.
	function featuredCards(groups, featured) {
		const byKey = new Map(groups.map((group) => [group.key, group]));
		const picks = [];

		for (const item of featured) {
			if (item.kind === 'card') {
				const group = byKey.get(featuredKey(item));

				if (group && !group.featured) {
					group.featured = true;
					picks.push({group});
				}
			}
			else if (item.kind === 'set') {
				const inSet = groups.filter((group) => group.setName === item.set_name);

				if (inSet.length) {
					picks.push({groups: inSet, set: item.set_name});
				}
			}
		}

		return picks;
	}

	const setHref = (name) => `avulsas.html?colecao=${encodeURIComponent(name)}`;

	// Uma coleção em destaque: a carta mais cara dela na foto, quantas cartas
	// estão à venda e o menor preço. Leva às cartas da coleção; na própria
	// página de cartas, onOpen só aplica o filtro.
	function setTile(pick, {onOpen} = {}) {
		const cover = [...pick.groups].sort((a, b) => b.price - a.price)[0];
		const url = pictureUrl(cover.imagePath);
		const lowest = Math.min(...pick.groups.map((group) => group.price));
		const open = onOpen
			? (event) => {
				event.preventDefault();
				onOpen(pick.set);
			}
			: null;
		const count = pick.groups.length === 1 ? '1 carta à venda' : `${pick.groups.length} cartas à venda`;

		return el('article', {class: 'product card-item set-item'},
			el('a', {'aria-hidden': 'true', class: 'shot card-shot set-shot', href: setHref(pick.set), onclick: open, tabindex: '-1'},
				url
					? thumb(cover.imagePath, {alt: '', class: 'card-pic'}, pick.set)
					: el('span', {class: 'card-pic card-pic-none'}, pick.set)),
			el('div', {class: 'meta'},
				el('span', {class: 'kind'}, featuredMark(), 'Coleção'),
				el('h3', null, el('a', {href: setHref(pick.set), onclick: open}, pick.set)),
				el('p', {class: 'card-set'}, count),
				el('div', {class: 'price'}, el('span', {class: 'set-from'}, 'a partir de'), el('strong', null, brl(lowest))),
				el('div', {class: 'card-foot'},
					el('span', {class: 'quick-add quick-choose set-open'}, 'Ver a coleção')
				)
			)
		);
	}

	const pickTile = (pick, options) => (pick.set ? setTile(pick, options) : tile(pick.group));

	// A faixa Em destaque no alto de uma página.
	function featuredBand(tiles, label) {
		return el('section', {'aria-label': label, class: 'featured'},
			el('h2', {class: 'featured-title'}, label),
			carousel(tiles, label)
		);
	}

	// ------------------------------------------------------------ home

	function home(root, groups, featured = []) {
		const section = root.closest('section') || root;

		if (!groups.length) {
			section.hidden = true;

			return;
		}

		// Os destaques do Eric primeiro, na ordem dele; depois as de maior
		// preço até completar o carrossel.
		const picks = featuredCards(groups, featured);
		const rest = [...groups]
			.filter((group) => !group.featured)
			.sort((a, b) => b.price - a.price || b.newest.localeCompare(a.newest))
			.slice(0, Math.max(0, CAROUSEL_LIMIT - picks.length));

		// O último item leva a todas as cartas (Eric, 2026-11-24).
		const all = el('a', {class: 'carousel-all', href: 'avulsas.html'},
			el('span', {class: 'carousel-all-count'}, groups.length === 1 ? '1 carta' : `${groups.length} cartas`),
			el('span', {class: 'carousel-all-text'}, 'Ver todas as cartas →'));

		root.replaceChildren(
			carousel([...picks.map((pick) => pickTile(pick)), ...rest.map(tile), all], 'Cartas em destaque'),
			el('div', {class: 'carousel-foot'}, el('a', {class: 'btn btn-navy', href: 'avulsas.html'}, groups.length === 1 ? 'Ver a carta à venda' : `Ver todas as ${groups.length} cartas`))
		);
		section.hidden = false;
	}

	// Um carrossel de rolagem com encaixe: arrasta no celular, setas no
	// computador e pontos embaixo. Passa sozinho devagar, mas espera enquanto
	// o mouse ou o foco estão nele, para de vez quando a pessoa mexe nele, e
	// tem um botão Pausar à vista (WCAG 2.2.2) que também o retoma; um
	// aparelho que pede menos movimento não o vê passar nem ganha o botão.
	//
	// Os pontos (Eric, 2026-11-25) ficam no lugar da barra de rolagem do
	// navegador, que fica escondida: um por página, e o da página atual é um
	// traço dourado. Cada um é um botão ("Página 2 de 4") que leva à página.
	// As setas, os pontos e o passar sozinho andam uma página inteira. A
	// rolagem continua no dedo, na roda do mouse e nas setas do teclado.
	function carousel(slides, label) {
		const track = el('div', {class: 'carousel-track', tabindex: '0'}, slides.map((slide) => el('div', {class: 'carousel-slide'}, slide)));
		const prev = el('button', {'aria-label': 'Cartas anteriores', class: 'carousel-arrow carousel-prev', type: 'button'}, '‹');
		const next = el('button', {'aria-label': 'Próximas cartas', class: 'carousel-arrow carousel-next', type: 'button'}, '›');
		const dots = el('div', {'aria-label': 'Páginas do carrossel', class: 'carousel-dots', role: 'group'});
		const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const playIcon = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 1l9 5-9 5z" fill="currentColor"/></svg>';
		const pauseIcon = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 1h3v10H2zM7 1h3v10H7z" fill="currentColor"/></svg>';
		const stage = el('div', {class: 'carousel-stage'}, prev, track, next);
		const toggle = el('button', {class: 'carousel-pause', hidden: calm || slides.length < 2, type: 'button'});
		const box = el('div', {'aria-label': label, 'aria-roledescription': 'carrossel', class: 'carousel', role: 'region'},
			stage,
			el('div', {class: 'carousel-bar'}, toggle, dots));
		let timer = null;
		let pages = 0;

		const gap = () => parseFloat(getComputedStyle(track).columnGap) || 0;
		const slideWidth = () => (track.firstElementChild ? track.firstElementChild.offsetWidth + gap() : track.clientWidth);
		const perView = () => Math.max(1, Math.round((track.clientWidth + gap()) / slideWidth()));
		const maxLeft = () => Math.max(0, track.scrollWidth - track.clientWidth);
		const atEnd = () => track.scrollLeft >= maxLeft() - 4;
		// A página de agora: a do primeiro cartão visível, ou a última quando
		// a rolagem chegou ao fim.
		const currentPage = () => (atEnd() ? pages - 1 : Math.floor(Math.round(track.scrollLeft / slideWidth()) / perView()));
		const pageLeft = (page) => {
			const first = track.children[Math.min(slides.length - 1, page * perView())];

			return Math.min(maxLeft(), first.offsetLeft - track.firstElementChild.offsetLeft);
		};

		function go(page) {
			track.scrollTo({behavior: 'smooth', left: pageLeft(Math.max(0, Math.min(pages - 1, page)))});
		}

		function draw() {
			const count = Math.ceil(slides.length / perView());

			if (count !== pages) {
				pages = count;
				dots.replaceChildren(...Array.from({length: count}, (_, page) => el('button', {
					'aria-label': `Página ${page + 1} de ${count}`,
					class: 'carousel-dot',
					onclick: () => {
						stop();
						go(page);
					},
					type: 'button',
				})));
			}

			const current = currentPage();

			[...dots.children].forEach((dot, page) => {
				dot.classList.toggle('is-current', page === current);
				dot.setAttribute('aria-current', page === current ? 'true' : 'false');
			});
			dots.hidden = count < 2;
			prev.disabled = track.scrollLeft <= 4;
			next.disabled = atEnd();
		}

		// O botão mostra o que ele faz agora: Pausar enquanto passa sozinho,
		// Continuar depois que parou (por ele ou por quem mexeu no carrossel).
		function drawToggle() {
			const playing = Boolean(timer);

			toggle.innerHTML = playing ? pauseIcon : playIcon;
			toggle.append(playing ? 'Pausar' : 'Continuar');
			toggle.setAttribute('aria-label', playing ? 'Pausar a passagem automática do carrossel' : 'Continuar a passagem automática do carrossel');
			toggle.setAttribute('aria-pressed', playing ? 'false' : 'true');
		}

		function stop() {
			if (timer) {
				clearInterval(timer);
				timer = null;
			}

			drawToggle();
		}

		function play() {
			if (timer || calm || slides.length < 2) {
				return;
			}

			timer = setInterval(() => {
				if (!box.isConnected) {
					stop();

					return;
				}

				// Espera, sem parar, enquanto o mouse ou o foco estão no carrossel.
				// O botão Pausar fica de fora: quem acabou de apertar Continuar
				// espera ver o carrossel andar.
				if (document.hidden || stage.matches(':hover') || stage.matches(':focus-within')) {
					return;
				}

				if (atEnd()) {
					track.scrollTo({behavior: 'smooth', left: 0});
				}
				else {
					go(currentPage() + 1);
				}
			}, CAROUSEL_EVERY_MS);
			drawToggle();
		}

		toggle.addEventListener('click', () => (timer ? stop() : play()));

		prev.addEventListener('click', () => {
			stop();
			go(currentPage() - 1);
		});
		next.addEventListener('click', () => {
			stop();
			go(currentPage() + 1);
		});
		track.addEventListener('scroll', draw, {passive: true});
		window.addEventListener('resize', draw, {passive: true});

		// Quem arrasta, gira a roda ou usa o teclado no carrossel já o está
		// conduzindo: ele para (o botão vira Continuar). O foco sozinho só o
		// faz esperar.
		for (const type of ['pointerdown', 'wheel', 'keydown', 'touchstart']) {
			box.addEventListener(type, (event) => {
				// O próprio botão Pausar cuida do que faz.
				if (!toggle.contains(event.target)) {
					stop();
				}
			}, {passive: true});
		}

		play();
		requestAnimationFrame(draw);

		return box;
	}

	// ------------------------------------------------------- all cards

	// avulsas.html guarda no endereço a busca, os filtros e a ordem (revisão
	// de QA de 2026-11-27), para o botão Voltar e um link compartilhado
	// trazerem a mesma lista. A grade mostra uma página por vez, e quantas
	// páginas estão abertas fica no estado do histórico, junto da rolagem.
	// A ordem de abertura é a das cartas mais caras primeiro.
	const PAGE_SIZE = 24;
	const DEFAULT_SORT = 'price-desc';
	const SORT_PARAMS = {name: 'nome', new: 'recentes', 'price-asc': 'menor-preco', 'price-desc': 'maior-preco', set: 'colecao'};
	const SORT_BY_PARAM = Object.fromEntries(Object.entries(SORT_PARAMS).map(([key, name]) => [name, key]));

	function keepHistory(extra) {
		try {
			window.history.replaceState({...(window.history.state || {}), ...extra}, '');
		}
		catch {
			// O navegador limita as trocas do histórico: o endereço fica como estava.
		}
	}

	function all(root, groups, featured = []) {
		if (!groups.length) {
			root.replaceChildren(message('Nenhuma carta à venda agora. Volte em breve!'));

			return;
		}

		const params = new URLSearchParams(window.location.search);
		const param = (name) => (params.get(name) || '').trim();
		const sets = [...new Set(groups.map((group) => group.setName).filter(Boolean))].sort((a, b) => setLabel(a).localeCompare(setLabel(b), 'pt-BR'));
		const languages = [...new Set(groups.map((group) => group.language).filter(Boolean))].sort((a, b) => languageName(a).localeCompare(languageName(b), 'pt-BR'));
		const search = el('input', {'aria-label': 'Buscar cartas', class: 'card-search', placeholder: 'Buscar por nome ou coleção', type: 'search'});
		const setSelect = el('select', {'aria-label': 'Coleção', class: 'card-set-select'}, el('option', {value: ''}, 'Todas as coleções'), sets.map((name) => el('option', {value: name}, setLabel(name))));
		const languageSelect = el('select', {'aria-label': 'Idioma'}, el('option', {value: ''}, 'Todos os idiomas'), languages.map((code) => el('option', {value: code}, languageName(code))));
		// Região aparece quando o TCGdex responde (addRegions); o lugar dela
		// fica guardado, desligado, enquanto ele não responde, para a fila de
		// filtros não pular. Se ele não responder, a página fica como era.
		const regionSelect = el('select', {'aria-label': 'Região', 'aria-busy': 'true', class: 'card-region', disabled: true}, el('option', {value: ''}, 'Todas as regiões'));
		const sortSelect = el('select', {'aria-label': 'Ordenar'},
			el('option', {value: 'price-desc'}, 'Maior preço'),
			el('option', {value: 'price-asc'}, 'Menor preço'),
			el('option', {value: 'new'}, 'Mais recentes'),
			el('option', {value: 'set'}, 'Por coleção'),
			el('option', {value: 'name'}, 'Nome (A–Z)')
		);
		const count = el('p', {class: 'card-total', role: 'status'});
		const notice = el('p', {class: 'card-note card-notice', role: 'status'});
		const grid = el('div', {class: 'products cards-grid'});
		const more = el('button', {class: 'btn btn-navy card-more', hidden: true, type: 'button'});
		const SORTS = {
			name: (a, b) => a.name.localeCompare(b.name, 'pt-BR'),
			new: (a, b) => b.newest.localeCompare(a.newest),
			'price-asc': (a, b) => a.price - b.price || a.name.localeCompare(b.name, 'pt-BR'),
			'price-desc': (a, b) => b.price - a.price || a.name.localeCompare(b.name, 'pt-BR'),
			set: (a, b) => String(a.setName || '').localeCompare(String(b.setName || ''), 'pt-BR') || String(a.number || '').localeCompare(String(b.number || ''), 'pt-BR', {numeric: true}),
		};

		for (const group of groups) {
			group.search = fold([group.name, setLabel(group.setName), group.number, languageName(group.language), group.rarity, group.finish, finishSummary(group)].filter(Boolean).join(' '));
		}

		// O que o endereço pede, sem diferenciar maiúsculas.
		search.value = param('busca');
		setSelect.value = sets.find((name) => fold(name) === fold(param('colecao'))) || '';
		languageSelect.value = languages.find((code) => code === param('idioma').toLowerCase()) || '';
		sortSelect.value = SORT_BY_PARAM[param('ordem').toLowerCase()] || DEFAULT_SORT;

		const wantedRegion = param('regiao').toLowerCase();
		// loading: o endereço pede uma região e o TCGdex ainda não respondeu,
		// então a lista espera em vez de mostrar tudo e encolher depois.
		let regionState = wantedRegion ? 'loading' : 'idle';
		let shown = Math.max(PAGE_SIZE, Number(window.history.state && window.history.state.shown) || PAGE_SIZE);
		let urlTimer = 0;

		function writeUrl() {
			const url = new URL(window.location.href);
			const put = (name, value) => (value ? url.searchParams.set(name, value) : url.searchParams.delete(name));

			put('busca', search.value.trim());
			put('colecao', setSelect.value);
			put('idioma', languageSelect.value);
			put('regiao', regionSelect.value || (regionState === 'idle' || regionState === 'ready' ? '' : wantedRegion));
			put('ordem', sortSelect.value === DEFAULT_SORT ? '' : SORT_PARAMS[sortSelect.value]);

			if (url.href !== window.location.href) {
				try {
					window.history.replaceState({...(window.history.state || {}), shown}, '', url);
				}
				catch {
					// O navegador limita as trocas do histórico: o endereço fica como estava.
				}
			}
		}

		function filtered() {
			const left = groups.filter((group) => (!setSelect.value || group.setName === setSelect.value)
				&& (!languageSelect.value || group.language === languageSelect.value)
				&& (!regionSelect.value || (group.regions || []).includes(regionSelect.value)));

			return [...findByText(left, search.value, (group) => group.search)]
				.sort(SORTS[sortSelect.value] || SORTS.set);
		}

		function clearFilters() {
			search.value = '';
			setSelect.value = '';
			languageSelect.value = '';
			regionSelect.value = '';
			change();
			search.focus();
		}

		// Nada com esses filtros: a mensagem ocupa a grade inteira e mostra o
		// caminho de volta.
		const empty = () => el('div', {class: 'card-empty', role: 'status'},
			el('p', null, 'Nenhuma carta com esses filtros. Tente outro nome ou limpe os filtros.'),
			el('p', null, 'Procurando uma carta específica? Escreva para ', el('a', {href: `mailto:${EMAIL}`}, EMAIL), '.'),
			el('button', {class: 'btn btn-navy', onclick: clearFilters, type: 'button'}, 'Limpar filtros'));

		function drawMore(list) {
			const left = list.length - shown;

			more.hidden = left <= 0;
			count.textContent = `${list.length === 1 ? '1 carta' : `${list.length} cartas`}${left > 0 ? `, mostrando as primeiras ${shown}` : ''}`;

			if (left > 0) {
				const next = Math.min(PAGE_SIZE, left);

				more.textContent = `Mostrar mais ${next === 1 ? '1 carta' : `${next} cartas`} (de ${list.length})`;
			}
		}

		function draw() {
			if (regionState === 'loading') {
				count.textContent = '';
				more.hidden = true;
				grid.replaceChildren(el('p', {class: 'card-note card-grid-note', role: 'status'}, 'Carregando as cartas da região…'));

				return;
			}

			const list = filtered();

			grid.replaceChildren(...(list.length ? list.slice(0, shown).map(tile) : [empty()]));
			drawMore(list);
		}

		// Uma mudança de filtro ou de ordem volta à primeira página e guarda o
		// endereço.
		function change() {
			shown = PAGE_SIZE;
			clearTimeout(urlTimer);
			writeUrl();
			draw();
		}

		more.addEventListener('click', () => {
			const list = filtered();
			const next = list.slice(shown, shown + PAGE_SIZE).map(tile);

			shown += PAGE_SIZE;
			grid.append(...next);
			drawMore(list);
			keepHistory({shown});

			const link = next[0] && next[0].querySelector('h3 a');

			if (link) {
				link.focus({preventScroll: true});
			}
		});

		search.addEventListener('input', () => {
			shown = PAGE_SIZE;
			draw();
			clearTimeout(urlTimer);
			urlTimer = setTimeout(writeUrl, 300);
		});

		for (const control of [setSelect, languageSelect, regionSelect, sortSelect]) {
			control.addEventListener('change', change);
		}

		// Uma coleção em destaque, nesta página, só filtra a grade, e leva os
		// outros filtros embora, para a lista não ficar vazia sob uma faixa que
		// anuncia as cartas dela.
		const openSet = (name) => {
			search.value = '';
			languageSelect.value = '';
			regionSelect.value = '';
			setSelect.value = name;
			change();
			count.scrollIntoView({behavior: 'smooth', block: 'start'});
		};
		const picks = featuredCards(groups, featured);
		const filters = el('div', {class: 'card-filters has-region', id: 'buscar'}, search, setSelect, languageSelect, regionSelect, sortSelect);

		// No celular, os kits e os destaques deixam a busca várias telas para
		// baixo: o botão no alto da página (build.py) leva até ela.
		const jump = document.querySelector('.search-jump');

		if (jump) {
			jump.hidden = false;
			jump.onclick = (event) => {
				event.preventDefault();
				search.focus({preventScroll: true});
				filters.scrollIntoView({block: 'start'});
			};
		}

		root.replaceChildren(
			picks.length ? featuredBand(picks.map((pick) => pickTile(pick, {onOpen: openSet})), 'Em destaque') : '',
			picks.length ? el('h2', {class: 'featured-title'}, 'Todas as cartas') : '',
			filters, notice, count, grid, el('div', {class: 'card-more-box'}, more)
		);
		draw();

		// A rolagem de quem volta de uma carta: o navegador não a devolve
		// sozinho porque a lista chega depois da página.
		const savedY = Number(window.history.state && window.history.state.y) || 0;

		if (savedY && regionState !== 'loading') {
			requestAnimationFrame(() => window.scrollTo(0, savedY));
		}

		if ('scrollRestoration' in window.history) {
			window.history.scrollRestoration = 'manual';
		}

		window.addEventListener('pagehide', () => keepHistory({shown, y: window.scrollY}));

		// Com as regiões lidas: o filtro oferece só as regiões que têm carta
		// à venda, com quantas são, a busca também acha "kanto", e
		// avulsas.html?regiao=kanto abre já filtrada.
		addRegions(groups).then((answered) => {
			if (!regionSelect.isConnected) {
				return;
			}

			const counts = new Map();

			for (const group of groups) {
				for (const id of group.regions || []) {
					counts.set(id, (counts.get(id) || 0) + 1);
				}
			}

			regionSelect.removeAttribute('aria-busy');

			if (!answered || !counts.size) {
				regionSelect.hidden = true;
				filters.classList.remove('has-region');

				if (wantedRegion) {
					notice.textContent = 'Não foi possível carregar as regiões agora, então a lista mostra todas as cartas.';
					regionState = 'failed';
					draw();
				}

				return;
			}

			for (const group of groups) {
				const names = (group.regions || []).map((id) => REGIONS.find((region) => region.id === id).name);

				if (names.length) {
					group.search = `${group.search} ${fold(names.join(' '))}`;
				}
			}

			regionSelect.append(...REGIONS.filter((region) => counts.has(region.id)).map((region) => el('option', {value: region.id}, `${region.name} (${counts.get(region.id)})`)));

			if (wantedRegion && counts.has(wantedRegion)) {
				regionSelect.value = wantedRegion;
			}
			else if (wantedRegion) {
				notice.textContent = 'Não há cartas dessa região à venda agora, então a lista mostra todas as cartas.';
			}

			regionSelect.disabled = false;
			regionState = 'ready';
			draw();

			if (savedY) {
				requestAnimationFrame(() => window.scrollTo(0, savedY));
			}
		});
	}

	// -------------------------------------------------------- one card

	function one(root, groups) {
		const params = new URLSearchParams(window.location.search);
		const same = groups.filter((one) => one.cardId === params.get('c') && one.language === (params.get('l') || ''));
		// O acabamento do endereço; um endereço sem ele (de antes dos
		// acabamentos separados) abre o Normal simples, ou o primeiro.
		const wanted = params.get('a');
		const group = wanted !== null
			? same.find((one) => (one.finish || '').toLowerCase() === wanted.toLowerCase())
			: same.find((one) => plainFinish(one.finish)) || same[0];

		if (!group) {
			// O que ainda serve a quem abriu o link: a mesma carta em outro
			// idioma ou acabamento e, sem nenhuma, cartas da mesma coleção.
			const versions = groups.filter((one) => one.cardId === params.get('c'));
			const setId = setIdOf(params.get('c') || '');
			const near = versions.length ? versions : groups.filter((one) => setId && setIdOf(one.cardId) === setId).sort((a, b) => b.price - a.price).slice(0, 4);

			root.replaceChildren(
				message(versions.length ? `${versions[0].name}: esta versão da carta não está mais à venda.` : 'Esta carta não está mais à venda.'),
				near.length ? el('h2', {class: 'featured-title'}, versions.length ? 'Outras versões à venda' : 'Da mesma coleção') : '',
				near.length ? el('div', {class: 'products cards-grid card-near'}, near.map(tile)) : '',
				el('a', {class: 'btn btn-navy', href: 'avulsas.html'}, 'Ver as cartas à venda')
			);
			document.title = 'Carta indisponível | HOTARU';
			describePage(null);

			return;
		}

		document.title = `${fullName(group)} | Cartas | HOTARU`;
		setCrumb(group.name);
		describePage({
			description: [setLine(group), languageName(group.language), [...group.conditions].join(', ')].filter(Boolean).join(' · '),
			image: pictureUrl(group.imagePath),
			name: fullName(group),
			path: cardHref(group),
			price: group.price,
		});

		// A ficha separa as etiquetas: o brilho no Acabamento, e as marcas
		// em linhas próprias, cada uma com o seu "?".
		const info = readFinish(group.finish, group.cardId, group.rarity);
		const badges = badgesOf(info);
		const shine = badges.find((badge) => badge.shine);
		const listed = (list) => (list.length ? list.flatMap((badge, i) => [i ? ', ' : null, badge.text || badge.label, badgeHelp(badge)]) : null);
		const facts = [
			['Coleção', setLabel(group.setName)],
			['Número', group.number],
			['Idioma', languageName(group.language)],
			['Raridade', group.rarity ? [group.rarity, badgeHelp(badges.find((badge) => badge.help === 'promo') || rarityBadge(group.rarity))] : null],
			['Estado', group.conditions.size ? [...group.conditions].flatMap((value, i) => [i ? ', ' : null, textWithHelp(conditionPart(value))]) : null],
			['Acabamento', group.finish ? [shine ? shine.label : 'Normal', badgeHelp(shine)] : null],
			['Edição', listed(badges.filter((badge) => info.editions.includes(badge.label)))],
			['Stamp', listed(info.stamps.map((name) => ({...badges.find((badge) => badge.label === stampLabel(name)), text: name})))],
			['Tamanho', info.jumbo ? 'Jumbo' : null],
			['Disponível', available(group.copies.length)],
		].filter(([, value]) => value);

		const factList = el('dl', {class: 'card-facts'}, facts.map(([label, value]) => [el('dt', null, label), el('dd', null, value)]));

		root.replaceChildren(el('div', {class: 'card-detail'},
			shot(group, {link: false}),
			el('div', {class: 'card-info'},
				el('p', {class: 'eyebrow'}, ['Carta avulsa', languageName(group.language)].filter(Boolean).join(' · ')),
				el('h1', null, group.name),
				el('p', {class: 'card-price'}, brl(group.price)),
				buyBox(group),
				shareButton(cardPreview(group), fullName(group)),
				otherFinishes(group, same),
				factList,
				el('p', {class: 'card-how'}, 'O carrinho não reserva a carta: vale quem fechar o pedido primeiro. ', el('a', {href: 'pedido.html'}, 'Como funciona'), '.'),
				el('p', {class: 'card-how'}, 'Dúvidas? ', el('a', {href: mailto(group)}, `Escreva para ${EMAIL}`), '.'),
				el('a', {class: 'card-back', href: 'avulsas.html'}, '← Todas as cartas')
			)
		));
		addArtist(group, factList);
	}

	// Os outros acabamentos da mesma carta e idioma à venda, cada um com o
	// seu preço e link.
	function otherFinishes(group, same) {
		const others = same.filter((one) => one !== group);

		if (!others.length) {
			return null;
		}

		return el('div', {class: 'other-finishes'},
			el('p', {class: 'other-finishes-title'}, 'Também à venda'),
			el('ul', null, others.map((one) => el('li', null,
				// O brilho e a edição de cada um; o stamp é da coleção, igual em
				// todos.
				...withFinishHelp([], finishWords(one.finish, one.cardId, {normal: true}).filter((badge) => !/^Stamp /.test(badge.label))).map((node, i) => (i === 0 ? el('a', {href: cardHref(one)}, node) : node)),
				` · ${brl(one.price)} · ${available(one.copies.length)}`
			)))
		);
	}

	// O que a linha de compra diz quando tudo dela já está no carrinho, com o
	// botão para seguir.
	const inCartLine = (text) => el('div', {class: 'buy-all-in'}, el('p', null, text), el('a', {class: 'btn btn-navy', href: 'pedido.html'}, 'Ir para o carrinho'));

	// Adicionar ao carrinho: uma linha por estado, acabamento e preço, com
	// quantas cópias ainda não estão no carrinho.
	function buyBox(group) {
		const box = el('div', {class: 'buy-box'});
		// Um só aviso para a caixa, que sobrevive a cada redesenho das linhas.
		const status = el('p', {'aria-live': 'polite', class: 'buy-status', role: 'status'});

		function draw() {
			const inCart = cartIds();
			const variants = new Map();

			for (const row of group.copies) {
				const key = [row.condition || '', row.finish || '', row.price_brl].join('|');

				if (!variants.has(key)) {
					variants.set(key, {free: [], row, total: 0});
				}

				const variant = variants.get(key);

				variant.total++;

				if (!inCart.has(row.id)) {
					variant.free.push(row);
				}
			}

			const single = variants.size === 1;
			const capped = cartFull();
			const lines = [...variants.values()].map(({free, row, total}) => {
				// O brilho e a edição da cópia; o stamp é da coleção, e fica na
				// ficha.
				const words = row.finish ? finishWords(finishName(row.finish), group.cardId).filter((badge) => !/^Stamp /.test(badge.label)) : [];
				const state = conditionPart(row.condition);
				const label = [row.condition, ...words.map((badge) => badge.label)].filter(Boolean).join(' · ') || 'Cópia';
				const qty = el('select', {'aria-label': `Quantidade, ${label}`, class: 'buy-qty'},
					free.map((_, i) => el('option', {value: String(i + 1)}, String(i + 1))));
				const button = el('button', {class: 'btn btn-gold buy-add', disabled: capped, onclick: async () => {
					const n = Number(qty.value) || 1;
					const cart = readCart();

					if (cardCount(cart) + n > MAX_ORDER) {
						status.textContent = `Um pedido leva até ${MAX_ORDER} itens.`;

						return;
					}

					// Confere se as cópias ainda estão à venda antes de pôr no
					// carrinho (a página pode estar aberta há tempo).
					button.disabled = true;

					const live = new Set(await liveOnly(free.map((one) => one.id)));
					const take = free.filter((one) => live.has(one.id)).slice(0, n);

					if (take.length < n) {
						toast(take.length ? 'Algumas cópias acabaram de ser reservadas por outra pessoa.' : 'Essa carta acabou de ser reservada por outra pessoa.');
						refreshNow();
					}

					if (!take.length) {
						draw();

						return;
					}

					writeCart([...readCart(), ...take.map(cartItem)]);
					draw();
					// Quando não sobra cópia, o "Ir para o carrinho" da própria
					// linha já leva adiante.
					status.replaceChildren(take.length === 1 ? 'Adicionada ao carrinho.' : `${take.length} adicionadas ao carrinho.`, ...(free.length > take.length ? [' ', el('a', {href: 'pedido.html'}, 'Ver o carrinho')] : []));
				}, type: 'button'}, capped ? `Limite de ${MAX_ORDER} itens` : 'Adicionar ao carrinho');
				const inside = total - free.length;

				return el('div', {class: 'buy-line'},
					el('p', {class: 'buy-label'},
						typeof state === 'object' && state
							? [el('strong', null, state.label), badgeHelp(state), words.length ? [' · ', el('strong', null, words.map((badge) => badge.label).join(' · '))] : null]
							: el('strong', null, label),
						words.map(badgeHelp), single ? ` · ${available(total)}` : ` · ${brl(row.price_brl)} · ${available(total)}`),
					free.length
						? el('div', {class: 'buy-actions'}, free.length > 1 ? qty : null, button)
						: inCartLine(total === 1 ? 'Esta carta está no seu carrinho.' : `As ${total} cópias estão no seu carrinho.`),
					inside && free.length ? el('p', {class: 'buy-in'}, inside === 1 ? '1 já está no seu carrinho.' : `${inside} já estão no seu carrinho.`) : null
				);
			});
			box.replaceChildren(...lines, status);
		}

		draw();
		onCart(box, draw);

		return box;
	}

	// O artista da carta, do TCGdex: no idioma da cópia, depois em inglês.
	// Null quando o TCGdex não responde ou não sabe.
	async function readArtist(group) {
		const own = group.catalog === 'international' ? (WESTERN.has(group.language) ? group.language : 'en') : group.catalog;
		const langs = [...new Set([own, group.catalog === 'international' ? 'en' : own])];

		for (const lang of langs) {
			try {
				const response = await fetch(`${TCGDEX}/${lang}/cards/${encodeURIComponent(group.cardId)}`, {signal: timeoutSignal(TCGDEX_TIMEOUT_MS)});

				if (response.ok) {
					const card = await response.json();
					const name = card && typeof card.illustrator === 'string' ? card.illustrator.trim() : '';

					if (name) {
						return name;
					}
				}
			}
			catch {
				// Sem rede ou TCGdex fora do ar: tenta o próximo, depois desiste.
			}
		}

		return null;
	}

	// Põe a linha Artista depois de Raridade (ou depois de Idioma, para uma
	// carta sem raridade), quando o TCGdex responde.
	async function addArtist(group, list) {
		const name = await readArtist(group);

		if (!name || !list.isConnected) {
			return;
		}

		const terms = [...list.querySelectorAll('dt')];
		const after = terms.find((term) => term.textContent === 'Raridade') || terms.find((term) => term.textContent === 'Idioma');
		const pair = [el('dt', null, 'Artista'), el('dd', {class: 'card-artist'}, name)];

		if (after) {
			after.nextElementSibling.after(...pair);
		}
		else {
			list.append(...pair);
		}
	}

	// ----------------------------------------------------------- start

	// ----------------------------------------------------------- order

	const when = (iso) => new Date(iso).toLocaleString('pt-BR', {day: '2-digit', hour: '2-digit', minute: '2-digit', month: '2-digit', timeZone: 'America/Recife'});

	const NOTICES = {
		gone: ['Não está mais disponível.', 'Esta carta foi vendida ou saiu do catálogo.'],
		reserved: ['Temporariamente indisponível.', 'Outra pessoa fechou um pedido com esta carta. Se a compra não for concluída, ela volta ao catálogo.'],
	};
	const KIT_NOTICES = {
		gone: ['Kit indisponível.', 'Uma carta do kit foi vendida, ou o kit saiu do catálogo.'],
		reserved: ['Kit temporariamente indisponível.', 'Outra pessoa fechou um pedido com uma carta do kit. Se a compra não for concluída, o kit volta ao catálogo.'],
	};

	// Meus pedidos: os pedidos feitos neste navegador, mais novos primeiro,
	// cada um pelo seu código secreto.
	const ORDERS_KEY = 'hotaru.orders';

	function readOrders() {
		try {
			const value = JSON.parse(localStorage.getItem(ORDERS_KEY) || '[]');

			return Array.isArray(value) ? value.filter((one) => one && typeof one.token === 'string' && TOKEN_PATTERN.test(one.token)) : [];
		}
		catch {
			return [];
		}
	}

	// O código secreto de um pedido é um UUID (revisão L1): só esse formato
	// entra em Meus pedidos, e um código guardado fora dele é ignorado.
	const TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

	function rememberOrder(token) {
		if (!TOKEN_PATTERN.test(String(token || ''))) {
			return;
		}

		try {
			const kept = readOrders().filter((one) => one.token !== token);

			localStorage.setItem(ORDERS_KEY, JSON.stringify([{at: new Date().toISOString(), token}, ...kept].slice(0, 50)));
		}
		catch {
			// Sem armazenamento: o link privado ainda abre o pedido.
		}

		drawCartCount();
	}

	function readLastOrder() {
		try {
			const value = JSON.parse(localStorage.getItem(LAST_ORDER_KEY) || 'null');

			return value && value.code ? value : null;
		}
		catch {
			return null;
		}
	}

	function keepLastOrder(order) {
		try {
			localStorage.setItem(LAST_ORDER_KEY, JSON.stringify(order));
		}
		catch {
			// Sem armazenamento: o Pix fica só nesta página.
		}
	}

	// Envia o comprovante para o bucket privado, sob o código secreto do
	// pedido, e o registra no pedido. Lança um erro com a mensagem a mostrar.
	const RECEIPT_CLOSED = `Este pedido não aceita mais comprovantes. Se você já pagou, mande o comprovante para ${EMAIL} com o código do pedido.`;

	async function sendReceipt(order, file) {
		// Alguns celulares entregam a foto ou o PDF sem dizer o tipo: a
		// extensão do arquivo diz.
		const type = file.type || RECEIPT_BY_EXT[(/\.([a-z0-9]+)$/i.exec(file.name || '') || ['', ''])[1].toLowerCase()] || '';
		const ext = RECEIPT_TYPES[type];

		if (!ext) {
			throw new Error('Envie uma foto (JPG, PNG, WEBP ou HEIC) ou um PDF.');
		}

		if (file.size > RECEIPT_MAX) {
			throw new Error('O arquivo passa de 5 MB. Envie uma captura de tela do comprovante.');
		}

		const random = Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => n.toString(16).padStart(2, '0')).join('');
		const path = `${order.receiptToken}/${random}.${ext}`;
		const upload = await fetch(`${SUPABASE_URL}/storage/v1/object/store-receipts/${path}`, {
			body: file,
			headers: {apikey: SUPABASE_KEY, 'Content-Type': type, 'x-upsert': 'false'},
			method: 'POST',
		}).catch(() => null);

		// 403: o armazenamento recusou o arquivo, porque o pedido já não espera
		// pagamento ou já recebeu três arquivos (revisão L2).
		if (upload && upload.status === 403) {
			throw new Error(RECEIPT_CLOSED);
		}

		if (!upload || !upload.ok) {
			throw new Error('O comprovante não foi enviado. Confira a conexão e tente de novo, ou mande para ' + EMAIL + '.');
		}

		try {
			await rpc('attach_receipt', {path, token: order.receiptToken});
		}
		catch (err) {
			const message = String((err && err.message) || '').trim();

			if (message === 'This receipt cannot be attached.' || message === 'The file has not arrived.') {
				throw new Error(RECEIPT_CLOSED);
			}

			throw err.network ? new Error('O comprovante não foi registrado. Confira a conexão e tente de novo, ou mande para ' + EMAIL + '.') : err;
		}
	}

	// Já pagou? Envie o comprovante: só enquanto o pedido espera pagamento.
	function receiptBox(order) {
		const status = el('p', {'aria-live': 'polite', class: 'receipt-status'});

		if (order.receiptSent) {
			return el('div', {class: 'receipt'}, el('p', {class: 'receipt-done'}, 'Comprovante enviado. O Eric confere o pagamento e fala com você.'));
		}

		if (!order.receiptToken) {
			return null;
		}

		const input = el('input', {accept: 'image/jpeg,image/png,image/webp,image/heic,application/pdf', class: 'receipt-file', id: 'receipt-file', type: 'file'});
		const button = el('button', {class: 'btn btn-navy', type: 'button'}, 'Enviar comprovante');
		const box = el('div', {class: 'receipt'},
			el('h3', null, 'Já pagou? Envie o comprovante'),
			el('p', null, 'Uma foto ou captura de tela do comprovante do Pix ajuda o Eric a conferir o pagamento. Só o Eric vê.'),
			el('label', {class: 'receipt-label', for: 'receipt-file'}, 'Comprovante'),
			input,
			button,
			status
		);

		button.addEventListener('click', async () => {
			const file = input.files && input.files[0];

			if (!file) {
				status.textContent = 'Escolha o arquivo do comprovante.';
				input.focus();

				return;
			}

			button.disabled = true;
			status.textContent = 'Enviando…';

			try {
				await sendReceipt(order, file);

				const kept = readLastOrder();

				if (kept && kept.code === order.code) {
					keepLastOrder({...kept, receiptSent: true});
				}

				box.replaceWith(receiptBox({...order, receiptSent: true}));
			}
			catch (err) {
				button.disabled = false;
				status.textContent = err.message || 'O comprovante não foi enviado. Tente de novo.';
			}
		});

		return box;
	}

	// O Pix de um pedido aberto: o QR Code, o copia e cola e o botão de
	// copiar. Os IDs levam o código do pedido, porque Meus pedidos pode
	// mostrar mais de um.
	function pixBlock(order) {
		const Pix = window.HotaruPix;
		let code = null;

		try {
			code = Pix ? Pix.brCode({amount: order.total, description: `Pedido ${order.code}`, txid: Pix.txidFor(order.code)}) : null;
		}
		catch {
			// Um total que não é um valor de verdade: cai na mensagem abaixo.
		}

		if (!code) {
			return message('Não foi possível montar o código Pix. Escreva para ' + EMAIL + ' com o número do pedido.');
		}

		const id = `pix-code-${order.code}`;
		const copyStatus = el('span', {'aria-live': 'polite', class: 'pix-copied'});
		const qr = el('div', {'aria-label': `QR Code do Pix de ${brl(order.total)}`, class: 'pix-qr', role: 'img'});
		const text = el('textarea', {class: 'pix-code', id, readonly: true, rows: 3}, code);

		if (window.qrcode) {
			const made = window.qrcode(0, 'M');

			made.addData(code);
			made.make();
			// Um SVG feito pela biblioteca a partir do código acima, que só
			// tem caracteres que este script mesmo escreveu.
			qr.innerHTML = made.createSvgTag({margin: 2, scalable: true});
		}

		return el('div', {class: 'pix'},
			qr,
			el('label', {class: 'pix-label', for: id}, 'Pix copia e cola'),
			text,
			el('div', {class: 'pix-actions'},
				el('button', {class: 'btn btn-gold', onclick: () => copy(code, text, copyStatus), type: 'button'}, 'Copiar código Pix'),
				copyStatus
			),
			el('p', {class: 'pix-who'}, `Quem recebe: ${Pix.RECEIVER.name}. No app do banco aparece o nome completo do Eric.`)
		);
	}

	async function copy(value, field, status) {
		try {
			await navigator.clipboard.writeText(value);
			status.textContent = 'Copiado!';
		}
		catch {
			field.select();
			status.textContent = 'Selecionado: copie com o menu do celular.';
		}
	}

	// O link privado de um pedido: abre o pedido em qualquer aparelho.
	const orderLink = (token) => new URL(`meus-pedidos.html?p=${encodeURIComponent(token)}`, window.location.href).href;

	function linkBlock(order) {
		if (!order.receiptToken) {
			return null;
		}

		const link = orderLink(order.receiptToken);
		const id = `order-link-${order.code}`;
		const status = el('span', {'aria-live': 'polite', class: 'pix-copied'});
		const field = el('input', {class: 'order-link-field', id, readonly: true, type: 'text', value: link});

		return el('div', {class: 'order-link'},
			el('label', {for: id}, 'Link privado deste pedido'),
			el('p', null, 'Guarde o link (ou mande para você mesmo) para ver o pedido em outro aparelho. Quem tem o link vê o pedido.'),
			field,
			el('div', {class: 'pix-actions'},
				el('button', {class: 'btn btn-navy', onclick: () => copy(link, field, status), type: 'button'}, 'Copiar link'),
				status
			)
		);
	}

	const itemText = (item) => (item.kind === 'kit' ? `Kit ${item.name} (${kitCount(item.items)}: ${item.items.map((one) => one.name).join(', ')}) · ${brl(item.price)}` : singleText(item));

	const singleText = (item) => `${item.name} (${[setLabel(item.setName), item.number ? `nº ${item.number}` : null, languageName(item.language)].filter(Boolean).join(', ')}) · ${brl(item.price)}`;

	// A linha da entrega de um pedido com endereço, ou null na retirada.
	const deliveryText = (order) => (order.delivery === 'address' ? `Entrega no seu endereço: ${order.deliveryFee > 0 ? brl(order.deliveryFee) : 'grátis'}, já no total.` : null);

	// O que acontece depois do Pix: na retirada, o Eric combina a entrega pelo
	// telefone; num pedido com endereço, as cartas vão para o endereço e a
	// loja avisa antes de sair.
	const afterPayText = (order) =>
		(order.delivery === 'address'
			? 'Depois de pagar, é só aguardar: o Eric confere o pagamento. As cartas vão ser entregues no endereço que você informou. Antes de sair para a entrega, a gente avisa você pelo telefone que você deixou.'
			: 'Depois de pagar, é só aguardar: o Eric confere o pagamento e combina a entrega com você pelo telefone que você deixou.') + ' Sem pagamento até o prazo, o pedido é cancelado e as cartas voltam para o catálogo.';

	// Na última hora do prazo, sem comprovante enviado, um aviso acima do
	// Pix: um Pix pago no último minuto sem comprovante pode vencer antes de
	// o Eric ver.
	function lastHourNote(order) {
		const left = Date.parse(order.reservedUntil) - Date.now();

		return !order.receiptSent && left > 0 && left <= 3600e3 ? el('p', {class: 'pix-hurry'}, 'Faltam menos de 1 hora: pague e envie o comprovante agora para garantir as cartas.') : null;
	}

	// O pedido fechado: o código, o total, o prazo e o Pix.
	function confirmation(order) {
		return el('div', {class: 'order-done'},
			el('p', {class: 'eyebrow'}, 'Pedido recebido'),
			el('h2', null, `Pedido ${order.code}`),
			el('p', {class: 'order-total'}, `Total: ${brl(order.total)}`),
			deliveryText(order) ? el('p', {class: 'order-delivery'}, deliveryText(order)) : null,
			Number.isFinite(order.expected) && Math.abs(order.total - order.expected) > 0.004 ? el('p', {class: 'cart-changed'}, `O total ficou em ${brl(order.total)}, e não em ${brl(order.expected)} como no carrinho: um preço mudou antes de o pedido fechar.`) : null,
			el('p', null, `Pague com Pix até ${when(order.reservedUntil)}. Até lá, as cartas ficam reservadas para você.`),
			lastHourNote(order),
			pixBlock(order),
			receiptBox(order),
			el('p', {class: 'order-after'}, afterPayText(order)),
			el('ul', {class: 'order-items'}, (order.items || []).map((item) => el('li', null, itemText(item)))),
			linkBlock(order),
			el('div', {class: 'order-next'},
				el('a', {class: 'btn btn-navy', href: 'avulsas.html'}, 'Continuar vendo as cartas'),
				el('a', {class: 'order-mine', href: 'meus-pedidos.html'}, 'Meus pedidos')
			)
		);
	}

	// O estado de cada linha do carrinho: o de cada carta avulsa
	// (listing_status), e o de um kit: disponível enquanto store_bundles o
	// mostra, senão reservado ou indisponível conforme as cartas dele. Um kit
	// à venda com outro preço ou outras cópias (o Eric trocou uma cópia
	// vendida) fica como está agora, e uma avulsa que passou a vir nele sai
	// do carrinho.
	//
	// Junto do estado vêm o preço de agora e a reposição (revisão de
	// engenharia de 2026-11-27, M1 e M2). O preço que o pedido cobra é o de
	// quando ele fecha, e o carrinho guardava o de quando a carta entrou: o
	// catálogo público (store_catalog, store_sealed) traz o de agora, sem
	// mudar nada no banco. E uma cópia que outra pessoa levou não é o fim da
	// carta: se há outra igual (mesma carta, idioma e acabamento; mesmo
	// produto), ela é oferecida no lugar. Sem resposta do catálogo, o carrinho
	// só perde isso.
	const isSingle = (item) => item.kind !== 'kit' && item.kind !== 'sealed';

	// Outra cópia igual à de uma linha que saiu de venda, ou null.
	function findSwap(item, rows, products, taken) {
		if (item.kind === 'sealed') {
			const product = (products || []).find((one) => one.id === item.productId);
			const unit = product && product.units.find((id) => !taken.has(id));

			return unit ? sealedItem(product, unit) : null;
		}

		const same = (rows || [])
			.filter((row) => isCardRow(row) && row.card_id === item.cardId && (row.language || '') === item.language && (row.finish ? finishName(row.finish) : null) === (item.finish || null) && !taken.has(row.id))
			.sort((a, b) => Number(Boolean(a.in_kit)) - Number(Boolean(b.in_kit)) || Number(a.price_brl) - Number(b.price_brl));

		return same[0] ? cartItem(same[0]) : null;
	}

	async function cartStatuses(cart) {
		const ids = [...cartIds(cart)];
		const hasKits = cart.some((item) => item.kind === 'kit');
		const [raw, kits, rows, products] = await Promise.all([
			rpc('listing_status', {ids}),
			hasKits ? readKits() : [],
			cart.some(isSingle) ? readCatalog().catch(() => null) : null,
			cart.some((item) => item.kind === 'sealed') ? readSealed().catch(() => null) : null,
		]);
		const states = raw || {};
		const live = new Map(kits.map((kit) => [kit.id, kit]));
		const liveRows = new Map((rows || []).map((row) => [row.id, row]));
		const liveProducts = new Map((products || []).map((product) => [product.id, product]));
		const out = {};
		const prices = {};
		let changed = false;
		let next = cart.map((item) => {
			if (item.kind !== 'kit') {
				out[item.id] = states[item.id];

				const row = isSingle(item) ? liveRows.get(item.id) : null;
				const product = item.kind === 'sealed' && out[item.id] === 'available' ? liveProducts.get(item.productId) : null;
				const price = row ? Number(row.price_brl) : product ? product.price : null;

				if (price !== null && Number.isFinite(price) && price !== item.price) {
					prices[item.id] = {from: item.price, to: price};
					changed = true;

					return {...item, price};
				}

				return item;
			}

			const kit = live.get(item.id);

			if (kit) {
				const fresh = kitItem(kit);

				out[item.id] = 'available';

				if (fresh.price !== item.price || fresh.ids.join() !== (item.ids || []).join()) {
					if (fresh.price !== item.price) {
						prices[item.id] = {from: item.price, to: fresh.price};
					}

					changed = true;

					return fresh;
				}

				return item;
			}

			const mine = (item.ids || []).map((id) => states[id]);

			out[item.id] = mine.includes('reserved') && !mine.includes('gone') ? 'reserved' : 'gone';

			return item;
		});

		if (changed) {
			const inKits = new Set(next.filter((item) => item.kind === 'kit').flatMap((item) => item.ids));

			next = next.filter((item) => item.kind === 'kit' || !inKits.has(item.id));
			writeCart(next);
		}

		const taken = cartIds(next);
		const offers = {};

		for (const item of next) {
			if (item.kind === 'kit' || out[item.id] === 'available') {
				continue;
			}

			const swap = findSwap(item, rows, products, taken);

			if (swap) {
				offers[item.id] = swap;
				taken.add(swap.id);
			}
		}

		return {offers, prices, statuses: out};
	}

	// O texto de um erro do banco ao fechar o pedido. O place_order responde
	// em inglês (supabase/store-bundles.sql, store-order-limits); o comprador
	// lê português. Um texto que não está aqui aparece como veio.
	const ORDER_ERRORS = {
		'A card is in the order twice.': 'Há uma carta repetida no pedido. Tire a repetida do carrinho e feche de novo.',
		'Choose hand-off or delivery.': 'Escolha entre retirar em mãos e receber no seu endereço.',
		'An order holds 1 to 20 cards.': 'Um pedido leva de 1 a 20 itens.',
		'An order holds up to 10 kits.': 'Um pedido leva até 10 kits.',
		'The complement holds up to 80 characters.': 'O complemento leva até 80 caracteres.',
		'The note holds up to 500 characters.': 'A observação leva até 500 caracteres.',
		'The reference point holds up to 120 characters.': 'O ponto de referência leva até 120 caracteres.',
		'The shop is holding too many unpaid orders right now. Try again later.': 'A loja está com muitos pedidos esperando pagamento agora. Tente de novo mais tarde.',
		'This connection already has orders waiting for payment. Pay one of them first.': `Já há muitos pedidos esperando o Pix nesta conexão. Quem usa o mesmo Wi-Fi conta junto: se nenhum é seu, desligue o Wi-Fi, use os dados do celular e tente de novo, ou escreva para ${EMAIL}.`,
		'This connection is holding too many cards in unpaid orders. Pay one of them first.': `Já há itens demais reservados em pedidos desta conexão. Quem usa o mesmo Wi-Fi conta junto: se nenhum é seu, desligue o Wi-Fi, use os dados do celular e tente de novo, ou escreva para ${EMAIL}.`,
		'This phone already has orders waiting for payment. Pay one of them first.': 'Este telefone já tem um pedido esperando o Pix. Pague esse pedido antes de fazer outro.',
		'Type a name of up to 80 characters.': 'Escreva um nome de até 80 caracteres.',
		'Type a phone number of up to 40 characters.': 'Escreva um WhatsApp ou telefone de até 40 caracteres.',
		'Type the house number of up to 20 characters.': 'Escreva o número da casa ou do prédio, com até 20 caracteres.',
		'Type the street of up to 120 characters.': 'Escreva a rua, com até 120 caracteres.',
		'We do not deliver to this bairro yet.': 'Ainda não entregamos nesse bairro. Escolha outro bairro ou a retirada em mãos.',
	};

	// O que o formulário mostra quando o pedido não fecha: o texto do banco em
	// português, ou como veio; e, quando a resposta nem chegou, o aviso de que
	// o pedido pode ter sido registrado (o banco guarda o pedido antes de
	// responder, e o comprador não teria como saber).
	function orderErrorText(err) {
		if (err && err.network) {
			return `Não foi possível confirmar o pedido porque a conexão caiu. Toque em Fechar pedido de novo: se ele já tinha sido registrado, aparece o mesmo pedido, sem reservar as cartas outra vez. Se algo parecer errado, escreva para ${EMAIL} com o seu nome.`;
		}

		const message = String((err && err.message) || '').trim();

		return `O pedido não foi fechado. ${ORDER_ERRORS[message] || message || 'Tente de novo em instantes.'}`;
	}

	// A tentativa de fechar o pedido (revisão M3): um request_id por carrinho,
	// guardado até o pedido fechar ou o carrinho mudar. Se a resposta se
	// perde e o comprador toca de novo, o place_order reconhece o mesmo
	// request_id e devolve o pedido que já fez, em vez de "reservada por
	// outra pessoa" ou um segundo pedido.
	const ATTEMPT_KEY = 'hotaru.orderAttempt';

	function newRequestId() {
		if (window.crypto && typeof window.crypto.randomUUID === 'function') {
			return window.crypto.randomUUID();
		}

		const bytes = window.crypto.getRandomValues(new Uint8Array(16));

		bytes[6] = (bytes[6] & 0x0f) | 0x40;
		bytes[8] = (bytes[8] & 0x3f) | 0x80;

		const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

		return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
	}

	// Uma tentativa vale 48 horas, o prazo de um pedido: depois disso o
	// pedido que ela possa ter feito já venceu (revisão H1). A chave é só o
	// carrinho: o place_order devolve um pedido existente antes de conferir
	// a entrega, então trocar a entrega não precisa de outra tentativa
	// (revisão M1). Uma tentativa cuja resposta se perdeu guarda as cartas
	// em lost, e assim sobrevive a recarregar a página.
	const ATTEMPT_MAX_MS = 48 * 60 * 60 * 1000;

	function readAttempt() {
		try {
			const saved = JSON.parse(localStorage.getItem(ATTEMPT_KEY) || 'null');
			const at = saved ? Date.parse(saved.at) : NaN;

			if (saved && typeof saved.id === 'string' && Number.isFinite(at) && Date.now() - at < ATTEMPT_MAX_MS) {
				return saved;
			}

			if (saved) {
				localStorage.removeItem(ATTEMPT_KEY);
			}
		}
		catch {
			// Sem armazenamento, ou mexido à mão: começa outra tentativa.
		}

		return null;
	}

	function writeAttempt(attempt) {
		try {
			localStorage.setItem(ATTEMPT_KEY, JSON.stringify(attempt));
		}
		catch {
			// Sem armazenamento: a tentativa vale só nesta página.
		}
	}

	let memoryAttempt = null;

	// As cartas de uma tentativa cuja resposta se perdeu, ou nenhuma.
	function lostAttemptIds() {
		const saved = readAttempt() || memoryAttempt;

		return saved && Array.isArray(saved.lost) ? new Set(saved.lost.map(String)) : new Set();
	}

	function orderAttempt(items) {
		const cart = items.map((item) => `${item.kind === 'kit' ? 'kit' : 'card'}:${item.id}`).sort().join(',');
		const saved = readAttempt() || memoryAttempt;

		// Uma resposta perdida: o mesmo request_id primeiro, mesmo que o
		// carrinho ou a entrega tenham mudado, para recuperar o pedido.
		if (saved && (Array.isArray(saved.lost) || saved.cart === cart)) {
			return saved.id;
		}

		memoryAttempt = {at: new Date().toISOString(), cart, id: newRequestId()};
		writeAttempt(memoryAttempt);

		return memoryAttempt.id;
	}

	// Guarda também as cartas inteiras e o método de entrega da primeira
	// tentativa perdida: se o novo toque recupera esse pedido, a tela de
	// pedido feito mostra o pedido original, não o carrinho de agora.
	function markAttemptLost(items, id, method) {
		const saved = readAttempt() || memoryAttempt || {at: new Date().toISOString(), cart: '', id};
		const lost = new Set([...(Array.isArray(saved.lost) ? saved.lost : []), ...items.map((item) => item.id)]);
		const first = Array.isArray(saved.lostItems) ? {lostDelivery: saved.lostDelivery, lostItems: saved.lostItems} : {lostDelivery: method, lostItems: items};

		memoryAttempt = {...saved, ...first, id, lost: [...lost]};
		writeAttempt(memoryAttempt);
	}

	// O pedido que o servidor guarda sob esse código secreto (order_status),
	// ou null quando a leitura falha.
	async function readHeldOrder(token) {
		if (!TOKEN_PATTERN.test(String(token || ''))) {
			return null;
		}

		try {
			const rows = await rpc('order_status', {tokens: [token]});
			const row = Array.isArray(rows) ? rows.find((one) => one && one.token === token) : null;

			return row && Array.isArray(row.items) && row.items.length ? row : null;
		}
		catch {
			return null;
		}
	}

	// A tentativa perdida com esse request_id, ou nada.
	function lostAttempt(id) {
		const saved = readAttempt() || memoryAttempt;

		return saved && saved.id === id && Array.isArray(saved.lostItems) ? saved : null;
	}

	function clearAttemptLost() {
		const saved = readAttempt() || memoryAttempt;

		if (saved && saved.lost) {
			const {lost, lostDelivery, lostItems, ...rest} = saved;

			memoryAttempt = rest;
			writeAttempt(rest);
		}
	}

	function endOrderAttempt() {
		memoryAttempt = null;

		try {
			localStorage.removeItem(ATTEMPT_KEY);
		}
		catch {
			// Nada guardado.
		}
	}

	// Fecha o pedido com o request_id. Um banco que ainda não tem a versão
	// com request_id (supabase/store-hardening.sql, versão 4) responde que
	// não há função com esse argumento (PGRST202): então fecha sem ele, como
	// antes.
	// Um 5xx ou uma resposta que não é JSON vale como resposta perdida
	// (revisão M1): o pedido pode ter sido registrado.
	const asLost = (err) => (err && !err.network && (err.status >= 500 || err.nonJson) ? Object.assign(new Error('place_order: resposta ilegível'), {network: true, cause: err}) : err);

	async function placeOrder(args, requestId) {
		let result;

		try {
			result = await rpc('place_order', {...args, request_id: requestId});
		}
		catch (err) {
			if (err && err.code === 'PGRST202') {
				try {
					result = await rpc('place_order', args);
				}
				catch (again) {
					throw asLost(again);
				}
			}
			else {
				throw asLost(err);
			}
		}

		if (!result || typeof result !== 'object') {
			throw Object.assign(new Error('place_order: resposta vazia'), {network: true});
		}

		return result;
	}

	// A entrega por bairro (plano do card tracker, plans/hotaru-delivery-
	// plan.md): os bairros ativos, cada um com a zona e a taxa, o aviso dos
	// dias de entrega e o valor a partir do qual a entrega é grátis
	// (store_delivery, em supabase/store-hardening.sql versão 7). Sem bairro
	// ativo, ou sem a função no banco, o pedido é como sempre foi: retirada
	// em mãos, sem escolha nenhuma na tela. A taxa daqui só serve para
	// mostrar o total; quem cobra é o place_order, que calcula a sua.
	async function readDelivery() {
		try {
			const data = await rpc('store_delivery');
			const zones = (data && Array.isArray(data.zones) ? data.zones : [])
				.filter((zone) => zone && zone.bairro && Number.isFinite(Number(zone.fee_cents)))
				.map((zone) => ({bairro: String(zone.bairro), fee: Number(zone.fee_cents) / 100, zone: zone.zone ? String(zone.zone) : ''}));
			const freeAbove = data && Number(data.free_above_cents) > 0 ? Number(data.free_above_cents) / 100 : null;

			return {freeAbove, note: data && data.note ? String(data.note) : '', zones};
		}
		catch {
			return {freeAbove: null, note: '', zones: []};
		}
	}

	// A taxa de um bairro para um subtotal de itens: grátis a partir do valor
	// que o Eric definiu, como o place_order calcula.
	const deliveryFee = (zone, subtotal, freeAbove) => (!zone ? 0 : freeAbove !== null && Math.round(subtotal * 100) >= Math.round(freeAbove * 100) ? 0 : zone.fee);

	function order(root) {
		let statuses = {};
		let offers = {};
		let priceNotes = {};
		let busy = false;
		let notice = '';
		let timer = null;

		const form = el('form', {class: 'order-form', novalidate: true});
		const nameInput = el('input', {'aria-describedby': 'order-error', autocomplete: 'name', id: 'order-name', maxlength: 80, required: true, type: 'text'});
		const phoneInput = el('input', {'aria-describedby': 'order-error', autocomplete: 'tel', id: 'order-phone', inputmode: 'tel', maxlength: 40, required: true, type: 'text'});
		const noteInput = el('textarea', {id: 'order-note', maxlength: 500, rows: 2});
		// A entrega: escondida até haver um bairro ativo.
		let delivery = {freeAbove: null, note: '', zones: []};
		const handoffRadio = el('input', {checked: true, id: 'delivery-handoff', name: 'delivery', type: 'radio', value: 'handoff'});
		const addressRadio = el('input', {id: 'delivery-address', name: 'delivery', type: 'radio', value: 'address'});
		const bairroSelect = el('select', {'aria-describedby': 'order-error', id: 'delivery-bairro'});
		const streetInput = el('input', {'aria-describedby': 'order-error', autocomplete: 'address-line1', id: 'delivery-street', maxlength: 120, type: 'text'});
		const numberInput = el('input', {'aria-describedby': 'order-error', id: 'delivery-number', inputmode: 'numeric', maxlength: 20, type: 'text'});
		const complementInput = el('input', {autocomplete: 'address-line2', id: 'delivery-complement', maxlength: 80, type: 'text'});
		const referenceInput = el('input', {id: 'delivery-reference', maxlength: 120, type: 'text'});
		const deliveryNote = el('p', {class: 'delivery-note', hidden: true});
		const freeNote = el('p', {class: 'delivery-free', hidden: true});
		const addressBox = el('div', {class: 'delivery-address', hidden: true},
			el('label', {for: 'delivery-bairro'}, 'Bairro'), bairroSelect,
			el('p', {class: 'delivery-missing'}, 'Seu bairro não está na lista? Ainda não entregamos aí.'),
			el('label', {for: 'delivery-street'}, 'Rua'), streetInput,
			el('label', {for: 'delivery-number'}, 'Número'), numberInput,
			el('label', {for: 'delivery-complement'}, 'Complemento (opcional)'), complementInput,
			el('label', {for: 'delivery-reference'}, 'Ponto de referência (opcional)'), referenceInput,
			el('p', {class: 'delivery-pix'}, 'O Pix vem antes da entrega: o Eric sai para entregar depois de confirmar o pagamento.')
		);
		const deliveryBox = el('fieldset', {class: 'delivery-choice', hidden: true},
			el('legend', null, 'Entrega'),
			el('label', {class: 'delivery-option', for: 'delivery-handoff'}, handoffRadio, ' Retirar em mãos no trabalho (grátis)'),
			el('label', {class: 'delivery-option', for: 'delivery-address'}, addressRadio, ' Entrega no meu endereço'),
			deliveryNote,
			freeNote,
			addressBox
		);
		const wantsAddress = () => !deliveryBox.hidden && addressRadio.checked;
		const chosenZone = () => (wantsAddress() ? delivery.zones.find((zone) => zone.bairro === bairroSelect.value) || null : null);

		function drawDelivery() {
			const current = bairroSelect.value;

			deliveryBox.hidden = !delivery.zones.length;

			if (deliveryBox.hidden) {
				handoffRadio.checked = true;
			}

			bairroSelect.replaceChildren(
				el('option', {value: ''}, 'Escolha o bairro'),
				...delivery.zones.map((zone) => el('option', {value: zone.bairro}, `${zone.bairro} · ${[zone.zone, zone.fee > 0 ? brl(zone.fee) : 'grátis'].filter(Boolean).join(' · ')}`))
			);
			bairroSelect.value = delivery.zones.some((zone) => zone.bairro === current) ? current : '';
			deliveryNote.textContent = delivery.note;
			deliveryNote.hidden = !delivery.note || !addressRadio.checked;
			freeNote.textContent = delivery.freeAbove !== null ? `Entrega grátis em pedidos a partir de ${brl(delivery.freeAbove)} em itens.` : '';
			freeNote.hidden = delivery.freeAbove === null || !addressRadio.checked;
			addressBox.hidden = !addressRadio.checked;
		}

		for (const input of [handoffRadio, addressRadio, bairroSelect]) {
			input.addEventListener('change', () => {
				drawDelivery();
				draw();
			});
		}
		const formError = el('p', {class: 'order-error', id: 'order-error', role: 'alert'});
		const submit = el('button', {class: 'btn btn-gold', id: 'order-submit', type: 'submit'}, 'Fechar pedido');
		const list = el('ul', {class: 'cart-list'});
		const totalLine = el('p', {class: 'cart-total'});
		const noticeLine = el('p', {'aria-live': 'polite', class: 'cart-notice'});
		const clean = el('button', {class: 'btn btn-navy cart-clean', hidden: true, onclick: () => {
			const off = new Set(readCart().filter((item) => statuses[item.id] === 'reserved' || statuses[item.id] === 'gone').map((item) => item.id));

			writeCart(readCart().filter((item) => !off.has(item.id)));
			draw();
		}, type: 'button'}, 'Remover as indisponíveis');
		const steps = el('ol', {class: 'order-steps'},
			el('li', null, 'Feche o pedido.'),
			el('li', null, 'Pague com Pix em até 48 horas.'),
			el('li', null, 'Combine a entrega.')
		);

		form.append(
			el('label', {for: 'order-name'}, 'Seu nome'), nameInput,
			el('label', {for: 'order-phone'}, 'WhatsApp ou telefone'), phoneInput,
			el('label', {for: 'order-note'}, 'Observação (opcional)'), noteInput,
			deliveryBox,
			el('p', {class: 'order-privacy'}, 'Seu nome, telefone e endereço só servem para o Eric combinar a entrega com você.'),
			formError,
			submit,
			el('p', {class: 'order-after'}, 'Na próxima tela aparece o Pix (QR Code e copia e cola).')
		);
		form.addEventListener('submit', (event) => {
			event.preventDefault();
			close();
		});

		const OFFLINE = 'Não foi possível conferir o carrinho agora. Tente de novo em instantes.';
		// As cartas de um pedido cuja resposta se perdeu (revisões M3 e M1).
		// A conferência as vê reservadas, talvez pelo próprio pedido, e por
		// isso elas continuam valendo para um novo toque em Fechar pedido, com
		// o mesmo request_id, mesmo depois de recarregar a página ou mudar o
		// carrinho ou a entrega. Ficam guardadas na tentativa (ATTEMPT_KEY).
		const lostIds = () => {
			const lost = lostAttemptIds();

			return new Set(readCart().map((item) => item.id).filter((id) => lost.has(id)));
		};
		const freeItems = () => {
			const kept = lostIds();

			return readCart().filter((item) => kept.has(item.id) || statuses[item.id] === 'available');
		};
		const isOff = (item) => !lostIds().has(item.id) && (statuses[item.id] === 'reserved' || statuses[item.id] === 'gone');

		function remove(id) {
			writeCart(readCart().filter((item) => item.id !== id));
			draw();
		}

		// Troca uma linha que saiu de venda pela cópia igual que o catálogo
		// ainda tem.
		function swap(old) {
			const offer = offers[old.id];

			if (!offer) {
				return;
			}

			writeCart(readCart().map((item) => (item.id === old.id ? offer : item)));
			delete offers[old.id];
			delete statuses[old.id];
			draw();
			check();
		}

		function offerLine(item) {
			const offer = offers[item.id];

			if (!offer) {
				return null;
			}

			const what = offer.kind === 'sealed' ? 'Outra unidade igual' : 'Outra cópia igual';
			const detail = [offer.kind === 'sealed' ? null : offer.condition, brl(offer.price)].filter(Boolean).join(' · ');

			return el('p', {class: 'cart-swap'},
				`${what} está à venda: ${detail}. `,
				el('button', {class: 'cart-swap-btn', onclick: () => swap(item), type: 'button'}, 'Trocar por ela')
			);
		}

		// O que o servidor diz do último pedido (order_status, como em Meus
		// pedidos): undefined enquanto não respondeu, null quando a leitura
		// falhou ou não achou o pedido.
		let lastState;
		const lastSlot = el('div', {class: 'order-last'});

		async function checkLastOrder() {
			const last = readLastOrder();
			const token = last && last.receiptToken;

			if (!last || !TOKEN_PATTERN.test(String(token || ''))) {
				lastState = null;
				drawLast();

				return;
			}

			try {
				const rows = await rpc('order_status', {tokens: [token]});
				const row = Array.isArray(rows) ? rows.find((one) => one && one.token === token) : null;

				lastState = row ? fromServer(row) : null;
			}
			catch {
				lastState = null;
			}

			drawLast();
			draw();
		}

		// O último pedido, enquanto espera pagamento. Com a resposta do
		// servidor, só enquanto ele diz pending, e com o prazo dele: um pedido
		// com comprovante pode passar do prazo esperando o Eric. Sem resposta,
		// enquanto o prazo guardado não acabou.
		function openOrder() {
			const last = readLastOrder();

			if (!last || lastState === undefined) {
				return null;
			}

			if (lastState && lastState.code === last.code) {
				return lastState.status === 'pending' ? {...last, receiptSent: Boolean(last.receiptSent || lastState.receiptSent), reservedUntil: lastState.reservedUntil || last.reservedUntil} : null;
			}

			return Date.parse(last.reservedUntil) > Date.now() ? last : null;
		}

		// O último pedido que o servidor diz que já não espera pagamento
		// (pago, entregue, cancelado, vencido): o estado em uma linha, no
		// lugar do Pix, enquanto o prazo guardado não acabou.
		function closedOrder() {
			const last = readLastOrder();

			if (!last || !lastState || lastState.code !== last.code || lastState.status === 'pending' || !(Date.parse(last.reservedUntil) > Date.now())) {
				return null;
			}

			const text = closedText(lastState);

			return el('p', {class: 'order-closed'}, `Pedido ${last.code}: ${text} `, el('a', {href: 'meus-pedidos.html'}, 'Meus pedidos'));
		}

		// Acima do carrinho: o pedido esperando pagamento, ou o estado dele.
		// Só muda quando o servidor responde, para não fechar o Pix aberto.
		function drawLast() {
			const last = openOrder();

			lastSlot.replaceChildren(last ? el('details', {class: 'order-open'},
				el('summary', null, `Pedido ${last.code} aguardando pagamento: ver o Pix`),
				confirmation(last)
			) : closedOrder() || '');
		}

		function draw() {
			const cart = readCart();

			if (!cart.length) {
				stopTimer();

				const last = openOrder();
				const open = Boolean(last);

				root.replaceChildren(...(open ? [confirmation(last)] : [closedOrder() || '', message('Seu carrinho está vazio.'), el('a', {class: 'btn btn-navy', href: 'avulsas.html'}, 'Ver as cartas à venda')]));

				return;
			}

			list.replaceChildren(...cart.map((item) => {
				const status = statuses[item.id];
				const off = isOff(item);
				const note = priceNotes[item.id];

				return el('li', {class: `cart-item${off ? ' cart-off' : ''}`, 'data-id': item.id},
					item.imagePath ? thumb(item.imagePath, {alt: '', class: 'cart-pic'}) : el('span', {'aria-hidden': 'true', class: 'cart-pic cart-pic-none'}),
					el('div', {class: 'cart-body'},
						el('p', {class: 'cart-name'}, el('a', {href: item.kind === 'kit' ? kitHref(item) : item.kind === 'sealed' ? `selado.html?id=${encodeURIComponent(item.productId)}` : `carta.html?c=${encodeURIComponent(item.cardId)}&l=${encodeURIComponent(item.language)}${item.finish ? `&a=${encodeURIComponent(item.finish)}` : ''}`}, item.kind === 'kit' ? `Kit ${item.name}` : item.name)),
						el('p', {class: 'cart-meta'}, item.kind === 'kit'
							? `${kitCount(item.items)}: ${item.items.map((one) => [one.name, one.condition].filter(Boolean).join(', ')).join(' · ')}`
							: withFinishHelp([setLabel(item.setName), item.number ? `nº ${item.number}` : null, languageName(item.language), conditionPart(item.condition)], finishWords(item.finish, item.cardId, {normal: true}))),
						off ? el('p', {class: `cart-warn cart-warn-${status}`}, el('strong', null, (item.kind === 'kit' ? KIT_NOTICES : NOTICES)[status][0]), ` ${(item.kind === 'kit' ? KIT_NOTICES : NOTICES)[status][1]}`) : null,
						off ? offerLine(item) : null,
						note && !off ? el('p', {class: 'cart-changed'}, `O preço mudou: era ${brl(note.from)}, agora é ${brl(note.to)}.`) : null,
						el('p', {class: 'cart-price'}, brl(item.price), item.kind === 'kit' && item.sum > item.price ? [' ', el('s', null, brl(item.sum))] : null)
					),
					el('button', {'aria-label': `Remover ${item.name}`, class: 'cart-remove', onclick: () => remove(item.id), type: 'button'}, 'Remover')
				);
			}));

			const free = freeItems();
			const total = free.reduce((sum, item) => sum + item.price, 0);
			const checked = cart.every((item) => statuses[item.id]);
			const offCount = cart.filter(isOff).length;

			const zone = chosenZone();
			const fee = deliveryFee(zone, total, delivery.freeAbove);

			// Cada parte fica inteira na linha: no celular a quebra cai entre as partes, nunca no meio do valor.
			const parts = !free.length ? []
				: zone ? [`Itens: ${brl(total)} (${cartText(free)})`, `Entrega: ${fee > 0 ? brl(fee) : 'grátis'}`, `Total: ${brl(total + fee)}`]
					: [`Total: ${brl(total)} (${cartText(free)})`];
			totalLine.replaceChildren(...parts.flatMap((part, n) => (n ? [' · ', el('span', null, part)] : [el('span', null, part)])));
			noticeLine.textContent = notice;
			clean.hidden = !offCount;
			submit.textContent = free.length ? `Fechar pedido com ${cartText(free)}` : 'Fechar pedido';
			submit.disabled = busy || !checked || !free.length;

			if (!root.contains(form)) {
				// Um pedido esperando pagamento fica à mão acima do carrinho, para
				// o Pix não se perder quando sobram cartas nele.
				root.replaceChildren(
					lastSlot,
					noticeLine,
					list,
					clean,
					totalLine,
					el('h2', {class: 'order-head'}, 'Fechar o pedido'),
					steps,
					form
				);
			}
		}

		// Confere no Supabase quais cartas do carrinho ainda estão à venda, e
		// por quanto. Resolve {ok, changed}: changed são os preços que mudaram
		// nesta conferência.
		async function check() {
			const cart = readCart();

			if (!cart.length) {
				draw();

				return {changed: 0, ok: true};
			}

			let changed = 0;

			try {
				const before = statuses;
				const result = await cartStatuses(cart);

				statuses = result.statuses;
				offers = result.offers;
				changed = Object.keys(result.prices).length;
				Object.assign(priceNotes, result.prices);

				const lost = cart.filter((item) => before[item.id] === 'available' && result.statuses[item.id] && result.statuses[item.id] !== 'available').length;

				if (changed) {
					notice = 'Alguns preços mudaram desde que você montou o carrinho. Confira o total abaixo.';
				}
				else if (lost) {
					notice = lost === 1 ? 'Um item ficou indisponível desde a última conferência.' : `${lost} itens ficaram indisponíveis desde a última conferência.`;
				}
				else if (notice === OFFLINE) {
					notice = '';
				}

				return {changed, ok: true};
			}
			catch {
				notice = OFFLINE;

				return {changed, ok: false};
			}
			finally {
				draw();
			}
		}

		function stopTimer() {
			if (timer) {
				clearInterval(timer);
				timer = null;
			}
		}

		// Depois de um toque em Fechar pedido, o aviso acima do carrinho pode
		// estar várias telas para cima no celular, e o botão parecia não fazer
		// nada (auditoria de 2026-12-30): a página vai até ele, e o foco vai
		// junto. Sem aviso, a primeira linha indisponível diz o que houve.
		function showNotice() {
			const target = noticeLine.textContent ? noticeLine : list.querySelector('.cart-off') || list;

			if (!target.isConnected) {
				return;
			}

			target.setAttribute('tabindex', '-1');
			target.focus({preventScroll: true});
			target.scrollIntoView({block: 'center'});
		}

		async function close() {
			formError.textContent = '';
			nameInput.removeAttribute('aria-invalid');
			phoneInput.removeAttribute('aria-invalid');
			notice = '';

			const name = nameInput.value.trim();
			const phone = phoneInput.value.trim();

			if (!name || !phone) {
				const field = !name ? nameInput : phoneInput;

				formError.textContent = !name ? 'Escreva o seu nome.' : 'Escreva um WhatsApp ou telefone para o Eric falar com você.';
				field.setAttribute('aria-invalid', 'true');
				field.focus();

				return;
			}

			let deliveryArgs = null;

			if (wantsAddress()) {
				const missing = !chosenZone() ? [bairroSelect, 'Escolha o seu bairro.']
					: !streetInput.value.trim() ? [streetInput, 'Escreva a rua.']
						: !numberInput.value.trim() ? [numberInput, 'Escreva o número.'] : null;

				for (const field of [bairroSelect, streetInput, numberInput]) {
					field.removeAttribute('aria-invalid');
				}

				if (missing) {
					formError.textContent = missing[1];
					missing[0].setAttribute('aria-invalid', 'true');
					missing[0].focus();

					return;
				}

				deliveryArgs = {
					bairro: chosenZone().bairro,
					complement: complementInput.value.trim() || null,
					method: 'address',
					number: numberInput.value.trim(),
					reference: referenceInput.value.trim() || null,
					street: streetInput.value.trim(),
				};
			}

			busy = true;
			draw();

			const retry = lostAttemptIds().size > 0;
			const fresh = retry ? {changed: 0, ok: true} : await check();
			const items = freeItems();

			// Um preço mudou agora há pouco: o comprador vê o total novo antes
			// de fechar, em vez de descobrir na tela do Pix. O aviso fica acima
			// do carrinho, então a página vai até ele (showNotice).
			if (fresh.ok && fresh.changed) {
				busy = false;
				notice = 'Os preços mudaram agora há pouco. Confira o total abaixo e feche o pedido de novo.';
				draw();
				showNotice();

				return;
			}

			if (!fresh.ok || !items.length) {
				busy = false;

				// Sem conexão, a resposta fica ao lado do botão que foi tocado:
				// não há nada para conferir no carrinho.
				if (!fresh.ok) {
					notice = '';
					formError.textContent = OFFLINE;
				}

				draw();

				if (fresh.ok) {
					showNotice();
				}

				return;
			}

			const subtotal = Math.round(items.reduce((sum, item) => sum + item.price, 0) * 100) / 100;
			const expected = Math.round((subtotal + (deliveryArgs ? deliveryFee(chosenZone(), subtotal, delivery.freeAbove) : 0)) * 100) / 100;
			let result;
			const requestId = orderAttempt(items);
			const recovering = lostAttempt(requestId);

			try {
				result = await placeOrder({
					buyer_name: name,
					buyer_note: noteInput.value.trim() || null,
					buyer_phone: phone,
					items: items.filter((item) => item.kind !== 'kit').map((item) => item.id),
					...(items.some((item) => item.kind === 'kit') ? {bundles: items.filter((item) => item.kind === 'kit').map((item) => item.id)} : {}),
					// A retirada em mãos não manda nada, como antes da entrega:
					// assim um banco sem a versão 7 continua aceitando o pedido.
					...(deliveryArgs ? {delivery: deliveryArgs} : {}),
				}, requestId);
			}
			catch (err) {
				busy = false;

				if (err && err.network) {
					markAttemptLost(items, requestId, deliveryArgs ? 'address' : 'handoff');
				}

				formError.textContent = orderErrorText(err);
				draw();

				return;
			}

			clearAttemptLost();

			if (result && (Array.isArray(result.unavailable) || Array.isArray(result.unavailable_kits))) {
				busy = false;
				notice = 'Alguém fechou um pedido com um dos seus itens antes de você. Confira o carrinho e feche de novo com o que sobrou.';
				await check();
				showNotice();

				return;
			}

			// Um pedido cujo prazo já passou nunca aparece como fechado (revisão
			// H1): o carrinho fica como está.
			if (!(Date.parse(result.reserved_until) > Date.now())) {
				busy = false;
				endOrderAttempt();
				// No aviso de erro, que a conferência abaixo não sobrescreve.
				formError.textContent = `Esse pedido venceu: o prazo para pagar acabou e os itens voltaram para o catálogo. Elas continuam no seu carrinho: feche o pedido de novo. Dúvidas? Escreva para ${EMAIL}.`;
				draw();
				check();

				return;
			}

			// Um pedido feito com o request_id de uma tentativa perdida (revisão
			// M1) pode ser o pedido original ou um novo, com o carrinho de agora:
			// a resposta não diz qual. O order_status diz: a tela mostra as
			// cartas e a entrega do pedido que o servidor tem, e só elas saem do
			// carrinho. Sem essa leitura, valem as cartas guardadas na tentativa.
			let placedItems = items;
			let ordered = new Set(items.map((item) => item.id));
			let method = deliveryArgs ? 'address' : 'handoff';
			let fee = Number(result.delivery_fee) || 0;

			if (recovering) {
				const held = await readHeldOrder(result.receipt_token);

				if (held) {
					const ids = held.items.flatMap((item) => [item.listing_id, item.bundle_id]).filter(Boolean).map(String);

					placedItems = orderLines(held.items);
					ordered = new Set(ids.length ? ids : recovering.lostItems.map((item) => item.id));
					method = held.delivery_method === 'address' ? 'address' : 'handoff';
					fee = Number(held.delivery_fee) || 0;
				}
				else {
					placedItems = recovering.lostItems;
					ordered = new Set(placedItems.map((item) => item.id));
					method = recovering.lostDelivery === 'address' ? 'address' : 'handoff';
				}
			}

			// O endereço não fica guardado no navegador: só o método e a taxa.
			const done = {code: result.code, delivery: method, deliveryFee: fee, expected: recovering ? Number(result.total) : expected, items: placedItems, receiptToken: result.receipt_token || null, reservedUntil: result.reserved_until, total: Number(result.total)};

			endOrderAttempt();
			keepLastOrder(done);
			rememberOrder(done.receiptToken);
			drawLast();
			writeCart(readCart().filter((item) => !ordered.has(item.id)));
			busy = false;
			stopTimer();
			root.replaceChildren(confirmation(done));
			window.scrollTo(0, 0);
		}

		draw();
		check();
		checkLastOrder();
		readDelivery().then((found) => {
			delivery = found;
			drawDelivery();
			draw();
		});
		timer = setInterval(check, RECHECK_MS);
		onCart(root, draw);
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible' && readCart().length && root.contains(form)) {
				check();
			}
		});
		// O carrinho mudou em outra aba: confere de novo com o que ficou.
		window.addEventListener('storage', (event) => {
			if (event.key === CART_KEY && root.contains(form)) {
				check();
			}
		});
	}

	// ------------------------------------------------------- my orders

	const STATUS_TEXT = {
		cancelled: 'Cancelado: os itens voltaram para o catálogo.',
		delivered: 'Entregue. Obrigado pela compra!',
		expired: 'Vencido: o pagamento não chegou em 48 horas, e os itens voltaram para o catálogo.',
		paid: 'Pagamento confirmado. O Eric vai combinar a entrega com você.',
	};

	// Um pedido com comprovante espera a conferência do Eric por até 7 dias
	// a partir do primeiro comprovante (store-hardening.sql versão 10, Eric,
	// 2026-12-10); vencido assim, não foi o pagamento que faltou.
	const EXPIRED_RECEIPT_TEXT = 'Vencido: o comprovante não foi confirmado em 7 dias, e os itens voltaram para o catálogo. Fale com o Eric se você já pagou.';

	// O texto de um pedido fechado: o pago com endereço diz para onde vão as
	// cartas, e o vencido com comprovante diz que faltou a conferência.
	const closedText = (order) => (order.status === 'paid' && order.delivery === 'address'
		? PAID_ADDRESS_TEXT
		: order.status === 'expired' && order.receiptSent ? EXPIRED_RECEIPT_TEXT : STATUS_TEXT[order.status]) || STATUS_TEXT.expired;

	// Num pedido com endereço, o pago diz para onde vão as cartas.
	const PAID_ADDRESS_TEXT = 'Pagamento confirmado. As cartas vão ser entregues no endereço que você informou, e a gente avisa você antes de sair para a entrega.';

	function leftText(iso) {
		const minutes = Math.ceil((Date.parse(iso) - Date.now()) / 60000);

		return minutes >= 60 ? `faltam ${Math.floor(minutes / 60)} h` : `faltam ${Math.max(minutes, 1)} min`;
	}

	// Um pedido como o Supabase o devolve (order_status), na forma que as
	// peças do pedido usam.
	const fromServer = (row) => ({
		code: row.code,
		createdAt: row.created_at,
		delivery: row.delivery_method === 'address' ? 'address' : 'handoff',
		deliveryFee: Number(row.delivery_fee) || 0,
		items: orderLines(row.items || []),
		receiptSent: Boolean(row.receipt_at),
		receiptToken: row.token,
		reservedUntil: row.reserved_until,
		status: row.status === 'paid' && row.delivered_at ? 'delivered' : row.status,
		total: Number(row.total),
	});

	// As linhas de um pedido do servidor: as avulsas, e cada kit numa linha
	// só, com o preço que o servidor dividiu entre as cartas dele.
	function orderLines(items) {
		const lines = [];
		const kits = new Map();

		for (const item of items) {
			const line = {imagePath: item.image_path, language: item.language, name: item.name, number: item.number, price: Number(item.price_brl), setName: item.set_name};

			if (!item.bundle_id && !item.bundle_name) {
				lines.push(line);
				continue;
			}

			const key = item.bundle_id || item.bundle_name;

			if (!kits.has(key)) {
				const kit = {items: [], kind: 'kit', name: item.bundle_name || 'Kit', price: 0};

				kits.set(key, kit);
				lines.push(kit);
			}

			const kit = kits.get(key);

			kit.items.push(line);
			kit.price = Math.round((kit.price + line.price) * 100) / 100;
		}

		return lines;
	}

	function mineCard(order) {
		// Enquanto o servidor diz pending, o pedido segue aberto, mesmo depois
		// do prazo: um comprovante enviado espera a conferência do Eric. Só o
		// estado do servidor o fecha.
		const open = order.status === 'pending';
		const late = !(Date.parse(order.reservedUntil) > Date.now());
		const state = open ? (late ? (order.receiptSent ? 'Comprovante enviado: aguardando a conferência do Eric.' : 'Aguardando pagamento') : `Aguardando pagamento · ${leftText(order.reservedUntil)}`) : closedText(order);

		return el('article', {class: `mine-order mine-${open ? 'pending' : order.status}`, id: `mine-${order.code}`},
			el('div', {class: 'mine-head'},
				el('h2', null, `Pedido ${order.code}`),
				el('p', {class: 'mine-date'}, `Feito em ${when(order.createdAt)}`)
			),
			el('p', {class: 'mine-state'}, state),
			el('ul', {class: 'order-items'}, order.items.map((item) => el('li', null, itemText(item)))),
			el('p', {class: 'order-total'}, `Total: ${brl(order.total)}`),
			deliveryText(order) ? el('p', {class: 'order-delivery'}, deliveryText(order)) : null,
			open ? el('p', null, `Pague com Pix até ${when(order.reservedUntil)}.`) : null,
			open ? lastHourNote(order) : null,
			open ? pixBlock(order) : null,
			open ? receiptBox(order) : null,
			linkBlock(order)
		);
	}

	async function mine(root) {
		const params = new URLSearchParams(window.location.search);
		const shared = params.get('p');

		if (shared) {
			rememberOrder(shared);
		}

		const tokens = readOrders().map((one) => one.token);

		if (!tokens.length) {
			root.replaceChildren(
				message('Nenhum pedido feito neste navegador ainda. Se você tem o link privado de um pedido, abra-o aqui.'),
				el('a', {class: 'btn btn-navy', href: 'avulsas.html'}, 'Ver as cartas à venda')
			);

			return;
		}

		let rows;

		try {
			rows = await rpc('order_status', {tokens});
		}
		catch {
			root.replaceChildren(message('Não foi possível ler os seus pedidos agora. Tente de novo em instantes.'));

			return;
		}

		const orders = (Array.isArray(rows) ? rows : []).map(fromServer);
		const first = shared ? orders.find((one) => one.receiptToken === shared) : null;

		if (!orders.length) {
			root.replaceChildren(message('Não encontramos esses pedidos. Se você tem o link privado de um pedido, confira se ele está completo.'));

			return;
		}

		// O pedido do link aberto vem primeiro.
		const shown = first ? [first, ...orders.filter((one) => one !== first)] : orders;

		root.replaceChildren(...shown.map(mineCard));
	}

	// ---------------------------------------------------------- sealed

	// Os selados à venda (store_sealed): cada produto com as unidades
	// disponíveis, que são o que o carrinho guarda.
	async function readSealed() {
		const rows = await rpc('store_sealed');

		return (Array.isArray(rows) ? rows : []).map((row) => ({
			category: row.category || '',
			description: row.description || '',
			id: row.id,
			language: row.language || '',
			name: row.name,
			photos: Array.isArray(row.photos) ? row.photos : [],
			price: Number(row.price_brl),
			units: Array.isArray(row.units) ? row.units : [],
		}));
	}

	const sealedHref = (product) => `selado.html?id=${encodeURIComponent(product.id)}`;

	const sealedItem = (product, unit) => ({
		cardId: null,
		condition: null,
		finish: null,
		id: unit,
		imagePath: product.photos[0] || null,
		kind: 'sealed',
		language: product.language,
		name: product.name,
		number: null,
		price: product.price,
		productId: product.id,
		setName: product.category || null,
	});

	const sealedKind = (product) => [product.category || 'Selado', languageName(product.language)].filter(Boolean).join(' · ');

	function sealedShot(product, {link = true} = {}) {
		const url = pictureUrl(product.photos[0]);
		// Na grade, a cópia pequena (thumb); na página do produto, a foto
		// inteira.
		const attrs = {alt: product.name, class: 'card-pic sealed-pic'};
		const inner = url
			? (link ? thumb(product.photos[0], attrs, product.name) : withFallback(el('img', {...attrs, decoding: 'async', loading: 'lazy', src: url}), product.name))
			: el('span', {class: 'card-pic card-pic-none sealed-pic'}, product.name);

		return link ? el('a', {'aria-hidden': 'true', class: 'shot card-shot sealed-shot', href: sealedHref(product), tabindex: '-1'}, inner) : el('div', {class: 'shot card-shot sealed-shot'}, inner);
	}

	// Adicionar: uma unidade por toque, até acabarem as livres.
	function sealedAdd(product) {
		const button = el('button', {class: 'quick-add', type: 'button'});
		const icon = () => {
			const span = el('span', {'aria-hidden': 'true', class: 'quick-icon'});

			span.innerHTML = '<svg width="16" height="16"><use href="#i-cart"/></svg>';

			return span;
		};

		function draw() {
			const inCart = cartIds();
			const free = product.units.filter((unit) => !inCart.has(unit));
			const there = product.units.length - free.length;

			const capped = free.length > 0 && cartFull();

			button.disabled = !free.length || capped;
			button.classList.toggle('quick-in', there > 0);
			button.setAttribute('aria-label', capped ? `Um pedido leva até ${MAX_ORDER} itens` : free.length ? `Adicionar ${product.name} ao carrinho` : `${product.name}: todos no carrinho`);
			button.replaceChildren(icon(), capped ? `Limite de ${MAX_ORDER}` : there ? `No carrinho${there > 1 ? ` (${there})` : ''}` : 'Adicionar');
		}

		button.addEventListener('click', async () => {
			const inCart = cartIds();
			const free = product.units.filter((one) => !inCart.has(one));

			if (!free.length || cartFull()) {
				return;
			}

			button.disabled = true;

			const live = new Set(await liveOnly(free));
			const unit = free.find((one) => live.has(one));

			if (!unit) {
				draw();
				toast('Esse produto acabou de ser reservado por outra pessoa.');
				refreshNow();

				return;
			}

			writeCart([...readCart(), sealedItem(product, unit)]);
			draw();
		});
		onCart(button, draw);
		draw();

		return button;
	}

	function sealedTile(product) {
		return el('article', {class: 'product card-item sealed-item'},
			sealedShot(product),
			el('div', {class: 'meta'},
				el('span', {class: 'kind'}, product.featured ? featuredMark() : null, sealedKind(product)),
				el('h3', null, el('a', {href: sealedHref(product)}, product.name)),
				el('div', {class: 'price'}, el('strong', null, brl(product.price))),
				el('div', {class: 'card-foot'},
					el('p', {class: 'card-count'}, available(product.units.length)),
					sealedAdd(product)
				)
			)
		);
	}

	// Os selados em destaque primeiro, na ordem do Eric, marcados; os outros
	// depois, na ordem de sempre. Um destaque sem unidade à venda não vem na
	// lista, então fica de fora sozinho.
	function featuredFirst(products, featured) {
		const rank = new Map();

		for (const item of featured) {
			if (item.kind === 'product' && !rank.has(item.product_id)) {
				rank.set(item.product_id, rank.size);
			}
		}

		for (const product of products) {
			product.featured = rank.has(product.id);
		}

		const place = (product) => (rank.has(product.id) ? rank.get(product.id) : rank.size);

		return [...products].sort((a, b) => place(a) - place(b));
	}

	function sealedGrid(root, products) {
		if (!products.length) {
			root.replaceChildren(message('Nenhum selado à venda agora. Volte em breve!'));

			return;
		}

		const top = products.filter((product) => product.featured);
		const rest = products.filter((product) => !product.featured);
		const grid = (list) => el('div', {class: 'products cards-grid sealed-grid'}, list.map(sealedTile));

		root.replaceChildren(...(top.length
			? [
				el('section', {'aria-label': 'Em destaque', class: 'featured'}, el('h2', {class: 'featured-title'}, 'Em destaque'), grid(top)),
				rest.length ? el('h2', {class: 'featured-title'}, 'Outros selados') : '',
				rest.length ? grid(rest) : '',
			]
			: [grid(products)]));
	}

	function sealedHome(root, products) {
		const section = root.closest('section') || root;

		if (!products.length) {
			section.hidden = true;

			return;
		}

		root.replaceChildren(el('div', {class: 'products cards-grid sealed-grid'}, products.slice(0, HOME_LIMIT).map(sealedTile)));
		section.hidden = false;
	}

	function sealedOne(root, products) {
		const id = new URLSearchParams(window.location.search).get('id');
		const product = products.find((one) => one.id === id);

		if (!product) {
			root.replaceChildren(
				message('Este produto não está mais à venda.'),
				el('a', {class: 'btn btn-navy', href: 'selados.html'}, 'Ver os selados à venda')
			);
			document.title = 'Produto indisponível | HOTARU';
			describePage(null);

			return;
		}

		document.title = `${product.name} | Selados | HOTARU`;
		setCrumb(product.name);
		describePage({
			description: [product.category, languageName(product.language), 'produto lacrado'].filter(Boolean).join(' · '),
			image: pictureUrl(product.photos[0]),
			name: product.name,
			path: `selado.html?id=${encodeURIComponent(product.id)}`,
			price: product.price,
		});

		const main = sealedShot(product, {link: false});
		const thumbs = product.photos.length > 1
			? el('div', {class: 'sealed-thumbs'}, product.photos.map((path, i) => el('button', {'aria-label': `Foto ${i + 1}`, class: 'sealed-thumb', onclick: () => {
				const img = main.querySelector('img');

				if (img) {
					img.src = pictureUrl(path);
				}
			}, type: 'button'}, thumb(path, {alt: ''}))))
			: null;
		const status = el('p', {'aria-live': 'polite', class: 'buy-status', role: 'status'});
		const box = el('div', {class: 'buy-box'});

		function drawBuy() {
			const inCart = cartIds();
			const free = product.units.filter((unit) => !inCart.has(unit));
			const qty = el('select', {'aria-label': 'Quantidade', class: 'buy-qty'}, free.map((_, i) => el('option', {value: String(i + 1)}, String(i + 1))));
			const capped = cartFull();
			const add = el('button', {class: 'btn btn-gold buy-add', disabled: capped, onclick: async () => {
				const n = Number(qty.value) || 1;
				const cart = readCart();

				if (cardCount(cart) + n > MAX_ORDER) {
					status.textContent = `Um pedido leva até ${MAX_ORDER} itens.`;

					return;
				}

				add.disabled = true;

				const live = new Set(await liveOnly(free));
				const take = free.filter((unit) => live.has(unit)).slice(0, n);

				if (take.length < n) {
					toast(take.length ? 'Algumas unidades acabaram de ser reservadas por outra pessoa.' : 'Esse produto acabou de ser reservado por outra pessoa.');
					refreshNow();
				}

				if (!take.length) {
					drawBuy();

					return;
				}

				// O carrinho de agora: outra aba pode ter mudado o carrinho durante
				// a conferência.
				const now = readCart();
				const there = new Set(now.map((item) => item.id));

				writeCart([...now, ...take.filter((unit) => !there.has(unit)).map((unit) => sealedItem(product, unit))]);
				drawBuy();
				status.replaceChildren(take.length === 1 ? 'Adicionado ao carrinho.' : `${take.length} adicionados ao carrinho.`, ...(free.length > take.length ? [' ', el('a', {href: 'pedido.html'}, 'Ver o carrinho')] : []));
			}, type: 'button'}, capped ? `Limite de ${MAX_ORDER} itens` : 'Adicionar ao carrinho');

			box.replaceChildren(el('div', {class: 'buy-line'},
				el('p', {class: 'buy-label'}, available(product.units.length)),
				free.length
					? el('div', {class: 'buy-actions'}, free.length > 1 ? qty : null, add)
					: inCartLine(product.units.length === 1 ? 'Este produto está no seu carrinho.' : `Os ${product.units.length} produtos estão no seu carrinho.`)
			), status);
		}

		drawBuy();
		onCart(box, drawBuy);

		const facts = [
			['Tipo', product.category],
			['Idioma', languageName(product.language)],
			['Disponível', available(product.units.length)],
		].filter(([, value]) => value);

		root.replaceChildren(el('div', {class: 'card-detail sealed-detail'},
			el('div', {class: 'sealed-gallery'}, main, thumbs),
			el('div', {class: 'card-info'},
				el('p', {class: 'eyebrow'}, ['Selado', languageName(product.language)].filter(Boolean).join(' · ')),
				el('h1', null, product.name),
				el('p', {class: 'card-price'}, brl(product.price)),
				box,
				shareButton(`s/${previewSlug(product.id)}.html`, product.name),
				el('dl', {class: 'card-facts'}, facts.map(([label, value]) => [el('dt', null, label), el('dd', null, value)])),
				product.description ? el('div', {class: 'sealed-description'}, richText(product.description)) : null,
				el('p', {class: 'card-how'}, 'O carrinho não reserva o produto: vale quem fechar o pedido primeiro. ', el('a', {href: 'pedido.html'}, 'Como funciona'), '.'),
				el('a', {class: 'card-back', href: 'selados.html'}, '← Todos os selados')
			)
		));
	}

	const SEALED_VIEWS = {homesealed: sealedHome, sealed: sealedGrid, sealedone: sealedOne};

	// O que cada leitura trouxe da última vez: uma releitura (a página volta
	// a ficar à vista, ou vai-se pôr algo no carrinho) só redesenha quando o
	// banco mudou, para a página não piscar nem perder a rolagem à toa.
	const lastRead = {};

	function sameAsBefore(key, data, first) {
		const sig = JSON.stringify(data);
		const same = !first && lastRead[key] === sig;

		lastRead[key] = sig;

		return same;
	}

	async function startSealed(roots, first = true) {
		let products;

		try {
			const [rows, featured] = await Promise.all([readSealed(), readFeatured()]);

			if (sameAsBefore('sealed', [rows, featured], first)) {
				return;
			}

			products = featuredFirst(rows, featured);
		}
		catch {
			if (!first) {
				return;
			}

			for (const root of roots) {
				if (root.dataset.catalog === 'homesealed') {
					(root.closest('section') || root).hidden = true;
				}
				else {
					root.replaceChildren(message('Não foi possível carregar os selados agora. Tente de novo em instantes.'));
				}
			}

			return;
		}

		for (const root of roots) {
			SEALED_VIEWS[root.dataset.catalog](root, products);
		}
	}

	// ------------------------------------------------------------ kits

	// Os kits (Eric, 2026-11-25; plano em pokemon-card-tracker,
	// plans/hotaru-bundles-plan.md): várias cartas vendidas juntas por um
	// preço que não é a soma, como o trio de iniciais. O Eric monta o kit na
	// tela Shop do card tracker; store_bundles devolve só os kits com todas
	// as cartas disponíveis, cada um com o preço que o servidor calcula. As
	// cartas do kit continuam à venda uma a uma: quem fechar o pedido
	// primeiro leva, e o kit some enquanto uma delas estiver reservada.
	// Desde 2026-11-30 (Eric) um kit também leva selados, uma unidade de
	// cada, junto das cartas ou sozinhos: o item diz kind 'sealed', e card_id
	// é o ID do produto, para o link de selado.html.

	async function readKits() {
		const rows = await rpc('store_bundles');

		return (Array.isArray(rows) ? rows : []).map((kit) => ({
			description: kit.description || null,
			discount: kit.discount_pct === null || kit.discount_pct === undefined ? null : Number(kit.discount_pct),
			id: String(kit.id),
			items: (kit.items || []).map((item) => ({
				cardId: item.card_id,
				condition: item.condition || null,
				finish: item.finish ? finishName(item.finish) : null,
				id: item.listing_id,
				imagePath: item.image_path || null,
				kind: item.kind === 'sealed' ? 'sealed' : 'single',
				language: item.language || '',
				name: item.name,
				number: item.number || null,
				price: Number(item.price_brl),
				setName: item.set_name || null,
			})),
			name: kit.name,
			price: Number(kit.price),
			sum: Number(kit.sum),
		}));
	}

	const kitHref = (kit) => `kit.html?id=${encodeURIComponent(kit.id)}`;

	// O desconto do kit em porcentagem: o que o Eric escolheu, ou, num kit de
	// preço digitado, o quanto ele sai abaixo da soma, arredondado para baixo.
	function kitOff(kit) {
		if (kit.discount) {
			return kit.discount;
		}

		const sum = Math.round(kit.sum * 100);
		const price = Math.round(kit.price * 100);

		return price < sum ? Math.floor((sum - price) * 100 / sum) : null;
	}

	const offText = (n) => `-${String(n).replace('.', ',')}%`;

	const kitCards = (n) => (n === 1 ? '1 carta' : `${n} cartas`);

	// Os itens de um kit contados: "3 cartas" quando só tem cartas, e
	// "3 itens" quando leva selados.
	const onlyCards = (items) => items.every((item) => item.kind !== 'sealed');
	const kitCount = (items) => (onlyCards(items) ? kitCards(items.length) : items.length === 1 ? '1 item' : `${items.length} itens`);

	// O link de um item do kit: a página do selado, ou a da carta.
	const kitItemHref = (item) => (item.kind === 'sealed'
		? `selado.html?id=${encodeURIComponent(item.cardId)}`
		: `carta.html?c=${encodeURIComponent(item.cardId)}&l=${encodeURIComponent(item.language)}${item.finish ? `&a=${encodeURIComponent(item.finish)}` : ''}`);

	// O kit no carrinho: uma linha só, com as cópias que ele leva.
	const kitItem = (kit) => ({
		id: kit.id,
		ids: kit.items.map((item) => item.id),
		imagePath: (kit.items.find((item) => item.imagePath) || {}).imagePath || null,
		items: kit.items.map(({condition, finish, kind, language, name, number, setName}) => ({condition, finish, kind, language, name, number, setName})),
		kind: 'kit',
		name: kit.name,
		price: kit.price,
		sum: kit.sum,
	});

	// As cartas do kit em leque: até três fotos, e +N quando há mais.
	function kitShot(kit, {link = true} = {}) {
		const shown = kit.items.slice(0, 3);
		const fan = el('span', {class: `kit-fan kit-fan-${shown.length}`}, shown.map((item) => {
			const url = pictureUrl(item.imagePath);

			return url
				? thumb(item.imagePath, {alt: '', class: 'card-pic'}, item.name)
				: el('span', {class: 'card-pic card-pic-none'}, item.name);
		}));
		const off = kitOff(kit);
		const parts = [
			off ? el('span', {class: 'tag kit-tag'}, offText(off)) : null,
			fan,
			kit.items.length > 3 ? el('span', {class: 'kit-more'}, `+${kit.items.length - 3}`) : null,
		];
		const label = {'aria-label': `${kit.name}: ${kit.items.map((item) => item.name).join(', ')}`, role: 'img'};

		return link
			? el('a', {class: 'shot card-shot kit-shot', href: kitHref(kit), tabindex: '-1', 'aria-hidden': 'true'}, ...parts)
			: el('div', {class: 'shot card-shot kit-shot', ...label}, ...parts);
	}

	// Põe o kit no carrinho. As mesmas cópias, já no carrinho como avulsas,
	// saem dele, para o pedido não levar uma cópia duas vezes. Devolve
	// quantas saíram, ou null quando o kit não coube.
	function addKit(kit) {
		const ids = new Set(kit.items.map((item) => item.id));
		const rest = readCart().filter((item) => item.id !== kit.id && !(item.kind !== 'kit' && ids.has(item.id)));
		const removed = readCart().length - rest.length;

		if (cardCount(rest) + ids.size > MAX_ORDER) {
			return null;
		}

		writeCart([...rest, kitItem(kit)]);

		return removed;
	}

	// O kit cabe no pedido, contando que as mesmas cartas avulsas saem dele.
	function kitFits(kit) {
		const ids = new Set(kit.items.map((item) => item.id));
		const rest = readCart().filter((item) => item.id !== kit.id && !(item.kind !== 'kit' && ids.has(item.id)));

		return cardCount(rest) + ids.size <= MAX_ORDER;
	}

	// Uma cópia do kit já está no carrinho em outro kit: este kit não entra.
	const kitClash = (kit) => readCart().some((item) => item.kind === 'kit' && item.id !== kit.id && item.ids.some((id) => kit.items.some((one) => one.id === id)));

	function kitAdd(kit, status = null) {
		const icon = () => {
			const span = el('span', {'aria-hidden': 'true', class: 'quick-icon'});

			span.innerHTML = '<svg width="16" height="16"><use href="#i-cart"/></svg>';

			return span;
		};
		const button = el('button', {class: status ? 'btn btn-gold buy-add' : 'quick-add', type: 'button'});

		function draw() {
			const there = readCart().some((item) => item.id === kit.id);
			const capped = !there && !kitFits(kit);

			button.disabled = there || capped || kitClash(kit);
			button.classList.toggle('quick-in', there);
			button.setAttribute('aria-label', there ? `${kit.name}: no carrinho` : capped ? `Um pedido leva até ${MAX_ORDER} itens` : `Adicionar ${kit.name} ao carrinho`);
			button.replaceChildren(...(status ? [] : [icon()]), there ? 'No carrinho' : capped ? `Limite de ${MAX_ORDER}` : (status ? 'Adicionar o kit ao carrinho' : 'Adicionar'));
		}

		button.addEventListener('click', async () => {
			button.disabled = true;

			// O kit só entra com todas as cartas ainda à venda.
			const live = new Set(await liveOnly(kit.items.map((item) => item.id)));

			if (kit.items.some((item) => !live.has(item.id))) {
				draw();
				toast(onlyCards(kit.items) ? 'Uma carta do kit acabou de ser reservada por outra pessoa.' : 'Um item do kit acabou de ser reservado por outra pessoa.');
				refreshNow();

				return;
			}

			const removed = addKit(kit);

			if (removed === null) {
				button.textContent = `Até ${MAX_ORDER} itens`;

				return;
			}

			draw();

			if (status) {
				status.replaceChildren(removed ? `Kit adicionado. ${removed === 1 ? 'A carta avulsa igual saiu' : `As ${removed} cartas avulsas iguais saíram`} do carrinho, porque já vêm no kit. ` : 'Kit adicionado ao carrinho. ', el('a', {class: 'btn btn-navy', href: 'pedido.html'}, 'Ir para o carrinho'));
			}
		});
		onCart(button, draw);
		draw();

		return button;
	}

	// O preço do kit e, riscada, a soma das cartas separadas; o desconto em
	// porcentagem fica na etiqueta da foto.
	function kitPrice(kit) {
		return el('div', {class: 'price kit-price'},
			el('strong', null, brl(kit.price)),
			kit.sum > kit.price ? el('s', null, el('span', {class: 'sr'}, 'separadas, '), brl(kit.sum)) : null);
	}

	function kitTile(kit) {
		return el('article', {class: 'product card-item kit-item'},
			kitShot(kit),
			el('div', {class: 'meta'},
				el('span', {class: 'kind'}, `Kit · ${kitCount(kit.items)}`),
				el('h3', null, el('a', {href: kitHref(kit)}, kit.name)),
				el('p', {class: 'card-set'}, kit.items.map((item) => item.name).join(' · ')),
				kitPrice(kit),
				el('div', {class: 'card-foot'},
					el('p', {class: 'card-count'}, kit.sum > kit.price ? `Economize ${brl(Math.round((kit.sum - kit.price) * 100) / 100)}` : onlyCards(kit.items) ? 'Cartas vendidas juntas' : 'Itens vendidos juntos'),
					kitAdd(kit)
				)
			)
		);
	}

	const kitGrid = (kits) => el('div', {class: 'products cards-grid kit-grid'}, kits.map(kitTile));

	// A seção Kits da home: some quando não há kit à venda.
	function kitsHome(root, kits) {
		const section = root.closest('section') || root;

		if (!kits.length) {
			section.hidden = true;

			return;
		}

		root.replaceChildren(kitGrid(kits.slice(0, HOME_LIMIT)));
		section.hidden = false;
	}

	// Os kits no alto de avulsas.html, antes das cartas.
	function kitsAll(root, kits) {
		if (!kits.length) {
			root.hidden = true;

			return;
		}

		root.replaceChildren(
			el('div', {class: 'section-head kits-head'},
				el('div', null,
					el('p', {class: 'eyebrow'}, 'Kits'),
					el('h2', null, kits.length === 1 ? 'Um kit à venda' : `${kits.length} kits à venda`),
					el('p', null, kits.every((kit) => onlyCards(kit.items)) ? 'Cartas que saem juntas por menos do que separadas.' : 'Itens que saem juntos por menos do que separados.'))),
			kitGrid(kits)
		);
		root.hidden = false;
	}

	// kit.html?id=<kit>: as cartas, cada uma com o estado e o link para a
	// página dela, a descrição, o preço e Adicionar.
	function kitOne(root, kits) {
		const id = new URLSearchParams(window.location.search).get('id');
		const kit = kits.find((one) => one.id === id);

		if (!kit) {
			root.replaceChildren(
				message('Este kit não está mais à venda: um dos itens dele foi vendido ou reservado. Os itens que sobraram podem estar à venda um a um.'),
				el('a', {class: 'btn btn-navy', href: 'avulsas.html'}, 'Ver as cartas à venda')
			);
			document.title = 'Kit indisponível | HOTARU';
			describePage(null);

			return;
		}

		document.title = `${kit.name} | Kits | HOTARU`;
		describePage({
			description: `Kit · ${kitCount(kit.items)}: ${kit.items.map((item) => item.name).join(' · ')}`,
			image: pictureUrl((kit.items.find((item) => item.imagePath) || {}).imagePath),
			name: kit.name,
			path: kitHref(kit),
			price: kit.price,
		});
		setCrumb(kit.name);

		const status = el('p', {'aria-live': 'polite', class: 'buy-status', role: 'status'});
		const cards = el('ul', {class: 'kit-cards'}, kit.items.map((item) => el('li', {class: item.kind === 'sealed' ? 'kit-card kit-sealed' : 'kit-card'},
			item.imagePath ? thumb(item.imagePath, {alt: '', class: item.kind === 'sealed' ? 'kit-card-pic kit-sealed-pic' : 'kit-card-pic'}) : el('span', {'aria-hidden': 'true', class: 'kit-card-pic cart-pic-none'}),
			el('div', null,
				el('p', {class: 'kit-card-name'}, el('a', {href: kitItemHref(item)}, item.name)),
				item.kind === 'sealed'
					? el('p', {class: 'kit-card-meta'}, ['Selado', setLabel(item.setName), item.language ? languageName(item.language) : null].filter(Boolean).join(' · '))
					: el('p', {class: 'kit-card-meta'}, withFinishHelp([setLabel(item.setName), item.number ? `nº ${item.number}` : null, languageName(item.language), conditionPart(item.condition)], finishWords(item.finish, item.cardId))),
				el('p', {class: 'kit-card-alone'}, `${item.kind === 'sealed' ? 'Separado' : 'Separada'}: ${brl(item.price)}`)))));

		root.replaceChildren(el('div', {class: 'card-detail kit-detail'},
			kitShot(kit, {link: false}),
			el('div', {class: 'card-info'},
				el('p', {class: 'eyebrow'}, `Kit · ${kitCount(kit.items)}`),
				el('h1', null, kit.name),
				kitPrice(kit),
				el('p', {class: 'kit-saving'}, `${onlyCards(kit.items) ? 'Separadas, as cartas custam' : 'Separados, os itens custam'} ${brl(kit.sum)}${kit.sum > kit.price ? `: no kit, você economiza ${brl(Math.round((kit.sum - kit.price) * 100) / 100)}` : ''}.`),
				el('div', {class: 'buy-box'}, el('div', {class: 'buy-line'}, el('div', {class: 'buy-actions'}, kitAdd(kit, status))), status),
				shareButton(`k/${previewSlug(kit.id)}.html`, kit.name),
				kit.description ? el('div', {class: 'sealed-description'}, richText(kit.description)) : null,
				cards,
				el('p', {class: 'card-how'}, onlyCards(kit.items) ? 'O carrinho não reserva o kit, e cada carta dele também está à venda sozinha: vale quem fechar o pedido primeiro. ' : 'O carrinho não reserva o kit, e cada item dele também está à venda sozinho: vale quem fechar o pedido primeiro. ', el('a', {href: 'pedido.html'}, 'Como funciona'), '.'),
				el('a', {class: 'card-back', href: 'avulsas.html'}, '← Todas as cartas')
			)
		));
	}

	const KIT_VIEWS = {homekits: kitsHome, kit: kitOne, kits: kitsAll};

	async function startKits(roots, first = true, gate = null) {
		let kits;

		try {
			kits = await readKits();
			await gate;

			if (sameAsBefore('kits', kits, first)) {
				return;
			}
		}
		catch {
			if (!first) {
				return;
			}

			await gate;

			for (const root of roots) {
				if (root.dataset.catalog === 'kit') {
					root.replaceChildren(message('Não foi possível carregar o kit agora. Tente de novo em instantes.'));
				}
				else {
					(root.dataset.catalog === 'homekits' ? root.closest('section') || root : root).hidden = true;
				}
			}

			return;
		}

		for (const root of roots) {
			KIT_VIEWS[root.dataset.catalog](root, kits);
		}
	}

	const VIEWS = {all, card: one, home};

	// O quadro do YouTube da home e da Sobre é uma fachada (miniatura e botão
	// de tocar, feitos pelo script de build.py): o player só entra no clique,
	// do youtube-nocookie, e já toca.
	function watchVideos() {
		document.addEventListener('click', (event) => {
			const button = event.target instanceof Element ? event.target.closest('.yt-play') : null;

			if (!button || !/^[A-Za-z0-9_-]{11}$/.test(button.dataset.id || '')) {
				return;
			}

			const frame = el('iframe', {
				allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture',
				allowfullscreen: true,
				referrerpolicy: 'strict-origin-when-cross-origin',
				src: `https://www.youtube-nocookie.com/embed/${button.dataset.id}?autoplay=1&rel=0`,
				title: 'Vídeo sobre coleções de cartas do canal Ericthm no YouTube',
			});

			button.replaceWith(frame);
			frame.focus();
		});
	}

	// A faixa de navegação rola quando não cabe (um celular estreito): um
	// esmaecer na ponta avisa que há mais links, e some quando ela chega ao
	// fim.
	function watchNav() {
		for (const nav of document.querySelectorAll('.nav')) {
			const update = () => {
				nav.classList.toggle('is-scrollable', nav.scrollWidth > nav.clientWidth + 1);
				nav.classList.toggle('at-end', nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 2);
			};

			nav.addEventListener('scroll', update, {passive: true});
			window.addEventListener('resize', update, {passive: true});
			update();
		}
	}

	async function start() {
		drawCartCount();
		watchFinishTags();
		watchNav();
		watchVideos();

		const mineRoot = document.querySelector('[data-catalog="mine"]');

		if (mineRoot) {
			mine(mineRoot);
		}

		const orderRoot = document.querySelector('[data-catalog="order"]');

		if (orderRoot) {
			order(orderRoot);
		}

		const kitRoots = [...document.querySelectorAll('[data-catalog]')].filter((root) => KIT_VIEWS[root.dataset.catalog]);
		const sealedRoots = [...document.querySelectorAll('[data-catalog]')].filter((root) => SEALED_VIEWS[root.dataset.catalog]);
		const roots = [...document.querySelectorAll('[data-catalog]')].filter((root) => root !== orderRoot && root !== mineRoot && !SEALED_VIEWS[root.dataset.catalog] && !KIT_VIEWS[root.dataset.catalog]);
		// Os kits no alto de avulsas.html vêm de outra função que as cartas. Se
		// um chegasse antes do outro, o que chega depois empurraria para baixo
		// o que já está pintado (o aviso de carregando tem 546 px): CLS de 0,45
		// numa conexão lenta. Na primeira leitura, os dois blocos entram
		// juntos: os kits esperam as cartas lidas (catalogRead), e as cartas
		// esperam os kits desenhados (kitsRead). As leituras correm ao mesmo
		// tempo, então a espera é só a diferença entre elas.
		const kitsAbove = roots.some((root) => kitRoots.some((kitRoot) => kitRoot.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_FOLLOWING));
		let catalogRead = null;
		const catalogGate = kitsAbove ? new Promise((resolve) => {
			catalogRead = resolve;
		}) : null;
		const kitsRead = kitRoots.length ? startKits(kitRoots, true, catalogGate).catch(() => null) : null;

		if (sealedRoots.length) {
			startSealed(sealedRoots);
		}

		async function loadCatalog(first) {
			let groups;
			let featured;

			try {
				const [rows, picks] = await Promise.all([readCatalog(), readFeatured()]);

				if (sameAsBefore('catalog', [rows, picks], first)) {
					return;
				}

				groups = groupCards(rows);
				featured = picks;
			}
			catch {
				if (!first) {
					return;
				}

				if (kitsAbove) {
					catalogRead();
					await kitsRead;
				}

				for (const root of roots) {
					if (root.dataset.catalog === 'home') {
						(root.closest('section') || root).hidden = true;
					}
					else {
						root.replaceChildren(message('Não foi possível carregar as cartas agora. Tente de novo em instantes.'));
					}
				}

				return;
			}

			if (first && kitsAbove) {
				catalogRead();
				await kitsRead;
			}

			for (const root of roots) {
				const view = VIEWS[root.dataset.catalog];

				if (view) {
					view(root, groups, featured);
				}
			}
		}

		// Uma página aberta há tempo mostra o que havia quando abriu: ao voltar
		// à aba, ao voltar de outra página (o navegador guarda a página inteira)
		// e antes de pôr algo no carrinho, o catálogo é lido de novo, e a página
		// só muda se o banco mudou (revisão de engenharia, M7).
		let refreshing = null;

		refreshNow = () => {
			if (!refreshing) {
				featuredRead = null;
				refreshing = Promise.all([
					roots.length ? loadCatalog(false) : null,
					sealedRoots.length ? startSealed(sealedRoots, false) : null,
					kitRoots.length ? startKits(kitRoots, false) : null,
				]).finally(() => {
					refreshing = null;
				});
			}

			return refreshing;
		};

		if (roots.length || sealedRoots.length || kitRoots.length) {
			document.addEventListener('visibilitychange', () => {
				if (document.visibilityState === 'visible') {
					refreshNow();
				}
			});
			window.addEventListener('pageshow', (event) => {
				if (event.persisted) {
					refreshNow();
				}
			});
		}

		// O carrinho mudou em outra aba: os botões e os contadores desta
		// acompanham.
		window.addEventListener('storage', (event) => {
			if (event.key === CART_KEY || event.key === null) {
				drawCartCount();
				document.dispatchEvent(new Event(CART_EVENT));
			}
		});

		if (!roots.length) {
			return;
		}

		await loadCatalog(true);
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', start);
	}
	else {
		start();
	}
})();

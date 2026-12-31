#!/usr/bin/env python3
"""
As prévias de link da HOTARU (Eric, 2026-12-10): quem manda o link de uma
carta no WhatsApp vê a foto, o nome e o preço dela, e não a imagem genérica do
site. O robô do WhatsApp não roda JavaScript, então cada item à venda ganha um
HTML estático com as próprias tags og:

    c/<carta>_<idioma>[_<acabamento>].html   uma carta num acabamento (carta.html)
    s/<id>.html                              um selado (selado.html)
    k/<id>.html                              um kit (kit.html)

Para uma pessoa, a página só leva na hora à página de verdade
(location.replace). A imagem da prévia é um JPEG pequeno em og/, feito aqui
com o Pillow a partir da foto do bucket store do Supabase (lá elas são WebP,
que a prévia do WhatsApp nem sempre mostra), e só refeito quando a foto muda.

Um item que saiu da venda continua com a sua página (um link já enviado não
pode dar 404), agora dizendo que foi vendido, e a página continua levando à
página de verdade. Nada é apagado.

    python3 previews.py                     # lê o Supabase e grava aqui
    python3 previews.py --out /tmp/x        # grava em outra pasta
    python3 previews.py --fixture f.json --no-images   # sem rede (testes)

Só chama as funções públicas de leitura (store_catalog, store_sealed,
store_bundles), com a chave publicável que já está em assets/catalogo.js.
Roda sozinho a cada 3 horas em .github/workflows/link-previews.yml.
"""

import argparse
import hashlib
import html
import io
import json
import pathlib
import re
import sys
import unicodedata
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).parent
SITE = "https://lojahotaru.com.br"
SUPABASE_URL = "https://ehdkbxrjxsypegbtrxbw.supabase.co"
# A chave publicável: pública de propósito (assets/catalogo.js).
SUPABASE_KEY = "sb_publishable_Ycfz9bobfuvHWdDKjaoQQA_LDYmm0vJ"
GENERIC_IMAGE = f"{SITE}/assets/og-image.jpg"
# O que o gerador lembra de cada item, para reescrever a página de um item
# que saiu da venda e para não refazer uma imagem que não mudou. O sublinhado
# deixa o arquivo fora do site publicado.
STATE = "_link-previews.json"
# A imagem da prévia: 600 x 315 (1,91:1, o formato grande do WhatsApp e das
# outras redes), a foto inteira no meio de um fundo azul-marinho.
OG_W, OG_H = 600, 315
NAVY = (14, 31, 71)

LANGUAGES = {
    "de": "Alemão", "en": "Inglês", "es": "Espanhol", "fr": "Francês", "it": "Italiano",
    "ja": "Japonês", "ko": "Coreano", "pt": "Português",
    "zh-cn": "Chinês simplificado", "zh-tw": "Chinês tradicional",
}
CONDITIONS = {
    "near mint": "Near Mint", "nm": "Near Mint",
    "lightly played": "Pouco jogada", "lp": "Pouco jogada",
    "moderately played": "Jogada", "mp": "Jogada",
    "heavily played": "Muito jogada", "hp": "Muito jogada",
    "damaged": "Danificada", "dmg": "Danificada",
}
# finishName de assets/catalogo.js: o texto do acabamento também é o a= do
# endereço da carta, então tem de sair igual.
FINISH_WORDS = [
    (re.compile(r"\b30th anniversary stamp\b", re.I), "carimbo de 30 anos"),
    (re.compile(r"\breverse holo\b", re.I), "Reverse Holo"),
]
SOLD = {"c": "Vendida", "s": "Esgotado", "k": "Indisponível"}


def finish_name(finish):
    text = str(finish or "")
    for pattern, word in FINISH_WORDS:
        text = pattern.sub(word, text)
    return text or None


def plain_finish(finish):
    return not finish or re.fullmatch(r"\s*normal\s*", finish, re.I) is not None


def language_name(code):
    code = str(code or "").lower()
    return LANGUAGES.get(code) or code.upper()


def brl(value):
    whole, cents = f"{round(float(value) * 100) / 100:.2f}".split(".")
    return f"R$ {int(whole):,}".replace(",", ".") + f",{cents}"


def encode(value):
    # O encodeURIComponent do JavaScript.
    return urllib.parse.quote(str(value), safe="-_.!~*'()")


def slug(text):
    # O mesmo de previewSlug em assets/catalogo.js: sem acento, minúsculo, e
    # o que não for letra, número, ponto ou hífen vira hífen.
    text = unicodedata.normalize("NFKD", str(text or ""))
    text = "".join(ch for ch in text if not 0x300 <= ord(ch) <= 0x36F).lower()
    return re.sub(r"[^a-z0-9.]+", "-", text).strip("-")


def card_slug(card_id, language, finish):
    # O site acha a carta pelo acabamento sem diferenciar maiúsculas, então o
    # nome do arquivo também não diferencia.
    parts = [slug(card_id), slug(language) or "x"]
    if finish:
        parts.append(slug(finish))
    return "_".join(parts)


def picture_url(path):
    if not path:
        return None
    return f"{SUPABASE_URL}/storage/v1/object/public/store/" + "/".join(encode(p) for p in path.split("/"))


# --------------------------------------------------------------------------
# Leitura
# --------------------------------------------------------------------------

def rpc(name):
    request = urllib.request.Request(
        f"{SUPABASE_URL}/rest/v1/rpc/{name}", data=b"{}", method="POST",
        headers={"apikey": SUPABASE_KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=60) as response:
        rows = json.load(response)
    if not isinstance(rows, list):
        raise SystemExit(f"{name}: resposta inesperada")
    return rows


def items_from(catalog, sealed, bundles):
    """Os itens à venda, cada um com tudo que a página precisa, por chave
    (c/<slug>, s/<id>, k/<id>)."""
    items = {}

    # As cartas, agrupadas como groupCards em assets/catalogo.js: carta,
    # idioma e acabamento, com o menor preço.
    for row in catalog:
        if row.get("kind") not in ("single", "consigned") or not row.get("card_id"):
            continue
        finish = finish_name(row.get("finish"))
        language = row.get("language") or ""
        key = f"c/{card_slug(row['card_id'], language, finish)}"
        item = items.get(key)
        if item is None:
            query = f"c={encode(row['card_id'])}&l={encode(language)}" + (f"&a={encode(finish)}" if finish else "")
            item = items[key] = {
                "conditions": [], "copies": 0, "finish": finish, "image": None, "kind": "c",
                "language": language, "name": row.get("name") or row["card_id"],
                "number": row.get("number"), "price": None, "set": row.get("set_name"),
                "target": f"{SITE}/carta.html?{query}",
            }
        item["copies"] += 1
        price = float(row["price_brl"]) if row.get("price_brl") is not None else None
        if price is not None and (item["price"] is None or price < item["price"]):
            item["price"] = price
        item["image"] = item["image"] or row.get("image_path")
        condition = CONDITIONS.get(str(row.get("condition") or "").strip().lower(), row.get("condition"))
        if condition and condition not in item["conditions"]:
            item["conditions"].append(condition)

    for row in sealed:
        photos = row.get("photos") or []
        items[f"s/{slug(row['id'])}"] = {
            "category": row.get("category"), "copies": len(row.get("units") or []), "image": photos[0] if photos else None,
            "kind": "s", "language": row.get("language") or "", "name": row.get("name") or "Selado",
            "price": float(row["price_brl"]) if row.get("price_brl") is not None else None,
            "target": f"{SITE}/selado.html?id={encode(row['id'])}",
        }

    for row in bundles:
        kit_items = row.get("items") or []
        items[f"k/{slug(row['id'])}"] = {
            "images": [i.get("image_path") for i in kit_items if i.get("image_path")][:3],
            "kind": "k", "name": row.get("name") or "Kit", "parts": [i.get("name") for i in kit_items if i.get("name")],
            "only_cards": all(i.get("kind") != "sealed" for i in kit_items),
            "price": float(row["price"]) if row.get("price") is not None else None,
            "sum": float(row["sum"]) if row.get("sum") is not None else None,
            "target": f"{SITE}/kit.html?id={encode(row['id'])}",
        }

    return items


# --------------------------------------------------------------------------
# Imagens
# --------------------------------------------------------------------------

def image_paths(item):
    return item.get("images") if item["kind"] == "k" else ([item["image"]] if item.get("image") else [])


def etag(url):
    request = urllib.request.Request(url, method="HEAD")
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.headers.get("ETag") or response.headers.get("Last-Modified") or response.headers.get("Content-Length") or ""


def fetch(url):
    with urllib.request.urlopen(url, timeout=60) as response:
        return response.read()


def draw_image(paths, target):
    from PIL import Image

    canvas = Image.new("RGB", (OG_W, OG_H), NAVY)
    pictures = []
    for path in paths:
        picture = Image.open(io.BytesIO(fetch(picture_url(path))))
        picture.load()
        pictures.append(picture.convert("RGBA"))
    # Uma foto ocupa a altura toda; num kit, até três lado a lado.
    pad = 12
    slot = (OG_W - pad * (len(pictures) + 1)) // max(len(pictures), 1)
    x = pad
    for picture in pictures:
        picture.thumbnail((slot, OG_H - 2 * pad), Image.LANCZOS)
        left = x + (slot - picture.width) // 2 if len(pictures) > 1 else (OG_W - picture.width) // 2
        canvas.paste(picture, (left, (OG_H - picture.height) // 2), picture)
        x += slot + pad
    target.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(target, "JPEG", quality=80, optimize=True, progressive=True)


def update_image(key, item, old, out, log):
    """Refaz og/<chave>.jpg quando a foto mudou e devolve a versão da imagem
    (entra no ?v= do og:image, para o WhatsApp não mostrar a antiga)."""
    paths = image_paths(item)
    if not paths:
        return None
    target = out / "og" / f"{key}.jpg"
    try:
        stamp = hashlib.sha256("|".join(f"{p}@{etag(picture_url(p))}" for p in paths).encode()).hexdigest()[:10]
    except Exception as err:
        log(f"  {key}: foto sem resposta ({err}); fica a imagem de antes")
        return old.get("image_v") if target.exists() else None
    if stamp == old.get("image_v") and target.exists():
        return stamp
    try:
        draw_image(paths, target)
    except Exception as err:
        log(f"  {key}: não deu para fazer a imagem ({err})")
        return old.get("image_v") if target.exists() else None
    return stamp


# --------------------------------------------------------------------------
# Páginas
# --------------------------------------------------------------------------

def texts(item, sold):
    kind = item["kind"]
    name = item["name"]
    if kind == "c":
        head = [name, f"nº {item['number']}" if item.get("number") else None]
        desc = [item.get("set"), f"nº {item['number']}" if item.get("number") else None,
                language_name(item.get("language")) if item.get("language") else None,
                ", ".join(item.get("conditions") or []) or None,
                item.get("finish") if item.get("finish") and not plain_finish(item["finish"]) else None]
        lead = "Carta avulsa de Pokémon TCG"
    elif kind == "s":
        head = [name]
        desc = [item.get("category"), language_name(item.get("language")) if item.get("language") else None]
        lead = "Produto lacrado"
    else:
        head = [name]
        n = len(item.get("parts") or [])
        count = (f"{n} cartas" if n != 1 else "1 carta") if item.get("only_cards") else (f"{n} itens" if n != 1 else "1 item")
        desc = [f"Kit · {count}: " + " · ".join(item.get("parts") or []) if n else "Kit"]
        lead = "Itens vendidos juntos"
    head = [h for h in head if h]
    if sold:
        title = " · ".join(head + [SOLD[kind]]) + " | HOTARU"
        what = {"c": "Esta carta já foi vendida", "s": "Este produto esgotou", "k": "Este kit não está mais à venda"}[kind]
        description = f"{what}. Veja o que a HOTARU tem à venda agora."
    else:
        price = brl(item["price"]) if item.get("price") is not None else None
        title = " · ".join(head + ([price] if price else [])) + " | HOTARU"
        description = " · ".join(d for d in desc if d) or lead
        if kind == "k" and item.get("sum") and item.get("price") is not None and item["sum"] > item["price"]:
            description += f". Separados: {brl(item['sum'])}"
        description += "."
    return title, description


def render(key, item, sold, image_v):
    title, description = texts(item, sold)
    url = f"{SITE}/{key}.html"
    target = item["target"]
    if image_v:
        image = f"{SITE}/og/{key}.jpg?v={image_v}"
        size = f'<meta property="og:image:width" content="{OG_W}">\n<meta property="og:image:height" content="{OG_H}">\n'
    else:
        image = GENERIC_IMAGE
        size = '<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n'
    e = lambda s: html.escape(s, quote=True)  # noqa: E731
    return f'''<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(description)}">
<link rel="canonical" href="{e(target)}">
<meta property="og:site_name" content="HOTARU">
<meta property="og:locale" content="pt_BR">
<meta property="og:type" content="product">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(description)}">
<meta property="og:url" content="{e(url)}">
<meta property="og:image" content="{e(image)}">
{size}<meta property="og:image:alt" content="{e(item['name'])}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{e(title)}">
<meta name="twitter:description" content="{e(description)}">
<meta name="twitter:image" content="{e(image)}">
<link rel="icon" href="/assets/favicon.png">
<script>location.replace({json.dumps(target)});</script>
<noscript><meta http-equiv="refresh" content="0; url={e(target)}"></noscript>
</head>
<body>
<p><a href="{e(target)}">{e(title.removesuffix(" | HOTARU"))}</a></p>
<p><a href="{SITE}/">HOTARU</a></p>
</body>
</html>
'''


def run(catalog, sealed, bundles, out, images=True, log=print):
    state_file = out / STATE
    state = json.loads(state_file.read_text(encoding="utf-8")) if state_file.exists() else {}
    live = items_from(catalog, sealed, bundles)
    counts = {"live": 0, "sold": 0, "written": 0}

    for key in sorted(set(state) | set(live)):
        old = state.get(key, {})
        sold = key not in live
        item = old.get("item") if sold else live[key]
        if not item:
            continue
        image_v = old.get("image_v")
        if not sold and images:
            image_v = update_image(key, item, old, out, log)
        elif not (out / "og" / f"{key}.jpg").exists():
            image_v = None
        page = out / f"{key}.html"
        text = render(key, item, sold, image_v)
        if not page.exists() or page.read_text(encoding="utf-8") != text:
            page.parent.mkdir(parents=True, exist_ok=True)
            page.write_text(text, encoding="utf-8")
            counts["written"] += 1
        state[key] = {"image_v": image_v, "item": item, "sold": sold}
        counts["sold" if sold else "live"] += 1

    state_file.write_text(json.dumps(state, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")

    # As páginas de verdade dos itens à venda, para os buscadores (robots.txt
    # aponta para este arquivo; build.py faz o sitemap.xml das outras).
    (out / "sitemap-itens.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "".join(f"  <url><loc>{html.escape(live[k]['target'])}</loc></url>\n" for k in sorted(live))
        + "</urlset>\n", encoding="utf-8")
    return counts


# Com menos que isto à venda antes, um catálogo vazio pode ser verdade.
EMPTY_GUARD = 10


def check_not_empty(catalog, out):
    """Um catálogo que responde vazio logo depois de ter muitas cartas é, quase
    sempre, um problema na leitura: sem esta parada, todas as prévias virariam
    "Vendida" de uma vez."""
    state_file = out / STATE
    if catalog or not state_file.exists():
        return
    state = json.loads(state_file.read_text(encoding="utf-8"))
    before = sum(1 for key, one in state.items() if key.startswith("c/") and not one.get("sold"))
    if before >= EMPTY_GUARD:
        raise SystemExit(f"store_catalog veio vazio, mas havia {before} cartas à venda: nada foi mudado. "
                         "Se a loja ficou mesmo sem cartas, rode com --allow-empty.")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--out", type=pathlib.Path, default=ROOT)
    parser.add_argument("--fixture", type=pathlib.Path, help="JSON com store_catalog, store_sealed e store_bundles, no lugar do Supabase")
    parser.add_argument("--no-images", action="store_true", help="não baixa fotos nem faz imagens")
    parser.add_argument("--allow-empty", action="store_true", help="aceita um catálogo sem nenhuma carta")
    args = parser.parse_args()
    if args.fixture:
        data = json.loads(args.fixture.read_text(encoding="utf-8"))
    else:
        data = {name: rpc(name) for name in ("store_catalog", "store_sealed", "store_bundles")}
    args.out.mkdir(parents=True, exist_ok=True)
    if not args.allow_empty:
        check_not_empty(data["store_catalog"], args.out)
    counts = run(data["store_catalog"], data["store_sealed"], data["store_bundles"], args.out,
                 images=not args.no_images, log=lambda m: print(m, file=sys.stderr))
    print(f"{counts['live']} à venda, {counts['sold']} fora da venda, {counts['written']} páginas gravadas")


if __name__ == "__main__":
    main()

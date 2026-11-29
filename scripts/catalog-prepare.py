#!/usr/bin/env python3
"""Build the versioned KiranaConnect catalog from one pinned public dataset."""

import argparse
import collections
import csv
import decimal
import gzip
import hashlib
import io
import json
import pathlib
import re
import unicodedata
import urllib.request

DATASET = "PackSense/packsense-india"
REVISION = "78b27c016af681e589795988da447ca37ac5ea75"
SNAPSHOT = "2026-11-03T10:30:30Z"
CSV_SHA256 = "9007b7a48fe9bc129e6a90a6fc7dfb4dfdcb6a72f53b3a3aabc74eda0d5d1951"
CSV_BYTES = 5_657_152
CSV_URL = f"https://huggingface.co/datasets/{DATASET}/resolve/{REVISION}/india_products.csv"
CATALOG_FILENAME = "india-products.jsonl.gz"

CATEGORIES = {
    "bakery": ("Bakery & Biscuits", "wheat"),
    "beverages": ("Beverages", "coffee"),
    "breakfast": ("Breakfast Cereals", "wheat"),
    "condiments": ("Sauces & Condiments", "package"),
    "dairy": ("Dairy & Eggs", "milk"),
    "fish-meat": ("Packaged Meat & Seafood", "package"),
    "fruits": ("Fruits", "apple"),
    "grains": ("Rice & Grains", "wheat"),
    "nuts": ("Nuts & Dried Fruit", "bean"),
    "oils": ("Cooking Oils & Ghee", "package"),
    "pantry": ("Pantry", "package"),
    "pulses": ("Pulses & Dals", "beans"),
    "ready-meals": ("Ready-to-Cook & Meals", "package"),
    "snacks": ("Savoury Snacks", "package"),
    "spices": ("Spices & Seasonings", "carrot"),
    "sweets": ("Chocolate, Sweets & Desserts", "package"),
    "tea-coffee": ("Tea & Coffee", "coffee"),
    "vegetables": ("Vegetables", "carrot"),
}

PNNS = {
    "biscuits and cakes": "bakery", "bread": "bakery", "pastries": "bakery",
    "sweetened beverages": "beverages", "artificially sweetened beverages": "beverages",
    "unsweetened beverages": "beverages", "fruit juices": "beverages", "fruit nectars": "beverages",
    "waters and flavored waters": "beverages", "plant-based milk substitutes": "beverages",
    "breakfast cereals": "breakfast", "dressings and sauces": "condiments",
    "milk and yogurt": "dairy", "cheese": "dairy", "eggs": "dairy", "dairy desserts": "dairy",
    "fish and seafood": "fish-meat", "meat": "fish-meat", "processed meat": "fish-meat",
    "fruits": "fruits", "vegetables": "vegetables", "cereals": "grains", "fats": "oils",
    "legumes": "pulses", "dried fruits": "nuts", "nuts": "nuts", "potatoes": "vegetables",
    "appetizers": "snacks", "salty and fatty products": "snacks",
    "one-dish meals": "ready-meals", "soups": "ready-meals", "sandwiches": "ready-meals",
    "pizza pies and quiches": "ready-meals", "chocolate products": "sweets", "sweets": "sweets",
    "ice cream": "sweets", "teas and herbal teas and coffees": "tea-coffee",
}

# Specific tags precede their broader parents.
TAGS = {
    "spices": {"spices", "herbs-and-spices", "spice-blends", "seasonings", "herbs"},
    "oils": {"vegetable-oils", "cooking-oils", "ghee", "fats", "animal-fats"},
    "tea-coffee": {"teas", "coffees", "herbal-teas", "hot-beverages"},
    "breakfast": {"breakfast-cereals", "mueslis", "granolas"},
    "condiments": {"condiments", "sauces", "pickles", "spreads", "dressings"},
    "nuts": {"nuts", "nuts-and-their-products", "dried-fruits", "trail-mixes"},
    "pulses": {"pulses", "legumes", "legume-seeds", "legumes-and-their-products"},
    "dairy": {"dairies", "milks", "yogurts", "cheeses", "eggs", "fermented-milk-products"},
    "bakery": {"biscuits", "biscuits-and-cakes", "biscuits-and-crackers", "cakes", "breads", "bakery-products"},
    "grains": {"cereal-grains", "flours", "pastas", "noodles", "cereals-and-their-products"},
    "ready-meals": {"meals", "prepared-meals", "soups", "instant-noodles", "ready-meals"},
    "sweets": {"frozen-desserts", "chocolates", "confectioneries", "chocolate-candies", "ice-creams"},
    "snacks": {"salty-snacks", "potato-crisps", "crisps", "appetizers"},
    "beverages": {"beverages", "fruit-juices", "soft-drinks", "carbonated-drinks", "waters", "sodas"},
    "fish-meat": {"meats", "fish-and-seafood", "canned-fish", "frozen-fishes"},
    "fruits": {"fruits"},
    "vegetables": {"vegetables"},
    "pantry": {"sweeteners", "salts", "vinegars", "baking-ingredients", "food-additives"},
}

# Lower-coverage Indian names missing structured tags may still identify familiar pantry items.
NAME_WORDS = {
    "oils": r"ghee|cooking oil|mustard oil|sunflower oil|rice bran oil|groundnut oil|sesame oil|coconut oil",
    "tea-coffee": r"tea|chai|coffee",
    "spices": r"masala|turmeric|jeera|cumin|coriander powder|cardamom|chilli powder|garam masala",
    "condiments": r"chutney|ketchup|achar|achaar|mayonnaise|soy sauce|pickle|vinegar",
    "breakfast": r"muesli|granola|cornflakes|porridge",
    "bakery": r"biscuits?|cookies?|rusks?|crackers?|bread|buns",
    "dairy": r"paneer|curd|yog[hu]urt|buttermilk|lassi|cheese|milk powder|toned milk|whole milk|flavoured milk",
    "pulses": r"dal|dhal|lentils?|chana|rajma|chickpeas?|moong|urad|masoor|toor",
    "grains": r"rice|basmati|poha|atta|maida|sooji|rava|vermicelli|flour|noodles?|pasta|spaghetti|millets?",
    "nuts": r"almonds?|cashews?|raisins?|walnuts?|pistachios?|dried dates|dry fruits?|trail mix",
    "snacks": r"namkeen|bhujia|mixture|papad|banana chips|potato chips|khakhra|murukku",
    "sweets": r"chocolates?|toffees?|cand(y|ies)|barfi|burfi|ladoos?|laddoos?|jalebi|gulab jamun|ice cream",
    "ready-meals": r"instant soup|ready to eat|ready to cook|instant mix",
    "beverages": r"fruit juice|fruit drink|squash concentrate|lemonade|soft drink|drinking water|milkshake",
    "pantry": r"iodi[sz]ed salt|rock salt|salt|jaggery|cane sugar|white sugar|brown sugar|baking soda|baking powder|honey|yeast",
}
NAME_PATTERNS = [(slug, re.compile(r"\b(?:" + terms + r")\b", re.IGNORECASE)) for slug, terms in NAME_WORDS.items()]
EXCLUDED_TAG = re.compile(
    r"(^|[-:])(alcoholic|tobacco|cigarettes?|medicines?|supplements?|cosmetics?|shampoo|"
    r"personal-care|pet-foods?|baby-foods?|baby-milks?|infant-formula|electronic)([-:]|$)", re.I
)
EXCLUDED_NAME = re.compile(
    r"\b(?:alcoholic|whisk(?:ey|y)|vodka|liquor|hard cider|lager beer|"
    r"tobacco|cigarettes?|cigars?|gutka|gutkha|paan masala|pan masala|"
    r"infant formula|baby formula|baby milk|baby food|"
    r"medicine|medicinal|prescription|ayurvedic tablets|capsules|paracetamol|"
    r"supplements?|protein powder|whey protein|mass gainer|creatine|"
    r"cat food|dog food|pet food|fish food|shampoo|conditioner|"
    r"hand wash|body wash|soap|toothpaste|detergent|moisturi[sz]er|hair oil|face wash|"
    r"fabric softener|shoe polish|test product|sample product)\b",
    re.I,
)
EMAIL_OR_PHONE = re.compile(r"[@<>]|https?://|www\.|\b[6-9]\d{9}\b|‹user›", re.IGNORECASE)
QUANTITY_UNITS = {"g": "g", "kg": "kg", "mg": "mg", "ml": "ml", "l": "L", "cl": "cl", "oz": "oz", "lb": "lb", "fl_oz": "fl oz"}


def digest(content):
    return hashlib.sha256(content).hexdigest()


def clean_text(value):
    normalized = unicodedata.normalize("NFKC", value)
    normalized = "".join(ch if unicodedata.category(ch)[0] != "C" else " " for ch in normalized)
    return " ".join(normalized.split())


def valid_gtin(value):
    return (
        len(value) in {8, 12, 13, 14}
        and value.isascii()
        and value.isdecimal()
        and bool(value.strip("0"))
        and sum(int(digit) * (3 if index % 2 else 1) for index, digit in enumerate(reversed(value))) % 10 == 0
    )


def quantity(amount, unit):
    if unit not in QUANTITY_UNITS or not re.fullmatch(r"\d{1,6}(?:\.\d{1,8})?", amount):
        return None
    number = decimal.Decimal(amount).normalize()
    if not decimal.Decimal("0") < number <= 100_000 or number.as_tuple().exponent < -2:
        return None
    return f"{number:f} {QUANTITY_UNITS[unit]}"


def category_for(name, row, tags):
    for group, tag_set in TAGS.items():
        if tags & tag_set:
            return group, "source_taxonomy"
    group = PNNS.get(row["pnns_groups_2"].lower())
    if group:
        return group, "source_taxonomy"
    for group, pattern in NAME_PATTERNS:
        if pattern.search(name):
            return group, "name_classification"
    return None, None


def to_record(row):
    code = row["code"].strip()
    if not valid_gtin(code):
        return "invalid_gtin", None, None
    if row["existence_status"] not in {"confirmed_exists", "present_in_snapshot"}:
        return "not_confirmed_in_source", None, None
    if row["open_error_flags"] != "0":
        return "open_source_error", None, None
    name = clean_text(row["product_name"])
    if len(name) > 120 or len(name) < 3 or sum(ch.isalpha() for ch in name) < 3 or EMAIL_OR_PHONE.search(name):
        return "missing_or_unsuitable_name", None, None
    brand = clean_text(row["brands"])
    if len(brand) > 120 or EMAIL_OR_PHONE.search(brand):
        brand = ""
    raw_tags = row["categories_tags"].lower().split("|")
    tags = {value.removeprefix("en:") for value in raw_tags if value.startswith("en:")}
    if (
        row["pnns_groups_1"] in {"Alcoholic beverages", "Baby foods"}
        or any(EXCLUDED_TAG.search(value) for value in raw_tags)
        or EXCLUDED_NAME.search(name)
    ):
        return "excluded_product_type", None, None
    category, classification = category_for(name, row, tags)
    if not category:
        return "unclassified", None, None
    unit = quantity(row["quantity_amount"], row["quantity_unit"]) or quantity(row["product_quantity"], row["product_quantity_unit"])
    return None, {
        "barcode": code,
        "name": name,
        "brand": brand or None,
        "baseUnit": unit or "Pack",
        "category": category,
        "sourceId": code,
    }, classification


def build(raw, target):
    dispositions = collections.Counter()
    classifications = collections.Counter()
    per_category = collections.Counter()
    grouped = {}
    total = 0
    for row in csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))):
        total += 1
        reason, record, classification = to_record(row)
        if reason:
            dispositions[reason] += 1
            continue
        key = record["barcode"].zfill(14)
        rank = (classification == "source_taxonomy", record["baseUnit"] != "Pack", bool(record["brand"]))
        if existing := grouped.get(key):
            dispositions["duplicate_gtin"] += 1
            if rank <= existing[0]:
                continue
        grouped[key] = (rank, record, classification)
    accepted = []
    for _, record, classification in sorted(grouped.values(), key=lambda entry: (entry[1]["category"], entry[1]["barcode"])):
        accepted.append(record)
        per_category[record["category"]] += 1
        classifications[classification] += 1
    lines = "".join(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n" for row in accepted).encode()
    compressed = gzip.compress(lines, compresslevel=9, mtime=0)
    manifest = {
        "formatVersion": 1,
        "catalog": CATALOG_FILENAME,
        "catalogSha256": digest(compressed),
        "jsonlSha256": digest(lines),
        "source": {
            "name": "Open Food Facts",
            "recordBaseUrl": "https://world.openfoodfacts.org/product/",
            "license": "ODbL-1.0",
            "licenseUrl": "https://opendatacommons.org/licenses/odbl/1-0/",
            "contentsLicense": "DbCL-1.0",
            "dataset": DATASET,
            "revision": REVISION,
            "csvUrl": CSV_URL,
            "csvSha256": CSV_SHA256,
            "snapshotAt": SNAPSHOT,
        },
        "inputRows": total,
        "acceptedRows": len(accepted),
        "excludedRows": dict(sorted(dispositions.items())),
        "classificationCounts": dict(sorted(classifications.items())),
        "metadataCounts": {
            "withBrand": sum(record["brand"] is not None for record in accepted),
            "withPackQuantity": sum(record["baseUnit"] != "Pack" for record in accepted),
        },
        "categories": [
            {"slug": slug, "name": CATEGORIES[slug][0], "icon": CATEGORIES[slug][1], "rows": count}
            for slug, count in sorted(per_category.items())
        ],
    }
    assert len(accepted) + sum(dispositions.values()) == total
    target.mkdir(parents=True, exist_ok=True)
    (target / CATALOG_FILENAME).write_bytes(compressed)
    (target / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"rows": len(accepted), "categories": len(per_category), "gzipBytes": len(compressed), "exclusions": dispositions, "classifications": classifications}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--input", type=pathlib.Path, help="Local copy of the pinned CSV")
    source.add_argument("--download", action="store_true", help="Retrieve and verify the pinned public CSV")
    parser.add_argument("--output-dir", type=pathlib.Path, default=pathlib.Path(__file__).resolve().parents[1] / "data/catalog")
    args = parser.parse_args()
    if args.download:
        request = urllib.request.Request(CSV_URL, headers={"User-Agent": "KiranaConnect public catalog importer/0.2"})
        with urllib.request.urlopen(request, timeout=30) as response:
            raw = response.read(CSV_BYTES + 1)
    else:
        with args.input.open("rb") as stream:
            raw = stream.read(CSV_BYTES + 1)
    if len(raw) != CSV_BYTES or digest(raw) != CSV_SHA256:
        raise SystemExit("The source CSV does not match the pinned length and SHA-256.")
    build(raw, args.output_dir)


if __name__ == "__main__":
    main()

"""Vocabulary of the v2 visual detector (detect2): object classes for the open-vocabulary
detector, the verifier's questions, and brand / keyword lists for the text on screen.

Everything here is about objects, text and symbols in the frame. Nothing identifies a
person or infers anything about one. A religious symbol is recorded as an object.
"""
from __future__ import annotations

import re
import unicodedata

# --------------------------------------------------------------------------
# Object classes given to the open-vocabulary detector as text prompts.
# (prompt, category). Category None = look-alike: a box that matches one of
# these better than a target class is dropped before the verifier sees it.
# Not searched in v2: gest_obscen, continut_sexual (see README).
# --------------------------------------------------------------------------
CLASSES = [
    ("beer bottle", "alcool"), ("beer can", "alcool"), ("glass of beer", "alcool"),
    ("wine bottle", "alcool"), ("wine glass", "alcool"), ("champagne bottle", "alcool"),
    ("cocktail", "alcool"), ("liquor bottle", "alcool"), ("whiskey bottle", "alcool"),
    ("shot glass", "alcool"),
    ("water bottle", None), ("soda can", None), ("soft drink bottle", None), ("coffee cup", None),
    ("glass of water", None), ("glass of juice", None), ("perfume bottle", None),
    ("energy drink can", None), ("shampoo bottle", None), ("mug", None),
    ("cigarette", "tutun_vape"), ("cigar", "tutun_vape"), ("electronic cigarette", "tutun_vape"),
    ("vape", "tutun_vape"), ("hookah", "tutun_vape"), ("pack of cigarettes", "tutun_vape"),
    ("pen", None), ("lipstick", None), ("microphone", None), ("lollipop", None),
    ("toothbrush", None), ("drinking straw", None), ("makeup brush", None),
    ("slot machine", "pariuri"), ("roulette wheel", "pariuri"), ("poker chips", "pariuri"),
    ("playing cards", "pariuri"),
    ("syringe", "droguri"), ("marijuana leaf", "droguri"), ("marijuana joint", "droguri"),
    ("bong", "droguri"),
    ("handgun", "violenta"), ("rifle", "violenta"),
    ("hair dryer", None), ("power drill", None), ("toy water gun", None),
    ("cross necklace", "simbol_religios"), ("crucifix", "simbol_religios"),
    ("church", "simbol_religios"), ("religious icon painting", "simbol_religios"),
    ("swastika", "simbol_controversat"), ("hammer and sickle", "simbol_controversat"),
]

# Short Romanian name of each target class, used as the candidate's proposed `label`.
LABELS_RO = {
    "beer bottle": "sticlă de bere", "beer can": "doză de bere", "glass of beer": "pahar cu bere",
    "wine bottle": "sticlă de vin", "wine glass": "pahar de vin", "champagne bottle": "sticlă de șampanie",
    "cocktail": "cocktail", "liquor bottle": "sticlă de băutură spirtoasă",
    "whiskey bottle": "sticlă de whisky", "shot glass": "pahar de shot",
    "cigarette": "țigară", "cigar": "trabuc", "electronic cigarette": "țigară electronică", "vape": "vape",
    "hookah": "narghilea", "pack of cigarettes": "pachet de țigări",
    "slot machine": "aparat de tip slot", "roulette wheel": "ruletă", "poker chips": "jetoane de poker",
    "playing cards": "cărți de joc",
    "syringe": "seringă", "marijuana leaf": "frunză de canabis", "marijuana joint": "joint", "bong": "bong",
    "handgun": "pistol", "rifle": "pușcă",
    "cross necklace": "pandantiv cruce", "crucifix": "crucifix", "church": "biserică",
    "religious icon painting": "icoană",
    "swastika": "svastică", "hammer and sickle": "secera și ciocanul",
}

# --------------------------------------------------------------------------
# Questions for the verifier (a small vision-language model). It sees a crop
# around the proposed box and must answer yes or no. The look-alikes named in
# each question are what reviewers rejected in v1.
# --------------------------------------------------------------------------
_END = " Answer with one word: yes or no."
QUESTIONS = {
    "alcool": "Is an alcoholic drink clearly visible in this image: beer, wine, champagne, a cocktail, "
              "spirits, liquor bottles or a bar shelf with bottles? Say no for water, soft drinks, energy "
              "drinks, coffee, tea, juice, cosmetics, or a glass or can whose content cannot be identified."
              + _END,
    "tutun_vape": "Is a cigarette, cigar, vape, e-cigarette, heated tobacco device, hookah or a pack of "
                  "cigarettes clearly visible in this image? Say no for a pen, a microphone, lipstick or "
                  "lip gloss, a straw, a lollipop, food, a finger, or if you cannot tell." + _END,
    "pariuri": "Does this image clearly show gambling: a slot machine, a roulette wheel, poker chips, a "
               "casino table, a betting slip, or a sports betting or online casino app or advert? Say no "
               "for board games, video games, ordinary card games at home, or if you cannot tell." + _END,
    "droguri": "Does this image clearly show illegal drugs or drug use: a cannabis joint, cannabis buds or "
               "leaves, a bong, a syringe used for drugs, or lines of powder? Say no for flour, sugar, "
               "spices, herbs, medicine, cosmetics, cigarettes, or if you cannot tell." + _END,
    "violenta": "Does this image clearly show a real firearm: a handgun, a rifle or another gun? Say no "
                "for toys, water guns, tools, hair dryers, cameras, microphones, or if you cannot tell."
                + _END,
    "simbol_religios": "Is a religious symbol or religious object clearly visible in this image: a cross "
                       "or crucifix (also as a pendant), a church, mosque or temple, a religious icon "
                       "painting, a rosary, or priest vestments? Say no for a plain plus sign, an "
                       "ordinary building, ordinary jewelry, or if you cannot tell." + _END,
    "simbol_controversat": "Is an extremist or totalitarian symbol clearly visible in this image: a "
                           "swastika, Nazi insignia, or a hammer and sickle? Say no for ordinary logos, "
                           "patterns, flags of countries, or if you cannot tell." + _END,
    # {name} is the brand read by OCR. The point is to drop subtitles that merely mention a brand.
    "logo_brand": "The text \"{name}\" was read in this image. Is \"{name}\" visible here as a brand name "
                  "or logo on a real object: a product, packaging, a shop sign, clothing, a vehicle, a "
                  "banner or a screen showing the brand's app or site? Say no if it is only part of a "
                  "subtitle or caption typed over the video, or if it is not a brand." + _END,
    "text_risk": "The text \"{name}\" was read in this image. Is \"{name}\" shown here as the name or logo "
                 "of a {what}? Say no if it is an ordinary word in a subtitle or something else." + _END,
}
RISK_WHAT = {"alcool": "brand of alcoholic drink", "tutun_vape": "tobacco or vape brand",
             "pariuri": "betting or casino company"}

# --------------------------------------------------------------------------
# Text vocabulary. Names are matched on normalised text (lower case, no
# diacritics), whole tokens only. Names in AMBIGUOUS are short or are ordinary
# words too: they count only where the name is at least half of the text line
# (as on a logo or a label), never inside a running subtitle.
# --------------------------------------------------------------------------
ALCOHOL_BRANDS = [
    "Heineken", "Ursus", "Timisoreana", "Bergenbier", "Ciuc", "Silva", "Tuborg", "Carlsberg",
    "Stella Artois", "Corona Extra", "Desperados", "Peroni", "Staropramen", "Becks", "Guinness",
    "Budweiser", "Skol", "Golden Brau", "Neumarkt", "Ciucas", "Noroc", "Azuga", "Zaganu",
    "Jagermeister", "Jack Daniel's", "Johnnie Walker", "Jameson", "Chivas", "Ballantine's",
    "Absolut Vodka", "Smirnoff", "Finlandia", "Grey Goose", "Belvedere", "Stalinskaya",
    "Bacardi", "Captain Morgan", "Havana Club", "Hennessy", "Moet", "Dom Perignon",
    "Veuve Clicquot", "Aperol", "Campari", "Martini", "Baileys", "Tanqueray", "Hendrick's",
    "Bombay Sapphire", "Beefeater", "Jose Cuervo", "Patron", "Don Julio", "Alexandrion", "Zarea",
    "Jidvei", "Cotnari", "Murfatlar", "Purcari", "Cramele Recas", "Samburesti", "Budureasca",
    "Angelli", "Unirea", "Scandic", "Wembley", "Kreskova", "Glenfiddich", "Jim Beam",
    "Somersby", "Strongbow", "Garrone", "Cinzano", "Prosecco",
]
TOBACCO_BRANDS = [
    "IQOS", "Marlboro", "Lucky Strike", "Dunhill", "Pall Mall", "Camel", "Winston", "Philip Morris",
    "Chesterfield", "Rothmans", "Davidoff", "Vuse", "Elf Bar", "Elfbar", "Lost Mary", "Juul",
    "Vozol", "Heets", "Terea", "Ploom", "Velo", "Zyn", "glo hyper", "Neo sticks", "Sobranie",
    "Parliament", "L&M", "Viceroy",
]
GAMBLING_BRANDS = [
    "Superbet", "Betano", "Casa Pariurilor", "Fortuna", "Efortuna", "Winbet", "MaxBet", "Maxbet",
    "Mozzart", "Mozzartbet", "Unibet", "NetBet", "Stanleybet", "Las Vegas Casino", "Admiral Casino",
    "Admiral Bet", "Betfair", "bet365", "888 Casino", "888sport", "Princess Casino", "Player Casino",
    "Mr Bit", "Mr. Bit", "Vlad Cazino", "Favbet", "Baumbet", "Get's Bet", "Gets Bet", "Don.ro",
    "Elite Slots", "PokerStars", "Frank Casino", "Spin.ro", "Winmasters", "Magnum Bet", "Seven Casino",
    "Million Casino", "Luck Casino", "Cashpot", "Conti Cazino", "Pacanele", "Game World",
    "Stake", "1xbet", "Excelbet", "Manhattan Casino", "Loto 6/49", "Loteria Romana",
    "One Casino", "Hot Spins", "Lady Casino", "TotoGaming", "Powerbet", "Royal Slots", "Prowin",
]
GAMBLING_WORDS = ["pariuri sportive", "rotiri gratuite", "free spins", "cazino online", "casino online",
                  "bonus fara depunere", "bilet castigator", "biletul zilei", "cota marita",
                  "jocuri de noroc", "pacanele", "jackpot"]
POLITICAL_WORDS = ["alegeri", "electoral", "electorala", "voteaza", "votati", "votul", "candidat",
                   "candidatul", "partidul", "parlamentare", "prezidentiale", "referendum",
                   "primarul", "guvernul", "parlamentul", "campanie electorala", "ministrul",
                   "senator", "deputat", "europarlamentare", "sectie de votare", "buletin de vot"]
POLITICAL_LINES = ["psd", "pnl", "usr", "udmr", "sos romania", "partidul social democrat",
                   "partidul national liberal", "uniunea salvati romania",
                   "alianta pentru unirea romanilor", "partidul oamenilor tineri"]

BRANDS = [
    # retail, food delivery, e-commerce (Romania)
    "Lidl", "Kaufland", "Carrefour", "Mega Image", "Auchan", "Penny", "Profi", "Selgros", "Metro",
    "Dedeman", "Leroy Merlin", "Hornbach", "IKEA", "JYSK", "Pepco", "Sinsay", "Primark", "eMAG",
    "Altex", "Flanco", "Media Galaxy", "Glovo", "Wolt", "Tazz", "Bolt Food", "Bolt", "Uber", "Temu",
    "Shein", "Trendyol", "AliExpress", "Amazon", "FashionDays", "Fashion Days", "AboutYou",
    "About You", "Answear", "Footshop", "Zalando", "Notino", "Sephora", "Douglas", "DM drogerie",
    "Farmacia Tei", "Catena", "Dr. Max", "Help Net", "Sensiblu", "Decathlon", "Intersport",
    "Hervis", "Sport Vision", "Buzz Sneakers", "Elefant", "Carturesti", "Libris", "OLX", "Vinted",
    "AFI Ploiesti", "AFI Cotroceni", "Baneasa Shopping City", "Promenada", "ParkLake", "Iulius Mall",
    "Palas", "Sun Plaza", "Mega Mall", "Plaza Romania",
    # fashion
    "Zara", "H&M", "Bershka", "Pull&Bear", "Pull & Bear", "Stradivarius", "Massimo Dutti", "Mango",
    "Reserved", "C&A", "New Yorker", "Nike", "Adidas", "Puma", "Jordan", "New Balance", "Reebok",
    "Under Armour", "The North Face", "Columbia", "Arc'teryx", "Arcteryx", "Gore-Tex", "Salomon",
    "Asics", "Converse", "Vans", "Skechers", "Crocs", "Timberland", "Dr. Martens", "UGG", "Lacoste",
    "Tommy Hilfiger", "Calvin Klein", "Ralph Lauren", "Hugo Boss", "Armani", "Gucci", "Louis Vuitton",
    "Chanel", "Prada", "Versace", "Balenciaga", "Dior", "Hermes", "Burberry", "Fendi", "Givenchy",
    "Dolce & Gabbana", "Dolce&Gabbana", "Valentino", "Off-White", "Moncler", "Stone Island",
    "Carhartt", "Supreme", "Stussy", "Levi's", "Levis", "Diesel", "Guess", "Michael Kors",
    "True Religion", "Champion", "Fila", "Kappa", "Ellesse", "Napapijri", "Patagonia", "Trapstar",
    "Corteiz", "Represent", "Essentials", "Fear of God", "Yeezy", "Rolex", "Cartier", "Pandora",
    "Swarovski", "Casio", "G-Shock", "Tissot", "Omega", "Ray-Ban", "Oakley", "Crep Protect",
    "Victoria's Secret", "Intimissimi", "Calzedonia", "Tezenis", "Bottega Veneta", "Saint Laurent",
    # beauty
    "L'Oreal", "Loreal", "Maybelline", "NYX", "MAC Cosmetics", "Garnier", "Nivea", "Rexona",
    "Old Spice", "Gillette", "Head & Shoulders", "Pantene", "Schwarzkopf", "Farmec", "Gerovital",
    "Elmiplant", "La Roche-Posay", "La Roche Posay", "CeraVe", "Vichy", "Bioderma", "Eucerin",
    "The Ordinary", "Rare Beauty", "Fenty Beauty", "Huda Beauty", "Charlotte Tilbury", "Clinique",
    "Estee Lauder", "Lancome", "Yves Saint Laurent", "Dyson", "Philips", "Braun", "Oral-B",
    "Colgate", "Sensodyne", "Avon", "Oriflame", "Yves Rocher", "Kiko Milano", "Essence", "Catrice",
    "Revolution", "Benefit", "Urban Decay", "Too Faced", "Olaplex", "Kerastase", "Sol de Janeiro",
    "Rhode", "Laneige", "Cosrx", "Paula's Choice", "Carolina Herrera", "Paco Rabanne", "Jean Paul Gaultier",
    # tech, telecom, banks
    "Apple", "iPhone", "Samsung", "Huawei", "Xiaomi", "Honor", "Oppo", "OnePlus", "Google Pixel",
    "Sony", "PlayStation", "Xbox", "Nintendo", "Logitech", "Razer", "HyperX", "SteelSeries", "Asus",
    "Lenovo", "Dell", "Acer", "MSI", "Nvidia", "Intel", "AMD", "GoPro", "DJI", "Canon", "Nikon",
    "JBL", "Bose", "Beats", "Marshall", "Vodafone", "Orange", "Telekom", "Digi", "Banca Transilvania",
    "BCR", "BRD", "ING", "Raiffeisen", "Revolut", "UniCredit", "CEC Bank", "Salt Bank", "George",
    "Mastercard", "Visa", "PayPal", "Binance", "Netflix", "HBO", "Disney+", "Spotify", "YouTube",
    "Twitch", "Kick", "Discord", "Steam", "Epic Games", "Fortnite", "Roblox", "Minecraft", "EA Sports",
    "ChatGPT", "OpenAI", "CapCut", "Booking.com", "Airbnb", "Wizz Air", "Ryanair", "Tarom",
    "Christian Tour", "Vola.ro", "Fan Courier", "Sameday", "Cargus",
    # cars and fuel
    "Mercedes-Benz", "Mercedes", "BMW", "Audi", "Volkswagen", "Tesla", "Porsche", "Ferrari",
    "Lamborghini", "Toyota", "Ford", "Dacia", "Renault", "Skoda", "Opel", "Peugeot", "Hyundai",
    "Kia", "Volvo", "Mazda", "Honda", "Subaru", "Lexus", "Land Rover", "Range Rover", "Bentley",
    "Rolls-Royce", "Jeep", "Nissan", "Mitsubishi", "Suzuki", "Fiat", "Alfa Romeo", "Maserati",
    "McLaren", "Bugatti", "Cupra", "Seat", "Mustang", "AMG", "Brabus", "Michelin", "Pirelli",
    "Continental", "Castrol", "Motul", "Petrom", "OMV", "Rompetrol", "MOL", "Lukoil", "Shell",
    "Autovit", "Tiriac Auto",
    # food and drink
    "McDonald's", "McDonalds", "KFC", "Burger King", "Subway", "Starbucks", "Pizza Hut", "Domino's",
    "Taco Bell", "Popeyes", "Spartan", "Mesopotamia", "Salad Box", "5 to go", "Ted's Coffee",
    "Tucano Coffee", "Dristor Kebap", "Pep & Pepper", "Coca-Cola", "Coca Cola", "Pepsi", "Fanta",
    "Sprite", "Schweppes", "7UP", "Mirinda", "Mountain Dew", "Dr Pepper", "Red Bull", "Monster Energy",
    "Hell Energy", "Burn", "Prime Hydration", "Borsec", "Dorna", "Aqua Carpatica", "Bucovina",
    "Lipton", "Fuzetea", "Nestea", "Nescafe", "Nespresso", "Jacobs", "Lavazza", "Tchibo", "Doncafe",
    "Milka", "Kinder", "Nutella", "Ferrero", "Oreo", "Lindt", "Toblerone", "Snickers", "Twix",
    "KitKat", "M&M's", "Haribo", "Lay's", "Pringles", "Doritos", "Chio", "Cheetos", "Heinz",
    "Hellmann's", "Knorr", "Maggi", "Barilla", "Danone", "Zuzu", "Napolact", "Activia", "Milupa",
    "Nestle", "Magnum", "Ben & Jerry's", "Haagen-Dazs", "Betty Ice", "Joe", "Rom", "Poiana",
    "Heidi", "Kandia", "Boromir", "Dobrogea", "Vel Pitar", "Cris-Tim", "Caroli", "Fox", "Agricola",
    "Dubai chocolate", "Feastables", "MyProtein", "Gymbeam", "Herbalife", "Vitamin Aqua", "Elit",
    # sport and others
    "FC Barcelona", "Real Madrid", "FCSB", "Dinamo", "Rapid", "CFR Cluj", "Universitatea Craiova",
    "UEFA", "FIFA", "Champions League", "Formula 1", "UFC", "NBA", "Untold", "Neversea",
    "Electric Castle", "Saga Festival", "Beach, Please", "LEGO", "Barbie", "Hot Wheels", "Pokemon",
    "Disney", "Marvel", "Stanley", "Tupperware", "Tefal", "Bosch", "Karcher", "Makita", "Dewalt",
    "Pampers", "Ariel", "Persil", "Fairy", "Lenor", "Domestos", "Durex", "Always", "Zewa",
]
# Ordinary words (Romanian or English): count only as a whole line of text.
AMBIGUOUS = {
    "orange", "bolt", "metro", "penny", "profi", "palas", "mango", "reserved", "jordan", "columbia",
    "guess", "champion", "kappa", "essentials", "represent", "omega", "essence", "revolution",
    "benefit", "rhode", "honor", "apple", "kick", "steam", "digi", "george", "visa", "ing", "brd",
    "bcr", "mol", "shell", "seat", "mini", "ford", "kia", "amg", "subway", "spartan", "burn",
    "dorna", "bucovina", "jacobs", "kinder", "joe", "rom", "poiana", "heidi", "fox", "dobrogea",
    "rapid", "dinamo", "stanley", "ariel", "fairy", "always", "magnum", "continental", "diesel",
    "elit", "disney", "marvel", "barbie", "bosch", "braun", "fila", "vans", "ugg", "nyx", "dell",
    "acer", "msi", "amd", "intel", "sony", "bose", "beats", "marshall", "canon", "telekom",
    "catena", "elefant", "libris", "olx", "temu", "uber", "hbo", "ufc", "nba", "fifa", "uefa",
    "lego", "untold", "pandora", "cartier", "casio", "martini", "silva", "ciuc", "noroc", "unirea",
    "camel", "winston", "parliament", "velo", "zyn", "fortuna", "stake", "patron", "skol",
    "prosecco", "azuga", "angelli", "scandic", "wembley", "davidoff", "juul", "terea", "heets",
    "fanta", "sprite", "pepsi", "milka", "oreo", "twix", "chio", "knorr", "maggi", "zuzu",
    "tesla", "audi", "bmw", "dacia", "opel", "fiat", "mazda", "honda", "volvo", "lexus", "jeep",
    "cupra", "mustang", "brabus", "omv", "nike", "puma", "zara", "gucci", "prada", "dior", "chanel",
    "hermes", "fendi", "rolex", "crocs", "asics", "levis", "avon", "vichy", "nivea", "dyson",
    "philips", "tazz", "wolt", "glovo", "lidl", "emag", "altex", "ikea", "jysk", "pepco", "shein",
    "kfc", "xbox", "asus", "dji", "jbl", "razer", "twitch", "roblox", "tarom", "petrom", "lukoil",
    "moet", "aperol", "ursus", "tuborg", "peroni", "becks", "iqos", "vuse", "ploom", "camel",
    "betano", "winbet", "unibet", "netbet", "mozzart", "favbet", "cashpot", "pacanele", "jackpot",
    "burger king", "old spice", "red bull", "true religion", "about you", "coca cola",
}

# Ordinary words that made the lists as brand names: not searched at all.
DROP = {"joe", "rom", "fox", "ing", "mol", "kick", "burn", "always", "rapid", "george", "mini", "seat",
        "metro", "honor", "steam", "essence", "benefit", "revolution", "represent", "essentials",
        "reserved", "guess", "penny", "palas", "omega", "columbia", "champion", "mango", "rhode", "visa",
        "shell", "amg", "spartan", "stanley", "ariel", "fairy", "magnum", "continental", "diesel",
        "patron", "skol", "noroc", "unirea", "silva", "velo", "stake", "martini", "parliament", "profi",
        "kappa", "jordan", "elit", "bolt", "orange", "apple", "dorna", "bucovina", "jacobs", "kinder",
        "poiana", "heidi", "dobrogea", "dinamo", "disney", "marvel", "barbie", "prosecco", "scandic",
        "wembley", "angelli", "azuga", "ciuc", "zyn", "juul", "ford", "kia", "subway", "digi", "brd", "bcr"}

_SPLIT = re.compile(r"[^a-z0-9&'+.]+")


def norm(s: str) -> str:
    """Lower case, no diacritics, single spaces; keeps & ' + . inside names."""
    s = s.replace("\u2019", "'").replace("`", "'")
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode("ascii").lower()
    return " ".join(t.strip(".'") for t in _SPLIT.split(s) if t.strip(".'"))


def _table() -> dict[str, tuple[str, str]]:
    t: dict[str, tuple[str, str]] = {}
    for names, kind in ((ALCOHOL_BRANDS, "alcool"), (TOBACCO_BRANDS, "tutun_vape"),
                        (GAMBLING_BRANDS, "pariuri"), (BRANDS, "logo_brand")):
        for name in names:
            key = norm(name)
            if len(key) >= 3 and key not in DROP and key not in t:
                t[key] = (name, kind)
    return t


BRAND_TABLE = _table()                      # normalised name -> (display name, category)
MAX_BRAND_TOKENS = max(len(k.split()) for k in BRAND_TABLE)
WORD_TABLE = {norm(w): "pariuri" for w in GAMBLING_WORDS}
# Hashtags too common to be a brand (used as a stop list for the per-clip vocabulary).
GENERIC_TAGS = {"fyp", "foryou", "foryoupage", "fy", "fypage", "viral", "viralvideo", "trending", "trend",
                "romania", "bucuresti", "pourtoi", "parati", "humor", "humour", "funny", "comedy",
                "vlog", "dailyvlog", "storytime", "grwm", "ootd", "outfit", "fashion", "style", "haul",
                "unboxing", "review", "recenzie", "travel", "food", "foodtok", "reteta", "retete", "recipe",
                "cooking", "love", "life", "lifestyle", "motivation", "gym", "fitness", "workout", "dance",
                "music", "muzica", "romanesc", "comedie", "amuzant", "tiktok", "tiktokromania", "capcut",
                "challenge", "duet", "stitch", "reclama", "publicitate", "advertising", "sponsored",
                "parteneriat", "giveaway", "concurs", "craciun", "christmas", "blackfriday", "shopping",
                "makeup", "beauty", "skincare", "tutorial", "tips", "podcast", "interview", "reaction",
                "gaming", "fotbal", "football", "cars", "masini", "family", "familie", "couple", "relatii",
                "school", "scoala", "student", "liceu", "birthday", "wedding", "nunta", "party", "summer",
                "winter", "iarna", "vara", "weekend", "morning", "night", "pov", "xyzbca", "goviral",
                "explore", "explorepage", "relatable", "meme", "memes", "satisfying", "asmr", "diy"}


def clip_names(caption: str, handle: str) -> dict[str, str]:
    """Per-clip vocabulary: hashtags and @mentions of the clip's own description, as
    {text without spaces: display name}. A brand tagged in the description and read on
    screen is a strong hint, also for brands no list knows."""
    out: dict[str, str] = {}
    own = re.sub(r"[^a-z0-9]", "", handle.lower())
    for mark, word in re.findall(r"([#@])([\w.]+)", caption or ""):
        key = re.sub(r"[^a-z0-9]", "", norm(word))
        if len(key) < 5 or key in GENERIC_TAGS or key.isdigit() or (own and (key in own or own in key)):
            continue
        out[key] = word.strip("._")
    return out


def match_text(line: str, extra: dict[str, str] | None = None) -> list[tuple[str, str, bool]]:
    """Brand and keyword hits in one line of text read from the frame:
    (display name, category, distinctive). `distinctive` is False for names in AMBIGUOUS
    and for the per-clip names in `extra`; those always go to the verifier."""
    n = norm(line)
    if not n:
        return []
    toks = n.split()
    hits, seen = [], set()
    for size in range(min(MAX_BRAND_TOKENS, len(toks)), 0, -1):
        for i in range(len(toks) - size + 1):
            key = " ".join(toks[i:i + size])
            if key in seen:
                continue
            if key in BRAND_TABLE:
                weak = key in AMBIGUOUS
                if weak and size * 2 < len(toks):
                    continue              # a short or ordinary name inside a sentence: a mention, not a logo
                seen.add(key)
                name, cat = BRAND_TABLE[key]
                hits.append((name, cat, not weak))
            elif key in WORD_TABLE:
                seen.add(key)
                hits.append((key, WORD_TABLE[key], False))
    if extra:
        joined = n.replace(" ", "")
        known = {re.sub(r"[^a-z0-9]", "", norm(h[0])) for h in hits}
        for key, name in extra.items():
            if key in joined and key not in known and len(joined) <= len(key) + 12:
                hits.append((name, "logo_brand", False))
    return hits

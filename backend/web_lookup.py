"""Bounded read-only lookups. Never fetch a URL supplied by a user, result or model."""

import asyncio
import html
import json
import os
import re
from urllib.parse import quote, urlsplit
from defusedxml.ElementTree import fromstring
import httpx

_PRIVATE = re.compile(
    r"@|://|\b(?:localhost|\w+\.local|\w+\.internal|\w+\.lan|\w+\.home|\S+\.ts\.net)\b|(?:\d{1,3}\.){3}\d{1,3}"
    r"|\b(?:mot de passe|password|jeton|token|secret|clé api|api key|code pin|iban|numéro de carte|sk-)\b"
    r"|(?:\d[ .-]?){9}|[A-Za-z0-9_-]{32,}",
    re.I,
)
# Match only a command at the start of the final turn, never a quoted
# instruction or arbitrary words from the middle of a conversation.
_ONLINE = r"(?:(?:sur|dans) (?:le |l')?(?:web|net|internet|google)|en ligne)\b"
_ACTION = (
    r"(?:(?:re)?cherche[rs]?|vérifie[rs]?|regarde[rs]?|trouve[rs]?|voir|consulte[rs]?)"
)
_EXPLICIT = re.compile(
    r"^(?:(?:bonjour|salut|alors|vas[- ]y|s'il te pla[iî]t|dis[- ]moi)[, ]+)*"
    r"(?:(?!(?:je|ne|pas|sans|il|elle|on|tu|qui|répète|écris|comment)\b)"
    r"(?-i:[A-ZÀ-ÖØ-Þ][^\W\d_'-]{1,30})(?:, | ))?"
    r"(?:(?:est[- ]ce que )?(?:peux[- ]tu|tu peux|pourrais[- ]tu|tu pourrais)\b[, ]+"
    r"|(?:je voudrais|j'aimerais) que tu |je te demande de )?(?:me )?(?:(?:va|aller) )?"
    r"(?:(?:fai(?:s|re|sses)|lance[rs]?)(?:[- ]moi)? une recherche "
    rf"(?:(?:{_ONLINE}|web\b|internet\b|google\b)(?: sur\b)?|sur\b)"
    rf"|(?:dire ce que tu )?{_ACTION}(?:[- ]moi)? (?:{_ONLINE}|(?P<topic>.+?) {_ONLINE}$)"
    r"|web\s*[:,-]|(?:search|look up) (?:the web for |online )?|найди в интернете )\s*[:, -]*",
    re.I,
)
_NO_TOPIC = re.compile(
    r"(?:sur|plus|rien|pour moi|ça|cela|ceci|là[- ]dessus|(?:à )?ce sujet|ce que je viens de dire|"
    r"(?:et )?dis[- ]moi ce que tu trouves)",
    re.I,
)
_NEWS = re.compile(
    r"\b(?:quoi de neuf sur|il se passe quoi|que se passe-t-il|qu'est-ce qui se passe|(?:des|les) nouvelles(?= (?:de|du|des|en|sur)\b)|actualités?|actus?|dernières? (?:nouvelles|infos?)|news|новости)\b",
    re.I,
)
# Recognise spoken requests without relying on punctuation from Whisper.
_LEAD = re.compile(
    r"^(?:(?:bonjour|salut|alors|dis[- ]moi|s'il te plaît)\b[, ]+)*"
    r"(?:est[- ]ce que )?(?:(?:tu (?:sais|connais|peux|pourrais)|peux[- ]tu|pourrais[- ]tu|sais[- ]tu|connais[- ]tu)\s+"
    r"(?:(?:me )?(?:dire|donner|trouver|vérifier|regarder|rappeler)\s+)?|(?:donne|trouve|montre|parle)[- ]moi\s+)?",
    re.I,
)
# A final spoken request can follow a long ASR preamble. Ignore only the
# polite address, not opt-outs or personal information elsewhere in the turn.
_NEWS_ADDRESS = re.compile(
    r"\b(?:est[- ]ce que )?(?:tu (?:peux|pourrais)|peux[- ]tu|pourrais[- ]tu) "
    r"(?:me )?(?:donner|dire|résumer|trouver) (?=(?:les |des )?(?:dernières? )?(?:nouvelles|infos?|actualités?|actus?)\b)",
    re.I,
)
_PERSONAL = re.compile(
    r"\b(?:mon|ma|mes|nos|notre|ton|ta|tes|votre|vos|chez moi|chez nous|ici|toi|tu|je|moi|nous|vous|"
    r"personnel\w*|privé\w*|confidentiel\w*|coordonnées|domicile|rendez-vous|mot de passe|"
    r"conversation|discussion|message[s]?|agenda|contacts?|adresse ip|dossier|ordonnance)\b|\b[jm]'",
    re.I,
)
_FACT = re.compile(
    r"^(?:qui (?:est|sont|a|était|dirige|gouverne|préside|joue|chante|sera|remporte|gagne|succède|possède|aura)\b|"
    r"(?:ça|cela) (?:coûte|vaut|fait) combien|c'est (?:quoi|qui|combien|quand|où)|qu'est[- ]ce (?:que |qu')|"
    r"(?:à |en |dans |de )?quel(?:le)?s? (?:est|sont|sera|seront|était|pays|ville|année|date|heure|jour|âge|distance|taille|entreprise)\b|"
    r"où (?:se trouve|est|en est|a lieu|acheter|voir|regarder)|quand (?:est|a|sort|commence|ouvre|ferme|aura|arrive)|"
    r"combien (?:coûte|vaut|mesure|pèse|d'habitants|y a|de personnes|de kilomètres)|"
    r"(?:que (?:sais-tu|sait-on)|des (?:infos|informations)) (?:de|sur) |who is |what is |how much |when is )",
    re.I,
)
_LIVE = re.compile(
    r"\b(?:prix|cours (?:de|du|des)|taux|scores?|résultats?|classements?|tarifs?|horaires?|"
    r"ouvert(?:e|s|es)?|ouverture|fermeture|disponibilités?|date de sortie|cotation|coûte|"
    r"nouveau(?:x)?|nouvelles?|prochain\w*|derni[eè]r\w*|récent\w*|aujourd'hui|hier|demain|actuel\w*|en ce moment|maintenant|"
    r"ce (?:soir|matin|week-end)|cette semaine|en direct|current|latest|today)\b",
    re.I,
)
_REQUEST = re.compile(
    r"^(?:quel\w*|qui|que|quoi|où|pourquoi|comment|combien|quand|est-ce|donne|dis|trouve|peux|tu peux|montre|résume|parle|"
    r"y a[- ]t[- ]il|va-t-il|pleut-il|fait-il|il (?:fait|fera|va|pleut)|m[ée]t[ée]o|température|"
    r"(?:les? |la |des )?(?:prix|cours|taux|scores?|résultats?|tarifs?|horaires?|classement|dernières? (?:nouvelles|infos?|actualités?)|actu\w*)|"
    r"news|weather|what|latest|current|новости)\b",
    re.I,
)
_WEATHER = re.compile(
    r"\b(?:m[ée]t[ée]o|quel (?:est le )?temps|combien il (?:fait|fera)|temps (?:fait|fera)[- ](?:t-)?il|température(?! de (?:fusion|cuisson|ébullition))|weather|pleut|pleuvoir|neiger|pluie|"
    r"(?:fait|fera|faire)(?:-(?:t-)?il)? (?:beau|chaud|froid|combien))\b",
    re.I,
)


# Keep the subject first: engines may otherwise return calendar pages for
# "date de ...". Tolerate a stray ASR consonant only inside this expression.
_NAME = r"[^\W\d_][^\W\d_.'-]*(?:['-][^\W\d_]+)*"
_PERSON = rf"{_NAME}(?: {_NAME}){{1,5}}?"
_BIO_DATE = re.compile(
    r"(?:(?:quelle est|c'est quoi) )?(?:la )?date "
    rf"(?:de(?:v)? la mort|d[eu] décès|de naissance) (?:de |d')({_PERSON})",
    re.I,
)
_BIO_STATUS = re.compile(
    r"(?:(quand|à quelle date|à quel âge|en quelle année) )?"
    rf"(?:est (morte?|décédée?|née?) ({_PERSON})|"
    rf"({_PERSON}),? (?:(?:il|elle) )?est(?:[- ](?:il|elle))? "
    r"(?:(?:toujours|encore|déjà|vraiment|bien) )?"
    r"(vivante?|en vie|morte?|décédée?|née?)(?: quand)?)",
    re.I,
)
_BIO_QUERY = re.compile(
    rf"({_PERSON}) (?:date de (?:naissance|décès)|âge au décès|toujours en vie)"
)


def _biography(q, requested):
    command = re.match(r"^(?:(?:re)?chercher?|vérifier?) ", q, re.I)
    if command:
        requested = True
        q = q[command.end() :]
    q = re.sub(r"^si ", "", q, flags=re.I)
    if match := _BIO_DATE.fullmatch(q):
        subject = match[1]
        field = "naissance" if "naissance" in q[: match.start(1)].lower() else "décès"
        return f"{subject} date de {field}"
    if match := _BIO_STATUS.fullmatch(q):
        subject = match[3] or match[4]
        # Do not turn ordinary statements or pronouns into public searches.
        if not (requested or match[1] or re.search(r"-il |-elle | quand$", q, re.I)):
            return None
        state = (match[2] or match[5]).lower()
        if state.startswith(("vivant", "en vie")):
            return f"{subject} toujours en vie"
        if state.startswith("né"):
            return f"{subject} date de naissance"
        if (match[1] or "").lower() == "à quel âge":
            return f"{subject} âge au décès"
        return f"{subject} date de décès"
    return None


def _normalized(text):
    s = " ".join(text.replace("’", "'").split()).strip(" .?!…")
    return re.sub(r"[, ]+s'il te pla[iî]t$", "", s, flags=re.I)


_REPEAT = re.compile(
    r"(?:refais une recherche|relance la recherche|cherche (?:encore|à nouveau))"
    r"(?: sur (?:internet|le web))?",
    re.I,
)


def repeat_request(text):
    return _REPEAT.fullmatch(_normalized(text)) is not None


def resolve(text, mode, language):
    query = intent(text, mode)
    if query or not (_EXPLICIT.match(_normalized(text)) or repeat_request(text)):
        return query, None
    # Never guess a missing subject from history or bypass a privacy veto.
    if mode == "off":
        return None, {
            "fr": "La recherche Internet est désactivée dans les réglages.",
            "en": "Web search is disabled in settings.",
            "ru": "Поиск в интернете отключён в настройках.",
        }[language]
    return None, {
        "fr": "Je n’ai pas lancé de recherche. Quel sujet veux-tu vérifier, sans données personnelles ?",
        "en": "I haven’t searched. What topic should I check, without personal details?",
        "ru": "Я не запускала поиск. Уточни тему без личных данных.",
    }[language]


def intent(text, mode="auto"):
    # Never include history, partial ASR, avatar or system instructions in a query.
    s = _normalized(text)
    if (
        mode == "off"
        or len(s) > 300
        or _PRIVATE.search(s)
        or re.search(
            r"\b(?:sans (?:(?:re)?chercher|(?:faire (?:de |une )?|aller |consulter |utiliser )?(?:sur )?(?:le )?(?:web|internet|recherche|en ligne))|hors ligne|pas (?:de |sur )?(?:recherche|internet|le web)|ne (?:cherche|consulte|va|vérifie|regarde|fais) (?:pas|plus|rien)|no web)\b",
            s,
            re.I,
        )
    ):
        return None
    # Do not export introductions or mistake social uses of "today" for news.
    if re.search(r"\b(?:my name is|je m'appelle)\b", s, re.I):
        return None
    if not _EXPLICIT.match(s) and re.search(
        r"\bhow (?:are you(?: doing| feeling)?|(?:is|'s) your day(?: going)?)"
        r"(?: today| this (?:morning|afternoon|evening))?$|"
        r"\bhow's your day(?: going)?(?: today)?$", s, re.I
    ):
        return None
    if _REPEAT.fullmatch(s):
        return None
    explicit = _EXPLICIT.match(s)
    if not explicit and mode == "manual":
        return None
    if explicit:
        q = explicit["topic"] or s[explicit.end() :].lstrip(". …")
        q = re.sub(
            r"^(?:pour (?:moi|savoir|trouver|vérifier)|sur) +", "", q, flags=re.I
        )
        if _NO_TOPIC.fullmatch(q) or _PERSONAL.search(q):
            return None
    else:
        # Strip a vocative only before an actual question or polite request.
        addressed = re.sub(
            r"^[A-ZÀ-ÖØ-Þ][^\W\d_]*, (?=(?i:est-ce que|tu peux|peux-tu|donne-moi|quand|quelle) )",
            "",
            s,
        )
        q = _LEAD.sub("", addressed)
    if not explicit and _NEWS.search(q):
        q = _NEWS_ADDRESS.sub("", q)
    if not q or not any(c.isalpha() for c in q):
        return None
    if not explicit:
        if re.search(
            r"\b(?:ça va|ça se passe|vas[- ]tu|qui est-ce$|raconter?|écris|écrire|invente|calcule|répète)\b|^et (?:aujourd'hui|demain|hier)$|\d\s*[+*/=]\s*\d",
            q,
            re.I,
        ):
            return None
        if _PERSONAL.search(q) or re.search(
            r"\b(?:accès à internet|aller sur internet|connecté\w* à internet|naviguer sur internet)\b",
            q,
            re.I,
        ):
            return None
    if terms := _biography(q, requested=bool(explicit or s != q or "?" in text)):
        return "search", terms
    if not explicit:
        if not (
            _REQUEST.match(q)
            or _FACT.match(q)
            or _NEWS.match(q)
            or re.search(r"\b(?:est|sera) (?:ouvert|fermé)\w*\b", q, re.I)
            or s != q
            or "?" in text
            or re.match(r"^(?:demain|aujourd'hui|ce soir)\b", q, re.I)
        ):
            return None
    if _WEATHER.search(q):
        # Prefer the last location introducer, not 'de' in 'de la pluie à Lyon'.
        places = list(re.finditer(r"\b(?:à|pour|sur|in|a)\s+", q, re.I))
        if places:
            city = q[places[-1].end() :]
        else:
            city = re.sub(
                r"^.*?\b(?:m[ée]t[ée]o|température|weather)\s+(?:de )?",
                "",
                q,
                flags=re.I,
            )
            if city == q:
                city = ""
        city = re.split(
            r"[,;]|\s+(?:demain|aujourd'hui|ce |maintenant|en ce moment|today|tomorrow|actuellement|cet |s'il te plaît)",
            city,
            flags=re.I,
        )[0].strip()
        if re.fullmatch(r"[\w' -]{2,60}", city) and not re.search(
            r"\b(?:moi|maison|ici|ma|mon|demain|aujourd'hui)\b", city, re.I
        ):
            return "weather", city
        if not explicit:
            return None
    news = _NEWS.search(q)
    if news:
        topic = re.sub(
            r"^(?:(?:du jour|de jour|d'aujourd'hui)\b[, ]*)?"
            r"(?:(?:au niveau|sur|de|du|des|concernant|about|en)\s+|d')?",
            "",
            q[news.end() :].strip(),
            flags=re.I,
        )
        topic = re.sub(r"^(?:la |le |les |l')(?=[a-zà-ÿ])", "", topic)
        return "news", topic or "France"
    if (
        explicit
        or _LIVE.search(q)
        or _FACT.match(q)
        or re.search(r"\b(?:sur (?:le )?(?:web|internet)|en ligne)$", q, re.I)
    ):
        terms = re.sub(
            r"^(?:quel(?:le)?s? (?:est|sont) |c'est (?:quoi|qui) |qu'est-ce que )",
            "",
            q,
            flags=re.I,
        )
        return "search", terms or q
    return None


def public_link(url):
    if (
        not isinstance(url, str)
        or len(url) > 2048
        or re.search(r"[\s\\\x00-\x1f]", url)
    ):
        return False
    try:
        u = urlsplit(url)
        host = u.hostname or ""
        return bool(
            u.scheme == "https"
            and u.username is None
            and u.port in (None, 443)
            and re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z]{2,}", host)
            and not host.endswith(
                (
                    ".local",
                    ".internal",
                    ".localhost",
                    ".ts.net",
                    ".lan",
                    ".home",
                    ".arpa",
                )
            )
        )
    except ValueError:
        return False


def clean(text, limit):
    text = html.unescape(re.sub(r"<[^>]*>", " ", str(text or "")[:3000]))
    return " ".join(text.split())[:limit]


async def read(c, url, params, *, post=False):
    opts = {"data" if post else "params": params}
    async with c.stream("POST" if post else "GET", url, **opts) as response:
        response.raise_for_status()
        buf = bytearray()
        async for part in response.aiter_bytes():
            if len(buf) + len(part) > 750000:
                raise ValueError("Oversized search response")
            buf.extend(part)
    return bytes(buf)


async def search(c, q, lang):
    base = os.getenv("GNM_SEARXNG", "").rstrip("/")
    if not base:
        return []
    if lang == "fr":
        # SearXNG can return unrelated hits for full spoken noun phrases.
        # Keep names such as « Le Havre » and leave the Wikipedia query intact.
        q = re.sub(r"^(?:[Ll]es? |[Ll]a |[Ll]')(?=[a-zà-öø-ÿ])", "", q)
    params = dict(
        q=q,
        format="json",
        language=lang,
        engines="bing,google,wikipedia",
        safesearch="1",
    )
    data = json.loads(await read(c, base + "/search", params, post=True))
    return [(e["url"], e["title"], e.get("content")) for e in data["results"][:15]]


async def wiki(c, q, lang):
    base = f"https://{lang}.wikipedia.org"
    data = json.loads(
        await read(c, base + "/w/rest.php/v1/search/page", dict(q=q, limit=1))
    )
    if not data["pages"]:
        return []
    page = data["pages"][0]
    key = quote(page["key"], safe="")
    if key in (".", ".."):
        return []
    summary = json.loads(await read(c, base + "/api/rest_v1/page/summary/" + key, {}))
    return [(base + "/wiki/" + key, page["title"], summary["extract"])]


async def news(c, q, lang):
    country = {"en": "US", "fr": "FR", "ru": "RU"}[lang]
    # The weekly feed ranks older stories ahead of today's headlines.
    # Both attempts share the provider deadline in lookup().
    for days in (1, 7):
        feed = await read(
            c,
            "https://news.google.com/rss/search",
            dict(q=f"{q} when:{days}d", hl=lang, gl=country, ceid=f"{country}:{lang}"),
        )
        items = fromstring(feed).findall("./channel/item")
        if items:
            return [
                (e.findtext("link"), e.findtext("title"), e.findtext("pubDate"))
                for e in items[:10]
            ]
    return []


async def weather(c, q, lang):
    data = json.loads(
        await read(
            c,
            "https://geocoding-api.open-meteo.com/v1/search",
            dict(name=q, count=1, language=lang),
        )
    )
    if not data.get("results"):
        return []
    place = data["results"][0]
    base = "https://api.open-meteo.com/v1/forecast"
    params = dict(
        latitude=place["latitude"],
        longitude=place["longitude"],
        timezone="auto",
        forecast_days=3,
        current="temperature_2m,precipitation,wind_speed_10m,cloud_cover",
        daily="temperature_2m_min,temperature_2m_max,precipitation_probability_max",
    )
    forecast = json.loads(await read(c, base, params))
    now = forecast["current"]
    days = forecast["daily"]
    facts = f"{now['time']} heure locale : {now['temperature_2m']} °C, précipitations {now['precipitation']} mm, vent {now['wind_speed_10m']} km/h, nuages {now['cloud_cover']} %. "
    for i, day in enumerate(days["time"]):
        facts += f"{day} : {days['temperature_2m_min'][i]} à {days['temperature_2m_max'][i]} °C, risque de précipitations {days['precipitation_probability_max'][i]} %. "
    return [
        (
            str(httpx.URL(base, params=params)),
            f"Open-Meteo · {place['name']}, {place.get('country', '')}",
            facts,
        )
    ]


async def lookup(kind, q, lang):
    if lang not in ("fr", "en", "ru"):
        raise ValueError("Unknown language")
    providers = {"weather": [weather], "news": [news], "search": [wiki, search]}[kind]
    bio = _BIO_QUERY.fullmatch(q) if kind == "search" and lang == "fr" else None
    async with httpx.AsyncClient(
        trust_env=False,
        follow_redirects=False,
        timeout=4,
        headers={
            "User-Agent": "GNM-Avatar-Studio/1.0 (personal voice assistant; local desktop) httpx"
        },
    ) as c:

        async def bounded(fn):
            try:
                async with asyncio.timeout(6):
                    terms = bio[1] if bio and fn is wiki else q
                    return await fn(c, terms, lang)
            except (
                httpx.HTTPError,
                TimeoutError,
                KeyError,
                ValueError,
                TypeError,
                IndexError,
                AttributeError,
                SyntaxError,
            ):
                return []

        groups = await asyncio.gather(*(bounded(fn) for fn in providers))
    # Never open result URLs. Filter unrelated first-word-only hits from engines.
    words = set(re.findall(r"\w{4,}", q.lower())) - {
        "avec",
        "pour",
        "dans",
        "quel",
        "quelle",
        "sont",
        "plus",
        "comment",
        "quels",
        "quelles",
    }
    results = {}
    for group in groups:
        for url, title, body in group:
            title = clean(title, 130)
            body = clean(body, 600)
            if not public_link(url) or not title or not body:
                continue
            if bio:
                tokens = re.findall(r"\w+", (title + " " + body).casefold())
                if not set(re.findall(r"\w+", bio[1].casefold())).issubset(tokens):
                    continue
            elif (
                kind == "search"
                and words
                and len(
                    words.intersection(re.findall(r"\w+", (title + " " + body).lower()))
                )
                < min(2, len(words))
            ):
                continue
            results.setdefault(url, dict(title=title, url=url, excerpt=body))
            if len(results) == 5:
                break
    if not results:
        raise ValueError(
            "Web search unavailable or no results found. Try a more specific question."
        )
    return list(results.values())

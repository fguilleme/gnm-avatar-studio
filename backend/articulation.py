"""Anatomical targets for GNM V4 OpenXR. These are not ARKit names."""


def target(symbol, lang):
    p = symbol.replace("ː", "").replace("ʲ", "")
    if lang in ("ja", "zh", "ko"):
        # Tone digits and vowel diacritics change the sound, not the broad pose.
        p = p.rstrip("12345").replace("̞", "").replace("ᵝ", "")
        p = {
            "ä": "a",
            "ɯ": "u",
            "tɕ": "tʃ",
            "tɕh": "tʃ",
            "dʑ": "dʒ",
            "ɴ": "ŋ",
            "ɑu": "aʊ",
            "ai": "aɪ",
            "ou": "oʊ",
            "ɻ": "ɹ",
        }.get(p, p)
    nasal = "̃" in p
    p = p.replace("̃", "")

    def pose(family, jaw, rounding=0, spread=0, funnel=0, tongue=0, press=0, tuck=0):
        w = {"jaw_drop": jaw}
        if tongue:
            w["tongue_up"] = tongue
        if rounding:
            w["jaw_thrust"] = rounding * 0.09
        for side in ("l", "r"):
            for name, value in [
                ("lip_pucker", rounding),
                ("lip_stretcher", spread),
                ("lip_pressor", press),
                ("lip_tightener", 0.11 if nasal else 0),
                ("lower_lip_depressor", jaw * 0.17),
            ]:
                if value:
                    w[name + "_" + side] = value
            if tuck:
                w["lip_suck_" + side + "b"] = tuck
                w["upper_lip_raiser_" + side] = 0.11
            if funnel:
                for k in "bt":
                    w["lip_funneler_" + side + k] = funnel
        return ("NASAL" if nasal else family), w

    if p in ("p", "b", "m"):
        return pose("MBP", 0, press=0.34 if p != "m" else 0.25)
    if p in ("v", "f", "ʋ"):
        return pose("FV", 0.06, tuck=0.29)
    if p in ("ʃ", "ʒ", "tʃ", "dʒ", "ɕ", "ʑ"):
        return pose("CH", 0.11, 0.26, funnel=0.18)
    if p in ("s", "z", "ts"):
        return pose("S", 0.065, spread=0.14)
    if p in ("t", "d", "n", "l", "θ", "ð", "ɾ"):
        return pose("DENTAL", 0.115, tongue=0.24 if p == "l" else 0.13)
    if p in ("j", "ɲ", "ʎ"):
        return pose("PALATAL", 0.115, spread=0.18, tongue=0.08)
    if p in ("k", "ɡ", "x", "ŋ"):
        return pose("VELAR", 0.165, tongue=0.05)
    if p in ("r", "ʁ", "ɹ"):
        return pose("R", 0.165, 0.055 if lang == "fr" else 0.15)
    if p in ("y", "ɥ"):
        return pose("U", 0.085, 0.46, funnel=0.12)
    if p in ("w", "u", "ʊ", "oʊ"):
        return pose("OU", 0.125, 0.56, funnel=0.25)
    if p in ("œ", "ø"):
        return pose("EU", 0.23 if p == "œ" else 0.15, 0.31, funnel=0.19)
    if p in ("o", "ɔ", "ɒ", "ɔɪ"):
        return pose("O", 0.285 if p == "ɔ" else 0.215, 0.32, funnel=0.3)
    if p in ("ɛ", "æ", "e", "eɪ"):
        return pose("E", 0.27 if p in ("ɛ", "æ") else 0.16, spread=0.205)
    if p in ("ɪ", "i", "ɨ", "ᵻ"):
        return pose("I", 0.107, spread=0.32)
    if p in ("a", "ɑ", "ɐ", "ʌ", "aʊ", "aɪ"):
        return pose("A", 0.33 if nasal else 0.415, 0.09 if nasal else 0)
    return pose("MID", 0.175)


def timeline(data):
    items = []
    end = 0
    for p in data["phonemes"]:
        if p["start"] > end:
            items.append(dict(family="REST", start=end, end=p["start"], weights={}))
        name, w = target(p["symbol"], data["language"])
        end = p["end"]
        items.append(
            dict(family=name, start=p["start"], end=end, weights=w, symbol=p["symbol"])
        )
    if end < data["duration"]:
        items.append(dict(family="REST", start=end, end=data["duration"], weights={}))
    return items

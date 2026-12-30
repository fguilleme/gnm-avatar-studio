"""Check real Hazel GLB in a narrow viewport; no service or audio required."""

import os
from io import BytesIO

import numpy as np
from PIL import Image
from playwright.sync_api import expect

from demo_browser import out, sandbox, sync_playwright


def check_hud(p, hud):
    p.wait_for_timeout(240)
    layout = hud.evaluate("""e => {
      const r=e.getBoundingClientRect(), a=document.querySelector('.talk-frame').getBoundingClientRect();
      const s=getComputedStyle(e.querySelector('strong')||e);
      return [parseFloat(s.fontSize), r.height, Math.abs(r.x+r.width/2-innerWidth/2),
              a.top-r.bottom, e.scrollWidth-e.clientWidth, e.innerText];
    }""")
    print("HUD", layout)
    font, height, offset, gap, overflow, text = layout
    assert font >= 18 and height <= 72 and offset < 2 and gap >= 8 and overflow <= 1, layout
    assert len(text.splitlines()) <= 2 and not any(k in text for k in ("Brow", "Smile", "#", "Queue", "none")), text


def check(b, base):
    p = b.new_page(viewport={"width": 390, "height": 844})
    p.set_default_timeout(12000)
    errors = []
    websockets = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("websocket", lambda ws: websockets.append(ws.url))
    p.goto(base + "/player?talk=1&demo=1")
    p.wait_for_selector("canvas[data-ready=true]")
    p.get_by_text("Freeze", exact=True).click()
    p.evaluate("document.querySelector('canvas').dataset.probe=''")

    def seek(t):
        p.get_by_label("Time", exact=True).evaluate(
            "(e,t)=>{e.value=t;e.dispatchEvent(new Event('input',{bubbles:true}))}", t
        )
        p.wait_for_timeout(220)
        return p.evaluate("document.querySelector('canvas').reaction")

    preview = p.get_by_label("Preview", exact=True)
    timer = p.get_by_label("Time", exact=True)
    p.screenshot(path=out / "opening.png")
    assert preview.input_value() == "listening", preview.input_value()
    assert timer.get_attribute("max") == "20000"
    assert preview.locator('option[value^="score:"]').count() >= 3
    questions = []
    for study in ("ask-worry", "ask-joy"):
        preview.select_option(study, timeout=1800)
        p.get_by_text("Freeze", exact=True).click()
        assert seek(6340)["phase"] == "thinking"
        early, late = seek(7200), seek(8580)
        assert early["phase"] == "speaking" and early["attitude"] == "curious"
        assert late["neck"] > 0.8 and not early["smile"]
        assert seek(7200)["cheek"] == early["cheek"]
        questions.append(early)
    worry, joy = questions
    assert worry["brow"] > joy["brow"] + 0.07, questions
    assert joy["cheek"] > worry["cheek"] + 0.07, questions
    style = p.get_by_label("Temperament", exact=True)
    for value in ("gentle", "reserved", "playful", "balanced"):
        style.select_option(value)
        start, finish = seek(8380), seek(8580)
        assert not finish["smile"] and finish["attitude"] == "curious"
        if value == "gentle":
            assert start["inner"] > 0.26 and finish["neck"] > late["neck"] + 0.4
        elif value == "reserved":
            assert start["gazeY"] < -0.12 and abs(finish["gazeY"]) < 0.04
            assert finish["neck"] < late["neck"] - 0.3
        elif value == "playful":
            assert finish["cheek"] > 0.12
        else:
            assert finish["neck"] == late["neck"]
    preview.select_option("thanks", timeout=1800)
    p.get_by_text("Freeze", exact=True).click()
    assert timer.get_attribute("max") == "9000"
    assert not seek(4600)["smile"]
    assert seek(5300)["phase"] == "listening"
    assert "Merci d’avoir cru en moi" in p.locator("output").inner_text()
    assert seek(6340)["phase"] == "thinking"
    spoken = seek(6900)
    assert spoken["phase"] == "speaking" and spoken["attitude"] == "restrained"
    assert "Merci beaucoup" in p.locator("output").inner_text()
    for value in ("reserved", "gentle", "playful", "balanced"):
        style.select_option(value)
        assert not seek(4600)["smile"]
        for onset in (5000, 6600):
            early, late, back = seek(onset + 300), seek(onset + 540), seek(onset + 900)
            assert abs(back["gazeY"]) < 0.08 and abs(back["gaze"]) < 0.08, back
            if value == "reserved":
                assert -0.41 < early["gazeY"] < -0.25 and late["gazeY"] < -0.17, early
            elif value == "gentle":
                assert abs(early["gazeY"]) < 0.07 and late["neck"] > 1.3, late
            elif value == "playful":
                assert abs(early["gaze"]) > 0.16 and abs(early["gazeY"]) < 0.07, early
            else:
                assert -0.27 < early["gazeY"] < -0.14, early
            assert seek(onset + 300)["gazeY"] == early["gazeY"]
    preview.select_option("delivery", timeout=1800)
    p.get_by_text("Freeze", exact=True).click()
    nervous = seek(800)
    assert nervous["gazeY"] < -0.14 and abs(nervous["gaze"]) > 0.2, nervous
    assert abs(seek(1340)["gaze"]) < 0.07
    assert seek(4840)["gazeY"] < -0.1
    thanks = seek(5180)
    assert abs(thanks["gazeY"]) < 0.06 and thanks["cheek"] > 0.30, thanks
    assert seek(6180)["phase"] == "thinking"
    assert seek(8640)["attitude"] == "thoughtful"
    assert seek(10280)["eye"] > seek(11680)["eye"] + 0.18
    release = seek(12320)
    assert release["closure"] > 0.55 and release["attitude"] == "relieved"
    # The background blink must not split the release into two closures.
    for t in (12640, 12720, 12760, 12800, 12840):
        assert seek(t)["closure"] > 0.85, t
    assert seek(12840)["inner"] > seek(12600)["inner"] + 0.07
    assert seek(13080)["inner"] < release["inner"]
    assert seek(13040)["closure"] < 0.12
    # Head tilt trails the brow and subsides before the next accent.
    def tilt(t):
        seek(t)
        return abs(p.evaluate("document.querySelector('canvas').sample[7]"))

    assert tilt(12160) < 0.1 and 0.45 < tilt(12440) < 1
    assert 2 < tilt(12840) < tilt(13040) < 3
    assert tilt(13680) < 0.1
    admire = seek(14640)
    assert admire["attitude"] == "admiring" and admire["neck"] > 1, admire
    assert admire["cheek"] > 0.29 and seek(15320)["neck"] < 0.25
    eager = seek(2700)
    for value in ("gentle", "reserved", "playful", "balanced"):
        style.select_option(value)
        glance, pause = seek(840), seek(1120)
        assert not glance["smile"] and not pause["smileR"]
        if value == "gentle":
            assert abs(glance["gazeY"]) < 0.07 and pause["neck"] > 1, pause
            assert glance["inner"] > nervous["inner"] + 0.12
        elif value == "reserved":
            assert glance["gazeY"] < -0.31 and pause["gazeY"] < -0.14, glance
            assert abs(seek(1390)["gazeY"]) < 0.06
        else:
            assert abs(glance["gaze"]) > 0.2 and abs(pause["gazeY"]) < 0.06
        first = seek(2700)
        assert first["phase"] == "listening" and first["neck"] > 0.6
        if value == "gentle":
            assert first["inner"] > eager["inner"] + 0.12
            assert first["smile"] < eager["smile"] * 0.68 and seek(3040)["smile"] > 0.35
        elif value == "reserved":
            assert first["gazeY"] < -0.12 and abs(seek(3260)["gazeY"]) < 0.06
            assert first["neck"] < eager["neck"] * 0.8
        elif value == "playful":
            assert abs(first["smile"] - first["smileR"]) > 0.18
            assert abs(seek(3120)["smile"] - seek(3120)["smileR"]) < 0.1
        else:
            assert first["inner"] == eager["inner"]
    assert seek(2940)["neck"] > 1.6
    assert seek(16520)["cheek"] > 0.35
    grin, aside = seek(16300), seek(16580)
    assert grin["brow"] > 0.14 and grin["smile"] > 0.1, grin
    assert aside["closure"] < 0.1 and aside["gaze"] < -0.3, aside
    assert abs(seek(17040)["gaze"]) < 0.08
    # The laugh leaves the lips before the cheeks. Both eyes brighten
    # before the question's lean, not under the reserved downward glance.
    trace, lifted = seek(18280), seek(18400)
    assert not trace["smile"] and trace["cheek"] > 0.1, trace
    assert lifted["eye"] > 0.38 and lifted["closure"] < 0.1, lifted
    assert seek(18720)["eye"] < 0.25
    look = seek(18800)
    assert abs(look["gaze"]) > 0.22 and look["closure"] < 0.1, look
    back = seek(19120)
    assert abs(back["gaze"]) < 0.06 and back["closure"] > 0.85, back
    assert look["inner"] < lifted["inner"] * 0.5, look
    assert back["inner"] > look["inner"] + 0.2 and not back["browR"], back
    assert seek(19320)["browR"] > 0.1
    assert seek(19000)["closure"] < 0.1 and seek(19320)["closure"] < 0.1
    assert seek(19120)["closure"] == back["closure"]
    style.select_option("reserved")
    assert seek(18400)["eye"] < 0.25 and seek(18720)["eye"] > 0.38
    style.select_option("balanced")
    assert seek(18520)["neck"] > 1.2
    assert seek(19600)["neck"] > seek(19160)["neck"] + 0.75
    assert seek(12320)["closure"] == release["closure"]
    preview.select_option("mixed", timeout=1800)
    p.get_by_text("Freeze", exact=True).click()
    laugh = seek(3000)
    assert laugh["gazeY"] < -0.2 and laugh["cheek"] > 0.3, laugh
    assert abs(seek(3360)["gazeY"]) < 0.08
    assert seek(4680)["smile"] < 0.06
    release = seek(5000)
    assert release["brow"] > 0.12 and release["smile"] > 0.2, release
    doubt = seek(8440)
    assert doubt["inner"] > 0.22 and not doubt["smile"], doubt
    caption = p.locator("output")
    assert caption.inner_text().startswith("Listening · ")
    assert seek(9600)["phase"] == "thinking"
    assert caption.inner_text().startswith("Thinking · ")
    reply = seek(12560)
    assert caption.inner_text().startswith("Speaking · ")
    seek(3000)
    assert caption.inner_text().startswith("Listening · ")
    assert reply["phase"] == "speaking" and reply["gazeY"] < -0.18, reply
    assert seek(15460)["smile"] < 0.06 and seek(15900)["smile"] > 0.08
    support = seek(18960)
    assert support["inner"] > 0.18
    for value in ("gentle", "reserved", "playful", "balanced"):
        style.select_option(value)
        assert not seek(2180)["smile"]
        opening = seek(2700)
        jaw = p.evaluate("document.querySelector('canvas').sample[3]")
        if value in ("gentle", "reserved"):
            assert jaw < 0.035, jaw
        shared = seek(3000)
        assert shared["phase"] == "listening" and shared["cheek"] > 0.3
        if value == "gentle":
            assert opening["closure"] < 0.32 and opening["inner"] > 0.2, opening
            assert shared["neck"] > 1 and abs(shared["gazeY"]) < 0.06, shared
        elif value == "reserved":
            assert opening["smile"] < 0.2 and shared["gazeY"] < -0.3, opening
            assert abs(shared["gaze"]) < 0.15, shared
        elif value == "playful":
            assert abs(opening["smile"] - opening["smileR"]) > 0.22, opening
            assert abs(shared["gaze"]) > 0.25 and abs(shared["gazeY"]) < 0.06, shared
        else:
            assert shared["gazeY"] == laugh["gazeY"]
        contact = seek(3360)
        assert abs(contact["gaze"]) < 0.08 and abs(contact["gazeY"]) < 0.08, contact
        # A scare subsides before either corner smiles, even in Playful.
        easing, eased = seek(4700), seek(5000)
        assert easing["brow"] > 0.18 and max(easing["smile"], easing["smileR"]) < 0.06, easing
        assert eased["smile"] > 0.1 and eased["brow"] > 0.12, eased
        if value == "gentle":
            assert easing["closure"] < 0.4 and abs(easing["gazeY"]) < 0.08, easing
            assert eased["neck"] > 1.3, eased
        elif value == "reserved":
            assert easing["closure"] < 0.7 and easing["gazeY"] < -0.24, easing
            assert seek(4850)["smile"] < 0.06 and abs(seek(5240)["gazeY"]) < 0.08
        else:
            assert easing["closure"] > 0.85 and abs(eased["neck"]) < 0.1, easing
        first, held = seek(8100), seek(8400)
        assert held["phase"] == "listening" and held["attitude"] == "concerned"
        assert not held["smile"] and not held["smileR"] and held["inner"] > 0.22, held
        if value == "gentle":
            assert held["neck"] > 1.4 and held["inner"] > doubt["inner"] + 0.12, held
            assert abs(first["gazeY"]) < 0.08, first
        elif value == "reserved":
            assert first["gazeY"] < -0.24 and first["press"] > 0.14, first
            returned = seek(8700)
            assert abs(returned["gazeY"]) < 0.08 and returned["press"] < 0.04, returned
        else:
            assert abs(first["gazeY"]) < 0.08 and abs(held["neck"]) < 0.1, held
        start, chuckle = seek(12320), seek(12560)
        assert chuckle["attitude"] == "amused" and chuckle["smile"] > 0.08
        if value == "gentle":
            assert start["closure"] < 0.32 and chuckle["neck"] > 1, chuckle
            assert abs(chuckle["gazeY"]) < 0.08
        elif value == "reserved":
            assert start["smile"] < 0.06 and chuckle["gazeY"] < -0.14, start
            assert abs(chuckle["gaze"]) < 0.15
        elif value == "playful":
            assert abs(chuckle["gaze"]) > 0.25 and abs(chuckle["gazeY"]) < 0.08
        else:
            assert chuckle["gazeY"] == reply["gazeY"]
        back = seek(13080)
        assert abs(back["gaze"]) < 0.08 and abs(back["gazeY"]) < 0.08, back
        early, serious = seek(13740), seek(13960)
        assert early["smile"] < 0.02 and early["inner"] > 0.25, early
        assert serious["brow"] > 0.35 and abs(seek(14480)["gazeY"]) < 0.08, serious
        if value == "gentle":
            assert serious["neck"] > 1.6 and abs(serious["gazeY"]) < 0.06, serious
        elif value == "reserved":
            assert serious["gazeY"] < -0.21, serious
        first, settled = seek(15460), seek(15840)
        assert first["attitude"] == "relieved"
        assert not first["smile"] and not first["smileR"]
        assert settled["smile"] > 0.04, settled
        if value == "gentle":
            assert first["closure"] < 0.35 and settled["neck"] > 0.8, settled
        elif value == "reserved":
            assert first["closure"] < 0.47 and first["gazeY"] < -0.2, first
            assert abs(seek(16040)["gazeY"]) < 0.07 and -1 < settled["neck"] < 0
        else:
            assert first["closure"] > 0.65 and settled["neck"] < -1
        glance, pause = seek(18720), seek(18960)
        assert pause["phase"] == "speaking" and pause["attitude"] == "hesitant"
        assert not pause["smile"] and not pause["smileR"]
        if value == "gentle":
            assert abs(glance["gazeY"]) < 0.09 and pause["neck"] > 1, pause
            assert pause["inner"] > support["inner"] + 0.1
        elif value == "reserved":
            assert pause["gazeY"] < -0.2 and abs(seek(19360)["gazeY"]) < 0.09, pause
        else:
            assert pause["inner"] == support["inner"] and not pause["neck"]
    assert seek(3000)["gazeY"] == laugh["gazeY"]
    preview.select_option("connection", timeout=1800)
    p.get_by_text("Freeze", exact=True).click()
    setback = seek(960)
    assert setback["press"] > 0.18 and setback["gazeY"] < -0.2 and not setback["smile"], setback
    assert seek(3040)["neck"] < -1
    soft = seek(4680)
    assert soft["closure"] > 0.34 and soft["smile"] < 0.13, soft
    assert seek(5100)["neck"] > 1.5 and seek(5100)["smile"] > 0.2
    held = seek(5360)
    assert 0.16 < held["smile"] < 0.22 and held["smileR"] > 0.13, held
    assert not held["press"] and seek(5840)["smile"] < 0.07
    assert seek(8240)["attitude"] == "disappointed" and seek(8240)["gazeY"] < -0.14
    assert seek(12600)["attitude"] == "proud" and seek(12600)["neck"] < -1
    assert seek(16600)["attitude"] == "tender" and seek(16600)["neck"] > 1
    # Affection: the shy glance must still be visible after the blink.
    for onset in (4400, 16000):
        style.select_option("balanced")
        open_eyes = seek(onset + 540)
        assert open_eyes["inner"] > 0.4 and open_eyes["closure"] < 0.17, open_eyes
        assert seek(onset + 700)["cheek"] > seek(onset + 1320)["cheek"] + 0.1
        style.select_option("gentle")
        soft = seek(onset + 540)
        assert soft["inner"] > open_eyes["inner"] + 0.07 and soft["closure"] < 0.17
        style.select_option("reserved")
        dip = seek(onset + 540)
        assert dip["gazeY"] < -0.2 and dip["closure"] < 0.17, dip
        assert abs(seek(onset + 960)["gazeY"]) < 0.08
    style.select_option("balanced")
    # Same questioning brow after pride and affection, but the latter
    # releases the cheeks later, without extending the spoken smile.
    direct, warm = seek(14280), seek(18280)
    assert warm["attitude"] == direct["attitude"] == "curious"
    assert warm["cheek"] > 0.14 and not direct["cheek"], (direct, warm)
    assert warm["browR"] < direct["browR"] * 0.5 and not warm["smile"]
    trailing = seek(18540)["cheek"]
    style.select_option("gentle")
    assert seek(18540)["cheek"] > trailing + 0.05
    assert not seek(18960)["cheek"]
    style.select_option("balanced")
    assert seek(960)["press"] == setback["press"]
    preview.select_option("nuances", timeout=1800)
    p.get_by_text("Freeze", exact=True).click()
    focus = seek(1360)
    assert focus["gazeY"] < -0.09 and not focus["neck"], focus
    assert seek(1780)["neck"] > 1.6 and abs(seek(1780)["gazeY"]) < 0.08
    assert seek(3040)["eye"] < 0.25
    fear = seek(3780)
    assert fear["eye"] > 0.35 and fear["neck"] < -1.2, fear
    assert abs(seek(4260)["neck"]) < 0.5
    assert seek(5200)["smile"] == 0
    assert seek(6020)["smile"] > 0.22
    assert seek(8180)["nose"] > 0.3
    assert seek(9840)["nose"] == 0
    surprise = seek(12540)
    assert surprise["neck"] < -1.3 and seek(12880)["smile"] > 0.35, surprise
    # The base animation blinks over the held smile. Check the visible
    # glance after reopening, not just the eyeball under the closed lid.
    assert seek(14100)["browR"] > 0.14
    held, aside = seek(14380), seek(14540)
    assert held["cheek"] > 0.65 and held["smile"] < 0.25, held
    assert aside["closure"] < 0.1 and aside["gaze"] > 0.25, aside
    assert abs(seek(14840)["gaze"]) < 0.08
    assert seek(8180)["nose"] > 0.3
    tense = seek(16880)
    assert not tense["smile"] and abs(tense["gaze"]) > 0.24, tense
    assert abs(seek(17200)["gaze"]) < 0.08
    assert seek(17500)["press"] < seek(17200)["press"] * 0.55
    preview.select_option("continuity", timeout=1800)
    p.get_by_text("Freeze", exact=True).click()
    glance = seek(2800)
    assert abs(glance["gaze"]) > 0.22 and glance["neck"] == 0, glance
    waiting = seek(4560)
    assert waiting["brow"] > 0.12 and waiting["neck"] > 1, waiting
    assert seek(6200)["neck"] < 0
    assert seek(15600)["neck"] > 3
    assert seek(4560)["neck"] == waiting["neck"]
    assert seek(5320)["smile"] == 0
    mixed = seek(5960)
    assert mixed["smile"] > 0.25 and mixed["brow"] > 0.09, mixed
    assert seek(6540)["brow"] < 0.02
    assert seek(15600)["smile"] == 0
    assert seek(5960)["brow"] == mixed["brow"]
    preview.select_option("variations", timeout=1800)
    p.get_by_text("Freeze", exact=True).click()
    times = (940, 7540, 14140)
    variants = [seek(t) for t in times]
    assert all(r["attitude"] == "relieved" and r["drops"] == 0 for r in variants)
    assert max(r["closure"] for r in variants) > 0.75
    assert min(r["closure"] for r in variants) < 0.2
    for t, prior in reversed(list(zip(times, variants))):
        assert seek(t)["closure"] == prior["closure"]
    preview.select_option("afterglow", timeout=1800)
    p.get_by_text("Freeze", exact=True).click()
    assert timer.get_attribute("max") == "25200"
    assert seek(5800)["smile"] > 0.35
    end = seek(6640)
    assert end["phase"] == "thinking" and end["smile"] < 0.24, end
    assert end["brow"] < 0.14, end
    assert end["decision"] == "current clause" and end["cheek"] > 0.22, end
    assert seek(7120)["smile"] == 0 and seek(7120)["cheek"] > 0.12
    assert seek(8260)["cheek"] == 0
    assert seek(9020)["turn"] == 2 and seek(9020)["phase"] == "listening"
    worried = seek(15120)
    assert worried["inner"] > 0.22 and worried["smile"] == 0, worried
    assert seek(22000)["smile"] == 0
    assert seek(22720)["smile"] > 0.2
    quiet = seek(23920)
    assert quiet["turn"] == 3 and quiet["cheek"] > 0.08 and quiet["smile"] == 0, quiet
    assert seek(6640)["cheek"] == end["cheek"]
    preview.select_option("contrasts", timeout=1800)
    p.get_by_text("Freeze", exact=True).click()
    assert seek(1000)["smile"] == 0
    assert seek(1580)["smile"] > 0.4
    peak = seek(1700)
    assert peak["closure"] > 0.85 and peak["gesture"] == "none", peak
    assert p.evaluate("document.querySelector('canvas').sample[6]") > 4
    bounce = seek(2060)
    assert bounce["closure"] < 0.4 and bounce["cheek"] > 0.55 and bounce["smile"] > 0.35
    assert p.evaluate("document.querySelector('canvas').sample[6]") < -3
    assert abs(seek(5380)["gaze"]) > 0.25 and seek(5740)["smile"] == 0
    assert timer.get_attribute("max") == "12000"
    assert seek(9000)["smile"] == 0
    held = seek(9860)
    assert held["press"] > 0.2 and held["cheek"] > 0.35 and held["smile"] < 0.2, held
    assert seek(1700)["closure"] == peak["closure"]
    assert seek(9860)["press"] == held["press"]
    preview.select_option("score:nervous")
    first = seek(800)
    assert first["smile"] > 0.35 and first["smileR"] < 0.05, first
    assert seek(1880)["smileR"] > 0.2 and seek(1880)["smile"] < 0.05
    preview.select_option("score:mask")
    assert seek(1240)["inner"] > 0.55 and seek(1240)["smile"] > 0.21
    assert seek(2120)["closure"] > 0.9 and seek(2120)["smile"] < 0.05
    preview.select_option("score:distrust")
    assert seek(440)["eye"] > 0.55 and seek(1640)["browR"] > 0.23
    preview.select_option("score:relief")
    expect(p.get_by_text("Freeze", exact=True)).to_be_visible()
    assert seek(600)["eye"] > 0.35
    tense = seek(1500)
    assert tense["brow"] > 0.4 and tense["smile"] < 0.05
    mixed = seek(2400)
    assert mixed["brow"] > 0.15 and mixed["smile"] > 0.18, mixed
    assert seek(3340)["smile"] > mixed["smile"]
    assert seek(2400)["smile"] == mixed["smile"]
    p.get_by_label("Half speed").check()
    p.get_by_label("Intensity", exact=True).fill("0")
    assert seek(2400)["smile"] < 0.05
    p.get_by_label("Intensity", exact=True).fill("1")
    p.set_viewport_size({"width": 360, "height": 640})
    seek(2400)
    assert p.evaluate("document.querySelector('.simulation').scrollWidth <= document.querySelector('.simulation').clientWidth")
    p.screenshot(path=out / "complex-short.png")
    upload = p.locator('.simulation input[type="file"]')
    upload.set_input_files(dict(name="bad.json", mimeType="application/json", buffer=b'[[0,"__proto__","face",1,100,100,100]]'))
    expect(p.get_by_text("Invalid · Retry")).to_be_visible()
    assert preview.input_value() == "score:relief"
    upload.set_input_files(dict(name="ok.json", mimeType="application/json", buffer=b'[[0,"happy","mouth",0.8,100,300,200]]'))
    expect(preview).to_have_value("score:custom")
    assert seek(200)["smile"] > 0.4
    take = b'{"format":"gnm-motion-1","channels":["jaw","roll","smileL"],"frames":[[0,0,0],[0.4,12,0.3]]}'
    upload.set_input_files(dict(name="capture.json", mimeType="application/json", buffer=b" " * 17000 + take))
    optical = p.get_by_label("Articulation", exact=True)
    expect(optical).to_be_checked(timeout=2500)
    assert abs(seek(20)["smile"] - 0.15) < 0.001
    assert p.evaluate("document.querySelector('canvas').sample[3]") == 0.2
    optical.uncheck()
    assert abs(seek(40)["smile"] - 0.3) < 0.001
    assert p.evaluate("document.querySelector('canvas').sample[3]") == 0
    assert p.evaluate("document.querySelector('canvas').sample[7]") == 12
    assert p.evaluate("document.querySelector('.simulation').scrollWidth <= document.querySelector('.simulation').clientWidth")
    p.set_viewport_size({"width": 390, "height": 844})
    preview.select_option("listening")
    p.get_by_text("Freeze", exact=True).click()
    p.get_by_text("Play", exact=True).click()
    p.wait_for_function("document.querySelector('[aria-label=Time]').valueAsNumber>700")
    p.get_by_text("Freeze", exact=True).click()
    expect(p.locator("output")).to_contain_text("Listening")
    for t, gesture in [(2600, "single_nod"), (5100, "head_tilt"),
                       (8300, "head_tilt"), (12500, "single_nod"), (16900, "nod")]:
        frame = seek(t)
        assert frame["phase"] == "listening" and frame["active"] and not frame["drops"], frame
        assert frame["gesture"] == gesture, (t, frame)
        angles = p.evaluate("document.querySelector('canvas').sample.slice(5,8)")
        print(t, frame["attitude"], gesture, angles)
        if gesture.endswith("nod"):
            assert -10 < angles[1] < -4.5
        if t == 8300:
            assert frame["smile"] < 0.01
        p.screenshot(path=out / f"listening-{t}.png")
    p.set_viewport_size({"width": 390, "height": 642})
    seek(2600)
    p.screenshot(path=out / "listening-short.png")
    assert p.evaluate("""() => {
      const area = document.querySelector('.talk-frame').getBoundingClientRect();
      const panel = document.querySelector('section').getBoundingClientRect();
      return area.height > 260 && area.bottom <= panel.top && panel.bottom <= innerHeight;
    }"""), "simulation panel overlaps portrait"
    p.set_viewport_size({"width": 390, "height": 844})
    frozen = timer.input_value()
    p.wait_for_timeout(260)
    assert timer.input_value() == frozen
    assert seek(19880)["phase"] == "listening"
    p.get_by_text("Play", exact=True).click()
    p.wait_for_function("document.querySelector('[aria-label=Time]').valueAsNumber < 3000", timeout=2600)
    p.get_by_text("Freeze", exact=True).click()
    preview.select_option("face:attentive")
    expect(p.get_by_text("Play", exact=True)).to_be_visible()
    preview.select_option("listening")
    expect(p.get_by_text("Freeze", exact=True)).to_be_visible()
    preview.select_option("story")
    before = seek(5900)
    hud = p.locator("main.player > [data-reaction-debug]")
    assert hud.count() == 0
    debug = p.get_by_label("Diagnostics", exact=True)
    debug.check(timeout=2200)
    expect(hud).to_contain_text("concerned")
    # During a gesture, its name replaces the engine to keep two short lines.
    expect(hud).to_contain_text("listening · head tilt")
    assert hud.evaluate(
        "e => getComputedStyle(e).pointerEvents === 'none' && e.getBoundingClientRect().right <= innerWidth"
    )
    p.screenshot(path=out / "demo-debug.png")
    check_hud(p, hud)
    assert before["brow"] > 0.36 and before["smile"] < 0.01, before
    assert seek(7620)["brow"] < 0.05  # recoil must not fight the knitted brow
    assert seek(8600)["brow"] > before["brow"]
    expect(hud).to_contain_text("listening · simulation")
    assert 0.24 < seek(9700)["smile"] < 0.4
    assert seek(12600)["smile"] > 0.58
    expect(hud).to_contain_text("happy")
    expect(hud).to_contain_text("+ relieved")
    p.screenshot(path=out / "demo-blend.png")
    check_hud(p, hud)
    p.set_viewport_size({"width": 360, "height": 640})
    check_hud(p, hud)
    p.screenshot(path=out / "demo-blend-short.png")
    p.set_viewport_size({"width": 390, "height": 844})
    assert seek(17800)["attitude"] == "curious"
    expect(hud).to_contain_text("+ relieved")
    seek(5900)
    expect(hud).not_to_contain_text("+ relieved")
    debug.uncheck()
    assert hud.count() == 0
    assert seek(16400)["attitude"] == "relieved"
    assert seek(17800)["attitude"] == "curious"
    p.get_by_label("Historical").check()
    assert seek(5900)["brow"] < before["brow"]
    p.get_by_label("Historical").uncheck()
    assert seek(5900)["brow"] == before["brow"]
    intensity = p.get_by_label("Intensity", exact=True)
    intensity.press("Home")
    assert seek(5900)["brow"] == 0
    intensity.press("End")
    assert intensity.input_value() == "2"
    assert seek(5900)["brow"] > before["brow"]
    intensity.fill("1")
    assert seek(5900)["brow"] == before["brow"]
    p.screenshot(path=out / "demo-concern.png")
    select = p.get_by_label("Preview", exact=True)

    # Equal seed, 900 ms, same camera, no tilt or gesture. Compare actual
    # Hazel pixels (not the event, controller or HUD) in two separate regions.
    def portrait(name):
        # Record the rendered transition while selecting the frozen preset.
        samples = select.evaluate(
            """async (e,n) => {
          e.value = 'face:'+n; e.dispatchEvent(new Event('change',{bubbles:true}));
          const c = document.querySelector('canvas'), start = performance.now(), values=[];
          do {
            await new Promise(requestAnimationFrame);
            if(c.reaction.attitude===n) values.push(c.reaction.smile);
          } while(performance.now()-start < 510);
          return values;
        }""",
            name,
        )
        assert samples, name
        if name == "happy":
            assert any(0.1 < s < 0.65 for s in samples), samples
            assert samples[-1] > 0.7
        return np.asarray(
            Image.open(BytesIO(p.screenshot())).convert("RGB"), dtype=float
        )

    neutral = portrait("neutral")
    for face in ("concerned", "happy"):
        delta = np.abs(portrait(face) - neutral).mean(axis=-1)
        eyes, mouth = delta[315:413, 90:300], delta[466:532, 117:272]
        changed = (int((eyes > 12).sum()), int((mouth > 12).sum()))
        print(face, "eye / mouth pixels", changed, flush=True)
        assert changed[0] > 900 and changed[1] > 650, (face, changed)

    items = select.locator("option").evaluate_all("a=>a.map(e=>e.value)")
    catalogue = [k for k in items if k.startswith(("face:", "gesture:"))]
    for key in catalogue:
        select.select_option(key)
        p.wait_for_timeout(40)
    assert not errors and not websockets, (errors, websockets)
    print(
        len(catalogue),
        "catalogue entries; deterministic seek and playback; no sockets",
        flush=True,
    )
    p.goto(base + "/player?talk=1")
    p.wait_for_selector("canvas[data-ready=true]")
    p.wait_for_selector("[data-connected=true]")
    for i in range(2):
        p.locator(".talktop summary").first.click()
        preset = p.get_by_label("Presence", exact=False)
        if not i:
            debug.check()
            expect(p.locator(".reaction-details")).to_contain_text("Brow")
            p.locator(".talktop summary").first.click()
            expect(hud).to_contain_text("idle")
            p.screenshot(path=out / "player-debug.png")
            check_hud(p, hud)
            p.set_viewport_size({"width": 390, "height": 642})
            check_hud(p, hud)
            shot = p.screenshot(path=out / "player-debug-short.png")
            # The bundled avatar's copper hair must clear the readout.
            pixels = np.asarray(Image.open(BytesIO(shot)).convert("RGB"), dtype=float)
            bottom = round(hud.bounding_box()["y"] + hud.bounding_box()["height"])
            strip = pixels[bottom:bottom + 7, 126:265]
            assert (strip[:, :, 0] - strip[:, :, 2]).max() < 24
            p.set_viewport_size({"width": 390, "height": 844})
            p.locator(".talktop summary").first.click()
            debug.uncheck()
            assert hud.count() == 0
            preset.select_option(label="Expressive")
            gains = [
                p.get_by_role("slider", name=k)
                for k in ("Listening", "Speaking", "Gestures")
            ]
            assert [g.input_value() for g in gains] == ["1.75", "1.55", "1.5"]
            expect(p.get_by_text("Settings shared on this server.", exact=False)).to_be_visible()
            p.reload()
            p.wait_for_selector("canvas[data-ready=true]")
            p.wait_for_selector("[data-connected=true]")
            p.locator(".talktop summary").first.click()
            assert preset.locator("option:checked").inner_text() == "Expressive"
            assert [g.input_value() for g in gains] == ["1.75", "1.55", "1.5"]
            gains[0].press("End")
            assert gains[0].input_value() == "2" and preset.input_value() == ""
            preset.select_option("0.6")
            p.get_by_label("End silence").select_option("2100")
            expect(p.get_by_text("Settings shared on this server.", exact=False)).to_be_visible()
            p.reload()
            p.wait_for_selector("canvas[data-ready=true]")
            p.wait_for_selector("[data-connected=true]")
        else:
            assert (
                preset.input_value() == "0.6"
                and p.get_by_label("End silence").input_value() == "2100"
            )
            p.get_by_text("Reset reactions", exact=True).click()
            assert (
                preset.input_value() == "1"
                and p.get_by_label("End silence").input_value() == "1300"
            )
    assert not errors, errors
    p.close()


if __name__ == "__main__":
    with sandbox() as base, sync_playwright() as pw:
        b = (
            pw.webkit.launch(executable_path=os.environ["WK_BIN"])
            if os.getenv("WK_BIN")
            else pw.chromium.launch(
                args=[
                    "--use-angle=vulkan",
                    "--enable-features=Vulkan",
                    "--ignore-gpu-blocklist",
                    "--disable-vulkan-surface",
                ]
            )
        )
        check(b, base)
        b.close()

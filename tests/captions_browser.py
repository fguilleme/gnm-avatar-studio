"""Exercise multiline captions on the actual Hazel Player without submitting a turn."""

import os
from contextlib import nullcontext
from PIL import Image
from statistics import median
from demo_browser import sandbox, out, sync_playwright

TEXT = (
    "Quand on passe du temps ensemble, il y a toujours un détail qui me revient. "
    "Je repense à nos conversations, aux promenades et aux moments partagés. "
    "Parfois on commence par une toute petite question et on finit par refaire le monde. "
    "Voilà la dernière ligne."
)
INIT = """
window.WebSocket=class extends WebSocket {
 constructor(...args){super(...args);if(this.url.endsWith('/conversation'))window.testTalk=this}
 send(data){
   if (typeof data==='string') {
     const type=JSON.parse(data).type;
     if (['client.ready','avatar.select','interrupt'].includes(type)) super.send(data);
     if (type==='user.speech.ended') window.endSent=true;
   } else if(data instanceof Blob && window.endSent) window.wavSent=data.size;
 }
};
window.reply=text=>testTalk.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'assistant.response.completed',seq:++window.testSeq,turn:40,text})}));
window.testSeq=10000;
// Only exercise the UI: no audio backend or microphone needed in WebKit.
const track={enabled:true, muted:false, stop(){}};
Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia: async()=>({
  getTracks:()=>[track], getAudioTracks:()=>[track]
})}});
window.AudioContext=class {
  state='running'; sampleRate=48000; audioWorklet={addModule:async()=>{}};
  async resume(){} async close(){} createMediaStreamSource(){return {connect(){}}}
};
window.AudioWorkletNode=class {port={close(){}}; constructor(){window.micPort=this.port} disconnect(){}};
window.feedMic=value=>micPort.onmessage({data:new Int16Array(3200).fill(value).buffer});
window.transcript=(type,text)=>testTalk.dispatchEvent(new MessageEvent('message',{
  data:JSON.stringify({type,seq:++window.testSeq,turn:40,text})
}));

"""


def capture(page, path, w, h):
    # WebKit may composite the background alone just after a canvas resize.
    for _ in range(10):
        page.screenshot(path=path)
        image = Image.open(path).convert("RGB")
        if image.size == (w, h) and image.getpixel((w // 2, h // 3))[0] > 120:
            return image
        page.wait_for_timeout(120)
    raise AssertionError(f"Hazel not painted: {path}")


def check(browser, base, *, turn=False):
    p = browser.new_page(
        viewport={"width": 390, "height": 642},
        is_mobile=True,
        has_touch=True,
        service_workers="block",
    )
    p.set_default_timeout(12000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.add_init_script(INIT)
    p.goto(base + "/player?talk=1&id=c0ffee00000040008000000000000001")
    p.wait_for_selector("canvas[data-ready=true]")
    p.wait_for_selector(".talk [data-connected=true]")
    p.evaluate("document.fonts.ready")
    p.get_by_label("Hands-free", exact=True).click()
    p.wait_for_selector("meter", state="attached")
    p.wait_for_timeout(350)
    if turn:
        # The microphone transcript must never run the reply reader, even if
        # the model is slow or echoes exactly what the user said.
        paragraph = p.locator(".talk p")
        p.evaluate("feedMic(4096)")
        p.evaluate("s=>transcript('transcription.partial',s)", TEXT[:-25])
        p.wait_for_selector('.talk p[data-preview="true"]')
        p.evaluate("for(let i=0;i<7;i++) feedMic(0)")
        assert p.evaluate("window.wavSent > 44"), "turn not sent on end of speech"
        p.wait_for_selector('.talk p[data-preview="false"]')
        bottom = "e=>e.scrollHeight>e.clientHeight && e.scrollHeight-e.clientHeight-e.scrollTop<=1"
        assert paragraph.evaluate(bottom), "partial rewound while transcribing"
        p.evaluate("s=>transcript('transcription.completed',s)", TEXT)
        p.wait_for_function(
            "s=>document.querySelector('.talk p').textContent===s", arg=TEXT
        )
        assert paragraph.evaluate(bottom), "final transcript rewound to first line"
        paragraph.evaluate("e=>e.scrollTop=0")
        p.wait_for_timeout(3200)
        assert paragraph.evaluate("e=>e.scrollTop===0"), "reply timer moved user transcript"
        paragraph.evaluate("e=>e.scrollTop=e.scrollHeight")
        p.evaluate("text=>reply(text)", TEXT)
        p.wait_for_function("document.querySelector('.talk p').scrollTop===0")
        print("PASS: sent WAV, transcript at end, manual scroll, identical reply reset")
        p.close()
        assert not errors, errors
        return
    failures = []
    for w, h in [
        (390, 642),
        (375, 600),
        (320, 568),
        (390, 844),
        (430, 740),
        (768, 1024),
        (1280, 800),
    ]:
        p.set_viewport_size(dict(width=w, height=h))
        p.wait_for_timeout(300)
        suffix = f"{w}-{h}"
        p.evaluate('reply("Bonjour !")')
        p.wait_for_function(
            "document.querySelector('.talk p')?.textContent==='Bonjour !'"
        )
        image = capture(p, out / (suffix + "-short.png"), w, h)
        reference = int(
            p.locator(".talk p").evaluate(
                "el=>(el.closest('.caption-box')||el).getBoundingClientRect().top"
            )
        )
        p.evaluate("text=>reply(text)", TEXT)
        p.wait_for_function(
            "document.querySelector('.talk p')?.textContent.includes('dernière ligne')"
        )
        p.wait_for_timeout(100)
        capture(p, out / (suffix + "-long.png"), w, h)
        rect = p.evaluate(
            """()=>{const el=document.querySelector('.talk p'),r=el.getBoundingClientRect(),s=getComputedStyle(el),f=document.querySelector('.talk form').getBoundingClientRect();return {top:(el.closest('.caption-box')||el).getBoundingClientRect().top,lines:(el.clientHeight-parseFloat(s.paddingTop)-parseFloat(s.paddingBottom))/parseFloat(s.lineHeight),full:el.scrollHeight,shown:el.clientHeight,form:f.bottom,scroll:s.overflowY,width:document.documentElement.scrollWidth}}"""
        )
        print(suffix, rect, flush=True)
        # In a short-caption reference frame Hazel's chin casts a dark
        # horizontal shadow on her neck. Find the last downward drop
        # below her mouth and require room for it above the long caption.
        y_limit = reference - 4

        def red(y):
            return median(image.getpixel((w // 2 + x, y))[0] for x in range(-9, 10, 3))

        dy = max(5, int(min(h, w / 0.72) * 0.024))
        # Last shadow following a bright band (not the lip crease).
        peaks = [
            j
            for j in range(round(h * 0.54), y_limit)
            if 90 < red(j) < 180 and red(j - 2 * dy) > 200
        ]
        assert peaks, (w, h, "chin not found")
        y = min(range(max(peaks) - dy, min(y_limit, max(peaks) + dy)), key=red)
        gap = rect["top"] - y
        print("shadow", y, "clearance", round(gap, 1), flush=True)
        if gap < 8:
            failures.append(suffix + ": chin covered")
        if rect["form"] > h or rect["width"] > w:
            failures.append(suffix + ": controls overflow")
        if abs(rect["lines"] - round(rect["lines"])) > 0.04:
            failures.append(suffix + ": partial line")
        p.locator(".talk p").evaluate("el=>el.scrollTop=el.scrollHeight")
        assert p.locator(".talk p").evaluate(
            "el=>el.scrollTop+el.clientHeight>=el.scrollHeight-1"
        )
        assert p.locator(".talk p").text_content() == TEXT
        p.evaluate("text=>reply(text)", TEXT + " Nouvelle réponse.")
        p.wait_for_function(
            "document.querySelector('.talk p')?.textContent.endsWith('Nouvelle réponse.')"
        )
        assert p.locator(".talk p").evaluate("el=>el.scrollTop") == 0
    # No audio: show the start, then reveal all lines without a gesture.
    p.set_viewport_size(dict(width=390, height=642))
    p.evaluate("text=>reply(text)", TEXT)
    paragraph = p.locator(".talk p")
    p.wait_for_function(
        "document.querySelector('.talk p')?.textContent.endsWith('dernière ligne.')"
    )
    assert paragraph.evaluate("p=>p.scrollTop===0 && p.scrollHeight>p.clientHeight")
    p.wait_for_function("document.querySelector('.talk p').scrollTop > 0", timeout=5000)
    print(
        "automatic scroll",
        paragraph.evaluate("p=>[p.scrollTop,p.scrollHeight-p.clientHeight]"),
    )
    assert paragraph.evaluate(
        "p=>p.scrollTop>0 && p.scrollTop<p.scrollHeight-p.clientHeight"
    ), "no progressive scroll"
    p.wait_for_function(
        "()=>{const p=document.querySelector('.talk p');return p.scrollTop+p.clientHeight>=p.scrollHeight-1}",
        timeout=12000,
    )
    p.screenshot(path=out / "automatic-end.png")
    # Browser chrome can change the line count without changing the text.
    # Rotation also rewraps the same caption in a wider/narrower panel.
    for width, height in [(390, 568), (844, 390), (320, 568), (390, 642)]:
        p.set_viewport_size(dict(width=width, height=height))
        p.wait_for_timeout(500)
        gap = paragraph.evaluate("p=>p.scrollHeight-p.clientHeight-p.scrollTop")
        print("after resize", width, height, "hidden px", gap, flush=True)
        p.screenshot(path=out / f"end-{width}-{height}.png")
        if abs(gap) > 1:
            failures.append(f"{width}-{height}: last line lost on resize ({gap}px)")
    # A user who scrolls back to read should not be pulled to the end.
    p.evaluate("text=>reply(text)", TEXT + " Encore.")
    p.wait_for_function(
        "document.querySelector('.talk p')?.textContent.endsWith('Encore.')"
    )
    assert paragraph.evaluate("p=>p.scrollTop===0")
    paragraph.evaluate("p=>p.dispatchEvent(new Event('touchmove'))")
    p.set_viewport_size(dict(width=320, height=568))
    p.wait_for_timeout(3100)
    assert paragraph.evaluate("p=>p.scrollTop===0")
    p.close()
    assert not errors, errors
    assert not failures, failures


if __name__ == "__main__":
    url = os.getenv("STUDIO_URL")
    wk = os.getenv("WK_BIN")
    with nullcontext(url) if url else sandbox() as base, sync_playwright() as pw:
        browser = (
            pw.webkit.launch(executable_path=wk)
            if wk
            else pw.chromium.launch(
                args=[
                    "--use-angle=vulkan",
                    "--enable-features=Vulkan",
                    "--ignore-gpu-blocklist",
                    "--disable-vulkan-surface",
                    "--no-proxy-server",
                ]
            )
        )
        try:
            check(browser, base, turn=True)
            if not os.getenv("QA_TURN_ONLY"):
                check(browser, base)
        finally:
            browser.close()

"""Exercise the real worklet and both players with an isolated, synthetic acoustic loop."""

import os
from unittest.mock import patch
from demo_browser import sync_playwright, trio_sandbox

INIT = r"""
window.wireFast=[];window.outputNodes=[];window.starts=[];window.sent=[];window.clips=[];window.cuts=0;window.replyCount=0;
let turn=0, seq=1000;
window.WebSocket=class extends WebSocket {
 constructor(...args){super(...args);if(this.url.endsWith('/conversation'))window.talkSocket=this}
 send(data){
   if (typeof data!=='string'){
     if(data instanceof Blob) data.arrayBuffer().then(buf=>sent.push(Array.from(new Int16Array(buf,44))));
     else clips.push(data.byteLength);
     return;
   }
   const msg=JSON.parse(data),k=msg.type;
   if(['avatar.select','interrupt','user.speech.started'].includes(k))turn++;
   if(k==='client.ready'||k==='avatar.select')return super.send(data);
   if(k==='interrupt')cuts++;
   if(k==='user.speech.ended')wireFast.push(!!msg.fast_voice);
   if(k==='user.speech.started')starts.push({at:performance.now(),fast:!!msg.fast_voice});
 }
};
// Feed an attenuated copy of actual playback to the microphone with 105 ms delay.
// Route it to the test stream instead of the speakers.
const connect=AudioNode.prototype.connect;
AudioNode.prototype.connect=function(node,...args){
 if(node===this.context.destination && (this instanceof AudioBufferSourceNode || this instanceof MediaElementAudioSourceNode)){
   window.outputNodes.push(this);
   const ctx=this.context,delay=ctx.createDelay(),gain=ctx.createGain();
   delay.delayTime.value=.105;gain.gain.value=.43;
   connect.call(this,delay);delay.connect(gain).connect(window.dest);return node;
 }
 return connect.call(this,node,...args);
};
const AC=AudioContext;window.AudioContext=class extends AC {constructor(...a){super(...a);window.ctx=this}};
Object.defineProperty(navigator,"mediaDevices",{value:{getUserMedia:async()=>{
 const source=ctx.createMediaStreamDestination();window.mtrack=source.stream.getAudioTracks()[0];
 if(window.wkGraph){
   // Linux WPE emits silence on a synthetic MediaStream round trip. Inject
   // the test mix at the input node, keeping the real duplex worklet.
   window.dest=ctx.createGain();ctx.createMediaStreamSource=()=>dest;
 }else{
   window.dest=source;
 }
 const zero=ctx.createConstantSource();zero.offset.value=0;zero.connect(dest);zero.start();
 window.cue=()=>{
   const osc=ctx.createOscillator(),gain=ctx.createGain();osc.frequency.value=247;gain.gain.value=.22;
   osc.connect(gain).connect(dest);window.onset=performance.now();osc.start();osc.stop(ctx.currentTime+.58);
 };
 return source.stream;
}}});
window.reply=(length)=>{
 const emit=(type,info={})=>talkSocket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type,seq:++seq,turn,...info})}));
 const stale=turn;
 window.late=()=>emit('assistant.audio.chunk',{turn:stale,utterance_id:'late',segment:42});
 const id='qa-'+ ++replyCount, progressive=starts.at(-1).fast;
 const pcm=Int16Array.from({length:24000*length},(_,i)=>3800*Math.sin(i*.103+2*Math.sin(i*.001)));
 let raw='';for(const v of new Uint8Array(pcm.buffer))raw+=String.fromCharCode(v);
 const timeline={utterance_id:id,version:1,duration:length,spoken_text:'Test',visemes:[{family:'A',start:0,end:length,weights:{jaw_drop:.4}}]};
 const meta={utterance_id:id,segment:0,progressive};
 emit('assistant.audio.chunk',{...meta,sample_rate:24000,offset:0,pcm:btoa(raw)});
 emit('assistant.audio.ready',{...meta,timeline});emit('assistant.audio.completed');
};
"""


def check(browser, base, fast):
    p = browser.new_page(
        viewport={"width": 390, "height": 844}, service_workers="block"
    )
    p.set_default_timeout(10000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.add_init_script(("window.wkGraph=true;" if os.getenv("WK_BIN") else "") + INIT)
    avatar = next(
        a
        for a in p.request.get(base + "/api/v1/avatars").json()
        if a["name"] == "Michèle"
    )
    p.goto(base + "/player?talk=1&id=" + avatar["id"])
    p.wait_for_selector("canvas[data-ready=true]")
    p.wait_for_selector("[data-connected=true]")
    panel = p.locator(".talktop summary").first
    panel.click()
    model = p.get_by_label("Conversation model", exact=True)
    if model.is_enabled():
        model.select_option("polystrata")
    p.get_by_role("checkbox", name="Low latency").set_checked(fast)
    option = p.get_by_role("checkbox", name="Interrupt by speaking")
    assert not option.is_checked()
    option.check()
    panel.click()
    mic = p.get_by_role("button", name="Hands-free", exact=True)
    mic.click()
    p.wait_for_selector(".talk meter")
    p.evaluate("cue()")
    p.wait_for_function("sent.length===1")
    assert p.evaluate("starts[0].fast") == fast
    for n in (1, 2):
        p.evaluate("reply(3)")
        p.wait_for_selector('canvas[data-state="speaking"]')
        p.wait_for_timeout(900)
        assert p.evaluate("starts.length") == n, "echo self-interruption"
        assert p.evaluate("wireFast.every(x=>x===starts[0].fast)")
        assert p.evaluate("outputNodes.at(-1) instanceof AudioBufferSourceNode")
        assert p.evaluate("mtrack.enabled"), "disabled during playback"
        old = p.evaluate("cuts")
        p.evaluate("cue()")
        p.wait_for_function("n=>starts.length>n", arg=n, timeout=1600)
        p.evaluate("late()")
        delay = p.evaluate("starts.at(-1).at-onset")
        assert p.evaluate("cuts") == old + 1 and 100 < delay < 850, delay
        p.wait_for_selector('canvas[data-state="listening"]')
        assert p.evaluate("document.querySelector('.talk audio').paused")
        p.wait_for_function("n=>sent.length>n", arg=n)
        duration = p.evaluate("sent.at(-1).filter(x=>Math.abs(x)>3500).length")
        assert duration > 4800, duration
        print("fast", fast, "cut", n, round(delay), "ms; retained samples", duration)
    p.evaluate("reply(1)")
    p.wait_for_selector('canvas[data-state="speaking"]')
    p.wait_for_function(
        "document.querySelector('.talk').innerText.includes('Your turn')"
    )
    p.wait_for_timeout(450)
    assert p.evaluate(
        "starts.length===3 && sent.length===3 && clips.every(x=>x===6400)"
    )
    mic.click()
    p.wait_for_function("mtrack.readyState==='ended' && ctx.state==='closed'")
    # Re-arm on the same page and manually stop during playback.
    mic.click()
    p.wait_for_selector(".talk meter")
    p.evaluate("cue()")
    p.wait_for_function("sent.length===4")
    p.evaluate("reply(2)")
    p.wait_for_selector('canvas[data-state="speaking"]')
    mic.click()
    p.wait_for_function("mtrack.readyState==='ended' && ctx.state==='closed'")
    p.wait_for_timeout(500)
    assert p.evaluate("starts.length===4 && sent.length===4")
    assert mic.get_attribute("aria-pressed") == "false"
    assert not errors, errors
    p.close()


if __name__ == "__main__":
    with (
        patch.dict(os.environ, GNM_TTS_DEFAULT="qwen"),
        trio_sandbox() as base,
        sync_playwright() as pw,
    ):
        browser = (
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
        for fast in (True, False):
            check(browser, base, fast)
        browser.close()

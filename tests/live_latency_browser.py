"""Opt-in A/B: isolated Studio, existing QA_CUE, real local models, no cloud."""

import base64
import json
import os
import sys
import tempfile
from pathlib import Path

from demo_browser import out, sandbox, sync_playwright
from reactions_browser import INIT

PRELOAD = (
    INIT.split("navigator.mediaDevices.getUserMedia")[0]
    + r"""
window.gaps=[];window.heard=[];window.ends=[];
let lastEnd;
const connect=AudioNode.prototype.connect;
const taps = new Map();
function tap(ctx){
  if(taps.has(ctx))return taps.get(ctx);
  // Observe both players on the same browser audio graph. No microphone
  // loopback or speaker: just the existing PCM routed through a silent sink.
  const processor=ctx.createScriptProcessor(512,1,1);
  processor.onaudioprocess=e=>{
    const data=e.inputBuffer.getChannelData(0);
    const i=data.findIndex(x=>Math.abs(x)>.01);
    if(i<0)return;
    const start=performance.now()+1000*(e.playbackTime-ctx.currentTime);
    heard.push(start+1000*i/ctx.sampleRate);
    ends.push(start+1000*data.findLastIndex(x=>Math.abs(x)>.01)/ctx.sampleRate);
  };
  connect.call(processor,ctx.destination);taps.set(ctx,processor);return processor;
}
AudioNode.prototype.connect=function(node,...args){
  if(node===this.context.destination && this instanceof AudioBufferSourceNode){
    connect.call(this,tap(this.context));return node;
  }
  return connect.call(this,node,...args);
};
const play=HTMLMediaElement.prototype.play,media=new WeakSet();
HTMLMediaElement.prototype.play=function(){
  if(this.src.startsWith('blob:')&&!media.has(this)){
    const ctx=window.testAudio;
    connect.call(ctx.createMediaElementSource(this),tap(ctx));media.add(this);
  }
  return play.call(this);
};
const previous=AudioBufferSourceNode.prototype.start;
AudioBufferSourceNode.prototype.start=function(at=0,offset=0,...rest){
  if(this.context!==window.testAudio && this.buffer){
    if(lastEnd!==undefined)gaps.push(Math.round(1000*(at-lastEnd)));
    lastEnd=at+this.buffer.duration-offset;
  }
  return previous.call(this,at,offset,...rest);
};
navigator.mediaDevices.getUserMedia=async()=>{
  const ctx=window.testAudio=new AudioContext(),dest=ctx.createMediaStreamDestination();
  await ctx.resume();
  window.cue=async b=>{
    const a=await ctx.decodeAudioData(Uint8Array.from(atob(b),x=>x.charCodeAt(0)).buffer);
    const s=ctx.createBufferSource();s.buffer=a;s.connect(dest);
    const i=a.getChannelData(0).findLastIndex(v=>Math.abs(v)>.01);
    if(i<0)throw Error('Empty cue');
    window.last=performance.now()+1000*i/a.sampleRate;s.start();
  };
  return dest.stream;
};
"""
)


def run(browser, base, mode, cue):
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.set_default_timeout(15000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script(PRELOAD)
    av = page.request.get(base + "/api/v1/avatars").json()[0]["id"]
    page.add_init_script(f"""localStorage.setItem('llm:{av}','polystrata');
        localStorage.setItem('web:{av}','off');localStorage.setItem('speaker:{av}','serena');""")
    page.goto(base + "/player?talk=1")
    page.wait_for_selector("canvas[data-ready=true]")
    page.wait_for_selector("[data-connected=true]")
    settings = page.locator(".talk details summary").first
    settings.click()
    box = page.get_by_role("checkbox", name="Low latency")
    box.wait_for()
    # Successive browser contexts share the avatar's saved preference.
    box.set_checked(mode != "normal")
    assert box.is_checked() == (mode != "normal")
    settings.click()
    mic = page.get_by_role("button", name="Hands-free", exact=True)
    mic.click()
    armed = "document.querySelector('.talk').innerText.includes('Your turn')"
    page.wait_for_function(armed)
    page.evaluate("""()=>{const c=document.querySelector('canvas');c.dataset.probe='';
        function tick(){if(c.reaction&&c.sample)frames.push([performance.now(),c.sample[2],c.sample[3]]);
        requestAnimationFrame(tick)}tick()}""")
    page.wait_for_timeout(500)
    page.evaluate("b=>cue(b)", cue)
    if mode == "stop":
        page.wait_for_function("heard.length>5", timeout=30000)
        mic.click()
        page.wait_for_timeout(250)
        count = page.evaluate("heard.length")
        page.wait_for_timeout(1000)
        assert page.evaluate("heard.length") == count and not page.evaluate(armed)
        assert page.evaluate(
            "events.some(e=>e.type==='assistant.interrupted'&&e.stamp>last)"
        )
        print("Stop: silence, server acknowledged, no rearm")
    else:
        page.wait_for_function(
            "events.some(e=>['assistant.audio.completed','conversation.error'].includes(e.type))",
            timeout=52000,
        )
        assert not page.evaluate("events.some(e=>e.type==='conversation.error')"), (
            page.locator("[role=alert]").all_text_contents()
        )
        page.wait_for_function(armed, timeout=35000)
        stats = page.evaluate("""()=>{
          const find=t=>events.find(e=>e.type===t),ms=t=>Math.round(find(t)?.stamp-last);
          return {send:ms('user.speech.ended'),asr:ms('transcription.completed'),engine:find('transcription.completed')?.asr,
            smart:find('conversation.started')?.smart_turn===true,
            hint:find('turn.hint')?ms('turn.hint'):null,
            pcmBytes:find('user.speech.ended')?.pcm_bytes??null,
            early:!!find('transcription.completed')?.early_asr,queue:find('transcription.completed')?.queue_ms,
            draft:find('assistant.response.started')?.draft_status,model:ms('assistant.response.started'),
            complete:ms('assistant.response.completed'),pcm:ms('assistant.audio.chunk'),ready:ms('assistant.audio.ready'),
            first:Math.round(heard[0]-last),maxGap:gaps.length?Math.max(...gaps):null,
            internalQuiet:Math.round(Math.max(0,...heard.slice(1).map((s,i)=>s-ends[i]))),
            clips:events.filter(e=>e.type==='assistant.audio.ready').length,
            preview:ms('assistant.audio.visemes'),
            mouth:Math.round(frames.find(f=>f[0]>=heard[0]&&f[1]!=='REST')?.[0]-last),
            moving:frames.filter(f=>f[0]>=heard[0]&&f[0]<=ends.at(-1)&&f[2]>.03).length,
            beforeReady:frames.filter(f=>f[0]>=heard[0]&&f[0]<find('assistant.audio.ready').stamp&&f[2]>.03).length,
            transcript:find('transcription.completed')?.text};}""")
        transcript = stats.pop("transcript")
        print(mode, json.dumps(stats, ensure_ascii=False), flush=True)
        assert (
            stats["moving"]
            and stats["first"]
            and stats["engine"] == "Large v3 · Vulkan"
        )
        assert stats["asr"] <= stats["pcm"] <= stats["first"]
        if mode == "fast":
            if os.getenv("QA_EXPECT_SMART_TURN") == "1":
                assert stats["smart"] and stats["hint"] is not None
                assert stats["pcmBytes"] and stats["pcmBytes"] % 1280 == 0
            assert stats["first"] < stats["ready"]
            if stats["ready"] - stats["first"] > 900:
                assert stats["beforeReady"], "No early articulation"
        if os.getenv("QA_EXPECT"):
            assert os.environ["QA_EXPECT"] in transcript
        mic.click()
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    from backend import speech_api

    speech_api.cache = out / "align"
    assert os.environ["GNM_LLM_URL"] == "http://127.0.0.1:8081/v1"
    assert not any(
        os.getenv(k) for k in ("GNM_TTS_URL", "GNM_LLM_KEY", "GNM_HERMES_PYTHON")
    )
    assert (
        os.getenv("GNM_QWEN_URL", "http://127.0.0.1:15003") == "http://127.0.0.1:15003"
    )
    cue = base64.b64encode(Path(os.environ["QA_CUE"]).read_bytes()).decode()
    with tempfile.TemporaryDirectory(dir=out) as home:
        os.environ["GNM_CONVERSATION_DIR"] = home
        with sandbox() as base, sync_playwright() as pw:
            browser = pw.chromium.launch(
                executable_path=os.getenv("QA_CHROMIUM"),
                args=[
                    "--disable-gpu",
                    "--enable-unsafe-swiftshader",
                    "--use-angle=swiftshader",
                    "--autoplay-policy=no-user-gesture-required",
                ],
            )
            try:
                for mode in sys.argv[1:] or ["normal", "fast"]:
                    assert mode in ("normal", "fast", "stop")
                    run(browser, base, mode, cue)
            finally:
                browser.close()
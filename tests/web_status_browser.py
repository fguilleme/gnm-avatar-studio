"""Mobile search feedback. Inject UI events only, no assistant or microphone calls."""

from playwright.sync_api import expect
from demo_browser import sandbox, sync_playwright, out

INIT = """
window.WebSocket = class extends WebSocket {
  constructor(...a) {
    super(...a);
    if (this.url.endsWith('/conversation')) window.chat = this;
  }
  send(data) {
    const {type} = JSON.parse(data);
    if (['client.ready', 'avatar.select'].includes(type)) super.send(data);
  }
};
let seq=100; window.turn=1;
window.emit = (type,extra={}) => chat.dispatchEvent(new MessageEvent('message', {
  data:JSON.stringify({type, seq:++seq, turn, ...extra})
}));
"""


def check(browser, base):
    p = browser.new_page(
        viewport={"width": 390, "height": 642}, has_touch=True, service_workers="block"
    )
    p.set_default_timeout(12000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.add_init_script(INIT)
    p.goto(base + "/player?talk=1&id=c0ffee00000040008000000000000001")
    p.wait_for_selector("canvas[data-ready=true]")
    p.wait_for_selector(".talk [data-connected=true]")
    label = p.locator(".web-status")
    links = p.locator(".web-sources a")
    summary = p.locator(".web-sources summary")
    field = p.get_by_label("Message", exact=True)

    def turn():
        field.fill("Test")
        field.press("Enter")
        p.evaluate("turn+=2; emit('assistant.thinking')")

    turn()
    p.evaluate("emit('assistant.response.started')")
    expect(label).to_have_text("GNM · No web search", timeout=1800)
    turn()
    expect(label).to_have_count(0)
    p.evaluate("emit('assistant.web.started'); emit('assistant.web.unavailable')")
    p.evaluate("emit('assistant.response.started')")
    expect(label).to_have_text("Web · No sources")
    turn()
    p.evaluate("emit('assistant.web.unavailable'); emit('assistant.response.started')")
    expect(label).to_have_text("GNM · No web search")
    p.locator(".talktop summary").first.click()
    p.get_by_role("checkbox", name="Captions", exact=True).uncheck()
    p.locator(".talktop summary").first.click()
    turn()
    p.evaluate("emit('assistant.web.started', {kind_of_search:'news'})")
    expect(p.locator(".talktop [data-connected]")).to_contain_text("Searching news")
    p.evaluate("""emit('assistant.web.sources',{sources:[
      {url:'https://example.org/a',title:'Un article'},
      {url:'https://example.org/a',title:'Doublon'},
      {url:'https://another.example.com/b',title:'Titre très long '.repeat(12)},
      {url:'https://',title:'Broken'},
      {url:'https://user@example.com/',title:'Misleading'},
      {url:'javascript:alert(1)',title:'Bad'}
    ]}); emit('assistant.response.started');
    emit('assistant.response.completed',{text:'Réponse sans sous-titres.'})""")
    expect(summary).to_contain_text("Web sources · 2")
    expect(summary).to_contain_text("ms")
    expect(p.locator(".caption-box")).to_have_count(0)
    summary.click()
    expect(links).to_have_count(2)
    expect(links.first).to_contain_text("example.org")
    expect(links.last).to_contain_text("another.example.com")
    assert links.first.get_attribute("referrerpolicy") == "no-referrer"
    p.set_viewport_size(dict(width=320, height=568))
    assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
    p.screenshot(path=out / "sources.png")
    p.locator(".talktop summary").first.click()
    p.get_by_role("checkbox", name="Captions", exact=True).check()
    p.locator(".talktop summary").first.click()
    p.evaluate(
        "emit('assistant.response.completed',{text:'Une longue réponse. '.repeat(9)})"
    )
    expect(p.locator(".caption-box")).to_be_hidden(timeout=1200)
    links.last.scroll_into_view_if_needed()
    expect(summary).to_be_in_viewport()
    summary.click()
    expect(p.locator(".caption-box")).to_be_visible()
    expect(p.locator(".caption-box")).to_contain_text("Une longue réponse")
    p.get_by_label("Interrupt", exact=True).click()
    p.evaluate("emit('assistant.web.sources',{sources:[{url:'https://example.org/'}]})")
    expect(summary).to_have_count(0)
    expect(label).to_have_count(0)
    assert not errors, errors
    print("PASS: no lookup, no results, timing, safe links, captions off, interrupt")


if __name__ == "__main__":
    with sandbox() as server, sync_playwright() as pw:
        browser = pw.chromium.launch(
            args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
        )
        try:
            check(browser, server)
        finally:
            browser.close()

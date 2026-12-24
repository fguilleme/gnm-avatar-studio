"""Run the actual three-avatar demo against a disposable store."""

import os

from demo_browser import check_trio, sync_playwright, trio_sandbox


if __name__ == "__main__":
    with trio_sandbox() as base, sync_playwright() as pw:
        wk = os.getenv("WK_BIN")
        browser = (
            pw.webkit.launch(executable_path=wk)
            if wk
            else pw.chromium.launch(
                args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"]
            )
        )
        try:
            check_trio(browser, base)
        finally:
            browser.close()
"""Per-socket hint only. The decoder process never keeps a conversation locale."""
import re
NAMES = dict(fr='French',en='English',ru='Russian',ja='Japanese',zh='Chinese',ko='Korean',es='Spanish',de='German',it='Italian',pt='Portuguese',tr='Turkish')

def locale_code(value):
    code=(value or '').replace('_','-').split('-')[0].lower()
    return code if code in NAMES else None

def select(hint, raw, confidence, seconds):
    if raw not in NAMES: return hint
    # An isolated syllable is not enough to change languages, even with a
    # peaked distribution. For other short greetings require clearer evidence.
    if seconds < .42: return hint
    if seconds < 1.35 and raw not in ('fr','en',hint): return hint
    threshold = .87 if seconds < .75 else .76 if seconds < 1.6 else .55
    return raw if confidence >= threshold else hint

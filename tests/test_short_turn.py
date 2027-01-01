from backend.short_turn import select,locale_code

def test_ambiguous_ack_preserves_context():
 import asyncio
 from backend.language_turn import choose
 for hint, detected in [('fr',None),('es','en'),('ru','fr')]:
  assert asyncio.run(choose(None,'OK.',detected,'auto',hint))==(hint,hint)
 assert asyncio.run(choose(None,'Okay!', 'en','fr','en'))==('en','fr')

def test_first_and_switch():
 assert locale_code('fr-FR')=='fr' and locale_code('en_US')=='en' and locale_code('es-MX')=='es'
 assert locale_code('nonsense') is None
 for code in ('tr','ja','it'):
  assert select('fr',code,.98,.64)=='fr'
 assert select('fr','en',.97,2.4)=='en'
 assert select('en','fr',.98,2.2)=='fr'
 assert select('fr','es',.98,3.8)=='es'
 assert select('en','fr',.4,.75)=='en'
 assert select('fr','ja',.99,4.)=='ja'

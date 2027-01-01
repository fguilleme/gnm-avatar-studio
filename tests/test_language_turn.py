from backend.language_turn import resolve

def test_source_and_preference():
 assert resolve(None,'SOURCE: en:none','auto','fr')==('en','en')
 assert resolve(None,'SOURCE:en:fr','auto','en')==('en','fr')
 assert resolve('en','fr:none','auto','fr')==('en','en')
 assert resolve('fr','fr:en','auto','fr')==('fr','en')
 assert resolve(None,'en:none','fr','fr')==('en','fr')
 assert resolve(None,'fr:none','auto','en')==('fr','fr')
 assert resolve(None,'xx:en','auto','fr')==('fr','fr')
 assert resolve(None,'amb:none','auto','en')==('en','en')

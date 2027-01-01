import asyncio,httpx,pytest
from backend import language_turn as lt,web_lookup
EN=['Hello, my name is Alex. How are you today?', 'I’m happy to see you again. I spent the afternoon painting.']
@pytest.mark.parametrize('text', EN+['Hi! How are you doing today?', 'How are you feeling today?', 'How’s your day going today?'])
def test_social(text):assert web_lookup.resolve(text,'auto','en')==(None,None)
def test_weather():assert web_lookup.intent('What is the weather in Paris today?')==('weather','Paris')
@pytest.mark.parametrize('text,last,expected',[(s,'fr','en') for s in EN]+[("Je suis contente de te revoir. Comment vas-tu ?",'en','fr'),('OK','en','en')])
def test_outage(text,last,expected,monkeypatch):
 from backend import polystrata
 monkeypatch.setenv('GNM_LLM_URL',polystrata.BASE+'/v1')
 monkeypatch.setenv('GNM_LLM_MODEL','test')
 class Broken:
  async def post(self,*a,**kw):raise httpx.ReadTimeout('classifier unavailable')
 assert asyncio.run(lt.choose(Broken(),text,None,'auto',last))==(expected,expected)

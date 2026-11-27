import json,re,subprocess,urllib.parse,concurrent.futures as cf
src=json.load(open("sources.json",encoding="utf-8")); d=json.load(open("2026-w47.json",encoding="utf-8"))
urls=sorted({u for v in src.values() for _,u in v}|{v["url"] for v in d["videos"]})
UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
def chk(u):
    if 'youtube.com' in u:
        r=subprocess.run(['curl','-s','-o','/dev/null','-w','%{http_code}','--max-time','25','https://www.youtube.com/oembed?format=json&url='+urllib.parse.quote(u,safe='')],capture_output=True,text=True); return u,'oembed '+r.stdout
    if 'tiktok.com' in u:
        h=subprocess.run(['curl','-sL','-A',UA,'--max-time','25',u],capture_output=True,text=True).stdout
        m=re.search(r'"statusCode":(\d+)',h); return u,'tiktok statusCode '+(m.group(1) if m else '?')
    r=subprocess.run(['curl','-sL','-o','/dev/null','-w','%{http_code}','-A',UA,'--max-time','25',u],capture_output=True,text=True); return u,'http '+r.stdout
with cf.ThreadPoolExecutor(8) as ex:
    res=list(ex.map(chk,urls))
for u,s in res: print(s,u)
json.dump(dict(res),open("verify_results.json","w"),indent=1)

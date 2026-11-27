import json,sys,re
for f in sys.argv[1:]:
    t=open(f).read()
    i=t.find('{"data"')
    try:
        d=json.loads(t[i:t.rfind('}')+1], strict=False); posts=d.get('data',[])
    except Exception:
        posts=[]
        for m in re.finditer(r'\{"author_id".*?"url":"[^"]*"\}', t, re.S):
            try: posts.append(json.loads(m.group(0),strict=False))
            except Exception:
                s=m.group(0)
                ca=re.search(r'"created_at":"([^"]+)"',s); tx=re.search(r'"text":"(.*?)","',s,re.S); u=re.search(r'"url":"([^"]+)"',s)
                posts.append({'created_at':ca.group(1) if ca else '','text':tx.group(1) if tx else s[:200],'url':u.group(1) if u else ''})
    for p in posts:
        print(p.get('created_at','')[:10], p.get('url',''), (p.get('public_metrics') or {}).get('like_count',''), '|', p.get('text','').replace('\n',' ')[:220])
    print('---',len(posts))

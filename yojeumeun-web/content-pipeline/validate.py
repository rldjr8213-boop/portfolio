import json,sys
G=["babyboom","x","m","z","alpha"]
d=json.load(open("2026-w47.json",encoding="utf-8"))
E=[]
def s(m,k,ctx):
    v=m.get(k)
    if not isinstance(v,str) or not v.strip(): E.append(f"{ctx}.{k} empty")
assert d["schemaVersion"]==1
for k in ["id","label","rangeLabel","headline","updatedAt"]: s(d["week"],k,"week")
for k in ["onboardingBadge","homeBadge","videoBadge","quizBadge","slangBadge","issueBadge","disclaimer"]: s(d["chrome"],k,"chrome")
def gm(m,ctx):
    for g in G:
        if not isinstance(m.get(g),str) or not m[g].strip(): E.append(f"{ctx} missing {g}")
def eye(m,ctx): s(m,"source",ctx); gm(m["byGeneration"],ctx+".byGeneration")
for i in d["issues"]:
    for k in ["id","title","originGeneration","scopeLabel","hook","exampleSentence","exampleNote"]: s(i,k,i["id"])
    gm(i["summaries"],i["id"]+".summaries"); eye(i["explanations"],i["id"]+".explanations")
for x in d["slangs"]:
    for k in ["id","term","generation","hook","exampleSentence","exampleNote"]: s(x,k,x["id"])
    if x["generation"] not in G: E.append("bad gen "+x["id"])
    gm(x["cardLines"],x["id"]+".cardLines"); eye(x["explanations"],x["id"]+".explanations")
for v in d["videos"]:
    for k in ["id","platform","url","title","creator","duration"]: s(v,k,v["id"])
    if v["platform"] not in ("tiktok","shorts","youtube"): E.append("platform "+v["id"])
    for a in G:
        for b in G:
            if a!=b and not v["summaries"].get(f"{a}-{b}"): E.append(f"{v['id']} pair {a}-{b}")
for q in d["quiz"]:
    if len(q["choices"])<2 or q["answerId"] not in [c["id"] for c in q["choices"]]: E.append("quiz "+q["id"])
iss={i["id"] for i in d["issues"]}; sl={x["id"] for x in d["slangs"]}
for i in d["issues"]:
    for r in i["relatedSlangIds"]:
        if r not in sl: E.append(f"{i['id']} -> {r}")
for x in d["slangs"]:
    r=x.get("relatedIssueId")
    if r and r not in iss: E.append(f"{x['id']} -> {r}")
for v in d["videos"]:
    for r in v["linkedSlangIds"]:
        if r not in sl: E.append(f"{v['id']} -> {r}")
ids=[o["id"] for k in ("issues","slangs","videos","quiz") for o in d[k]]
if len(ids)!=len(set(ids)): E.append("dup ids")
print("ERRORS:",E if E else "none")
from collections import Counter
print("slangs by gen:",Counter(x["generation"] for x in d["slangs"]))
print("videos by platform:",Counter(v["platform"] for v in d["videos"]))
print("featured:",[v["id"] for v in d["videos"] if v["featured"]])

add={'README.zh-CN.md':('**战略图**（','**古舆图**仿中国传统舆图：青绿设色的笔架山、满铺的鱼鳞水纹、竖排题签。航海图可打开晕滃线，用顺坡的短线表现山体。'),
'README.md':('trategic','The **old Chinese map** style follows traditional Chinese cartography, with blue-green pen-rack mountains, a scale-patterned sea and a vertical title slip. The nautical chart can also draw its relief with hachures.'),
'README.ja.md':('戦略図','**古輿図**は中国の伝統的な輿図にならい、青緑の筆架山、鱗文の海、縦書きの題簽で描く。海図では、斜面に沿う短線で山を表すケバも表示できる。')}
for f,(k,a) in add.items():
    raw=open(f,encoding='utf-8',newline='').read(); nl='\r\n' if '\r\n' in raw else '\n'
    L=raw.split(nl); h=[i for i,x in enumerate(L) if k in x and not x.startswith(('|','<')) and len(x)>60]; print(f,h)
    if not h: continue
    L[h[0]+1:h[0]+1]=['',a]; open(f,'w',encoding='utf-8',newline='').write(nl.join(L))

import json,sys
from pathlib import Path
files=list(Path(sys.argv[1]).rglob('entries.jsonl'))
assert len(files)==1, files
turns=[]
for line in files[0].read_text().splitlines():
 e=json.loads(line)
 if e.get('description',{}).get('type')=='agent_prompt':
  v=e['result']['value']
  turns.append((e['description']['input'].split()[0],v['sessionName'],v['sessionKey']))
assert len(turns)==7, turns
labels={'north':'route review','south':'route review','proof':'label proof','copy':'copy edit'}
assert all(labels[id]==name for id,name,key in turns),turns
for id in labels:
 assert len({key for who,name,key in turns if who==id})==1
assert len({key for who,name,key in turns if name=='route review'})==2
print('Seven stored prompts, four stable keys, two distinct Codex sessions named route review.')

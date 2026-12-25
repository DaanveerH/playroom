"""Blueprints: your rooms and speakers, so the app can draw them and send sound through them.

A blueprint is a small JSON file. Units are feet; x runs east (right), y runs south (down).
Only `rooms` is required. See docs/wiki/Blueprints.md for the format and examples.

    {"name": "Loft",
     "rooms":    [{"id": "living", "name": "Living Room", "rect": [0, 0, 14, 20]}],
     "speakers": [{"room": "living", "at": [7, 1], "height": 2.2, "stand": true}],
     "boxes":    [{"at": [2, 8], "size": [3, 7], "height": 1.3, "tone": "soft"}]}

`normalize` turns anything people write into one checked shape the page can trust.
`automatic` builds a starter blueprint from the Sonos rooms when there is none.
"""
import math,re

LIMITS={'rooms':40,'walls':600,'boxes':600,'furniture':600,'flats':100,'speakers':64,'points':64}
TONES=('wall','sill','stone','wood','soft','bed','dark','white','metal','glass')
KINDS=('sofa armchair chair office-chair stool coffee-table table round-table tv bed nightstand '
       'desk shelf dresser lamp plant rug fireplace poster tree').split()
SPEAKER_SIZE=[.6,.6,.7]

class BlueprintError(ValueError):pass

def slug(text):return re.sub(r'[^a-z0-9]+','-',str(text).lower()).strip('-')[:40]

def number(value,name,low=-2000,high=2000):
    if isinstance(value,bool) or not isinstance(value,(int,float)) or (isinstance(value,float) and not math.isfinite(value)):raise BlueprintError(f'{name} must be a number.')
    if not low<=value<=high:raise BlueprintError(f'{name} is out of range.')
    return round(float(value),3)

def point(value,name):
    if not isinstance(value,(list,tuple)) or len(value)!=2:raise BlueprintError(f'{name} must be [x, y].')
    return [number(value[0],name+' x'),number(value[1],name+' y')]

def text(value,name,default=''):
    if value is None:return default
    if not isinstance(value,str):raise BlueprintError(f'{name} must be text.')
    return value.strip()[:60]

def items(data,key):
    value=data.get(key,[])
    if not isinstance(value,list):raise BlueprintError(f'"{key}" must be a list.')
    if len(value)>LIMITS[key]:raise BlueprintError(f'Too many {key} (at most {LIMITS[key]}).')
    return value

def outline(room,name):
    if 'rect' in room:
        r=room['rect']
        if not isinstance(r,(list,tuple)) or len(r)!=4:raise BlueprintError(f'{name}: rect must be [x, y, width, depth].')
        x,y=number(r[0],name+' x'),number(r[1],name+' y');w,d=number(r[2],name+' width',.5,500),number(r[3],name+' depth',.5,500)
        return [[x,y],[x+w,y],[x+w,y+d],[x,y+d]]
    poly=room.get('poly')
    if not isinstance(poly,list) or not 3<=len(poly)<=LIMITS['points']:raise BlueprintError(f'{name}: give "rect" or a "poly" of 3 to {LIMITS["points"]} points.')
    return [point(p,name+' point') for p in poly]

def walls_from(rooms):
    """Walls along every room edge. Edges two rooms share are drawn once."""
    seen=set();walls=[]
    for r in rooms:
        poly=r['poly']
        for i in range(len(poly)):
            a,b=poly[i],poly[(i+1)%len(poly)]
            key=tuple(sorted([tuple(a),tuple(b)]))
            if key in seen:continue
            seen.add(key);walls.append({'a':a,'b':b})
    return walls

def normalize(data):
    """Check a blueprint and return it in the one shape the page draws. Raises BlueprintError."""
    if not isinstance(data,dict):raise BlueprintError('A blueprint is a JSON object with "rooms".')
    rooms=[];ids=set()
    for i,room in enumerate(items(data,'rooms')):
        if not isinstance(room,dict):raise BlueprintError('Each room must be an object.')
        name=text(room.get('name'),'Room name') or f'Room {i+1}'
        rid=slug(room.get('id') or name) or f'room-{i+1}'
        if rid in ids:raise BlueprintError(f'Two rooms are called "{rid}". Give each room its own id.')
        ids.add(rid);entry={'id':rid,'name':name,'poly':outline(room,name)}
        spot=room.get('label') if isinstance(room.get('label'),(list,tuple)) else room.get('at')   # where the name is written
        if spot is not None:entry['at']=point(spot,name+' label position')
        rooms.append(entry)
    if not rooms:raise BlueprintError('Add at least one room.')
    walls=[];drawn='walls' in data and data.get('autoWalls') is not True   # otherwise walls follow the rooms
    for w in items(data,'walls') if drawn else []:
        if not isinstance(w,dict):raise BlueprintError('Each wall must be an object.')
        kind=w.get('kind','wall')
        if kind not in ('wall','window','counter'):raise BlueprintError('Wall kind must be wall, window, or counter.')
        wall={'a':point(w.get('a'),'Wall start'),'b':point(w.get('b'),'Wall end')}
        if kind!='wall':wall['kind']=kind
        if kind=='counter':wall['depth']=number(w.get('depth',1.2),'Counter depth',.2,6);wall['height']=number(w.get('height',3.4),'Counter height',.5,8)
        walls.append(wall)
    if not drawn:walls=walls_from(rooms)
    boxes=[]
    for b in items(data,'boxes'):
        if not isinstance(b,dict):raise BlueprintError('Each box must be an object.')
        size=b.get('size')
        if not isinstance(size,(list,tuple)) or len(size)!=2:raise BlueprintError('Box size must be [width, depth].')
        z=b.get('z') or [0,b.get('height',1)]
        if not isinstance(z,(list,tuple)) or len(z)!=2:raise BlueprintError('Box z must be [bottom, top].')
        tone=b.get('tone','wood')
        boxes.append({'at':point(b.get('at'),'Box'),'size':[number(size[0],'Box width',.05,100),number(size[1],'Box depth',.05,100)],
                      'z':[number(z[0],'Box bottom',0,30),number(z[1],'Box top',0,30)],'tone':tone if tone in TONES else 'wood'})
    flats=[]
    for f in items(data,'flats'):
        if isinstance(f,dict)and isinstance(f.get('poly'),list) and 3<=len(f['poly'])<=LIMITS['points']:flats.append({'poly':[point(p,'Rug point') for p in f['poly']]})
    furniture=[]
    for i,f in enumerate(items(data,'furniture')):
        name=f'Furniture item {i+1}'
        if not isinstance(f,dict):raise BlueprintError(f'{name} must be an object.')
        if f.get('kind') not in KINDS:raise BlueprintError(f'{name}: choose a kind from '+', '.join(KINDS)+'.')
        entry={'kind':f['kind'],'at':point(f.get('at'),name+' position'),'turn':number(f.get('turn',0),name+' turn',-720,720)}
        if 'size' in f:
            size=f['size']
            if not isinstance(size,(list,tuple)) or len(size)!=2:raise BlueprintError(f'{name} size must be [width, depth].')
            entry['size']=[number(size[0],name+' width',.05,100),number(size[1],name+' depth',.05,100)]
        furniture.append(entry)
    speakers=[]
    for s in items(data,'speakers'):
        if not isinstance(s,dict):raise BlueprintError('Each speaker must be an object.')
        place=slug(s.get('room') or s.get('place') or '')
        if place not in ids:raise BlueprintError(f'Speaker room "{place}" is not one of your rooms.')
        at=s.get('at')
        if not isinstance(at,(list,tuple)) or len(at) not in (2,3):raise BlueprintError('Speaker at must be [x, y] or [x, y, height].')
        x,y=number(at[0],'Speaker x'),number(at[1],'Speaker y')
        z=number(at[2] if len(at)==3 else s.get('height',2.5),'Speaker height',0,30)
        size=s.get('size') or SPEAKER_SIZE
        if not isinstance(size,(list,tuple)) or len(size)!=3:raise BlueprintError('Speaker size must be [width, depth, height].')
        entry={'place':place,'at':[x,y,z],'size':[number(v,'Speaker size',.1,10) for v in size],'label':text(s.get('label') or s.get('role'),'Speaker label')}
        if 'model' in s:
            if s['model'] not in ('five','one'):raise BlueprintError('Speaker model must be five or one.')
            entry['model']=s['model']
        if s.get('stand'):entry['stand']=True
        speakers.append(entry)
    view={}
    if isinstance(data.get('view'),dict):   # the camera: which corner you look in from, and how steeply
        if 'turn' in data['view']:view['turn']=number(data['view']['turn'],'View turn',-720,720)
        if 'tilt' in data['view']:view['tilt']=number(data['view']['tilt'],'View tilt',15,80)
    return {'name':text(data.get('name'),'Name','My home'),'wall':number(data.get('wall',3.2),'Wall height',.5,20),'view':view,
            **({} if drawn else {'autoWalls':True}),'rooms':rooms,'walls':walls,'boxes':boxes,'flats':flats,'furniture':furniture,'speakers':speakers}

def furnish(name,x):
    # Centre, footprint and facing in a 13 × 15 room. Keep the north wall for speakers.
    if 'bed' in name:
        pieces=[('bed',6.5,6,5.5,7,0),('nightstand',2.5,3.5,1.8,1.8,0),
                ('nightstand',10.5,3.5,1.8,1.8,0),('rug',6.5,11,6,2,0),('dresser',6.5,13.8,5,1.6,180)]
    elif any(k in name for k in ('living','lounge','family')):
        pieces=[('sofa',6.5,11,7,3,180),('coffee-table',6.5,7.6,4,2,0),('rug',6.5,4.2,7,3.5,0),
                ('lamp',11.4,10,1.4,1.4,0),('plant',1.7,4,1.8,1.8,0)]
    elif 'kitchen' in name or 'dining' in name:
        pieces=[('table',6.5,7.5,6,3.2,0)]+[('chair',cx,y,1.7,1.8,turn)
                for cx in (5,8) for y,turn in ((4.7,0),(10.3,180))]
    elif 'office' in name or 'study' in name:
        pieces=[('desk',6.5,5,5.5,2.6,0),('office-chair',6.5,8,2.4,2.4,180),('shelf',1.1,8,5,1.4,270)]
    else:
        pieces=[('rug',6.5,6,6,4,0),('armchair',6.5,10.5,3,3,180),('lamp',9.5,10,1.4,1.4,0)]
    return [{'kind':kind,'at':[x+cx,y],'size':[w,d],'turn':turn} for kind,cx,y,w,d,turn in pieces]

def automatic(devices):
    """A starter blueprint: one room per Sonos room, side by side, with its speakers on the far wall."""
    rooms=[];speakers=[];furniture=[];x=0;W,D=13,15
    for d in devices:
        rid=slug(d.get('name')) or slug(d.get('id'))
        if any(r['id']==rid for r in rooms):continue
        rooms.append({'id':rid,'name':d.get('name') or 'Room','rect':[x,0,W,D]})
        furniture.extend(furnish(rooms[-1]['name'].lower(),x))
        if d.get('pair'):
            speakers+= [{'room':rid,'at':[x+3,1.2],'label':'left'},{'room':rid,'at':[x+W-3,1.2],'label':'right'}]
        else:speakers.append({'room':rid,'at':[x+W/2,1.2],'height':2.2,'size':[1.2,.55,.7],'stand':True})
        x+=W
    if not rooms:return {}
    plan=normalize({'name':'Starter layout','rooms':rooms,'speakers':speakers,'furniture':furniture,'view':{'turn':-24,'tilt':42}})
    plan['automatic']=True
    return plan

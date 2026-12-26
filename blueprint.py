"""Blueprints: your rooms and speakers, so the app can draw them and send sound through them.

A blueprint is a small JSON file. Units are feet, or metres with "units": "m"; x runs east (right), y runs south (down).
Only `rooms` is required. See docs/wiki/Blueprints.md for the format and examples.

    {"name": "Loft",
     "rooms":    [{"id": "living", "name": "Living Room", "rect": [0, 0, 14, 20]}],
     "speakers": [{"room": "living", "at": [7, 1], "height": 2.2, "stand": true}],
     "boxes":    [{"at": [2, 8], "size": [3, 7], "height": 1.3, "tone": "soft"}]}

`normalize` turns anything people write into one checked shape the page can trust.
`automatic` builds a starter blueprint from the Sonos rooms when there is none.
"""
import json,math,re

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

def in_feet(value,key=''):
    """A blueprint written in metres, in feet. Names and angles stay as they are."""
    if key in ('id','name','turn','view'):return value
    if isinstance(value,dict):return {k:in_feet(v,k) for k,v in value.items()}
    if isinstance(value,(list,tuple)):return [in_feet(v) for v in value]
    return value/.3048 if isinstance(value,(int,float)) and not isinstance(value,bool) else value

def normalize(data):
    """Check a blueprint and return it in the one shape the page draws. Raises BlueprintError."""
    if not isinstance(data,dict):raise BlueprintError('A blueprint is a JSON object with "rooms".')
    if data.get('units','ft') not in ('ft','m'):raise BlueprintError('Units must be "ft" or "m".')
    if data.get('units')=='m':data=in_feet(data)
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
            entry['model']=text(s['model'],'Speaker model')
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

# ---- drawing a home from rough answers (setup), and changing its rooms afterwards
TYPES={'living':'Living Room','bedroom':'Bedroom','kitchen':'Kitchen','dining':'Dining Room','office':'Office','bathroom':'Bathroom','hallway':'Hallway','other':'Room'}
BARE=('bathroom','hallway','other')
SIZES={'small':(11,12),'medium':(13,15),'large':(17,20)}
SHAPES=('regular','long','corner')

def footprint(size,shape):
    """Outline from 0,0 and the main rectangle that furniture goes in."""
    if size not in SIZES:raise BlueprintError('Choose small, medium or large.')
    if shape not in SHAPES:raise BlueprintError('Choose a regular, long or L-shaped room.')
    w,d=SIZES[size]
    if shape=='long':w,d=round(w*.77),round(d*1.35)
    outline=[[0,0],[w,0],[w,d],[0,d]]
    if shape=='corner':outline=[[0,0],[w,0],[w,d],[w/2,d],[w/2,d*1.5],[0,d*1.5]]
    return outline,w,d

def fit_out(kind,rid,x,y,w,d,speakers):
    """Furniture and speakers for one room, scaled from the 13 × 15 room they were arranged in."""
    small=min(1,w/13,d/15)
    pieces=[] if kind in BARE else [{**f,'at':[round(x+f['at'][0]*w/13,2),round(y+f['at'][1]*d/15,2)],'size':[round(v*small,2) for v in f['size']]} for f in furnish(TYPES[kind].lower(),0)]
    if speakers==2:boxes=[{'room':rid,'at':[x+3*w/13,y+1.2],'label':'left'},{'room':rid,'at':[x+w-3*w/13,y+1.2],'label':'right'}]
    elif speakers==1:boxes=[{'room':rid,'at':[x+w/2,y+1.2],'height':2.2,'size':[1.2,.55,.7],'stand':True}]
    else:boxes=[]
    return pieces,boxes

def unique(name,taken):
    base=slug(name) or 'room';rid=base;n=2
    while rid in taken:rid=f'{base[:36]}-{n}';n+=1
    return rid

def described(r):
    if not isinstance(r,dict):raise BlueprintError('Each room must be an object.')
    kind=r.get('type','other');speakers=r.get('speakers',0)
    if kind not in TYPES:raise BlueprintError('Choose a room type from the list.')
    if type(speakers) is not int or speakers not in (0,1,2):raise BlueprintError('A room has no speaker, one, or a pair.')
    return text(r.get('name'),'Room name') or TYPES[kind],kind,speakers,footprint(r.get('size','medium'),r.get('shape','regular'))

def compose(answers):
    """A blueprint from names, types and rough sizes: rooms in rows, about as many across as down."""
    if not isinstance(answers,list) or not answers:raise BlueprintError('Add at least one room.')
    if len(answers)>LIMITS['rooms']:raise BlueprintError(f'Too many rooms (at most {LIMITS["rooms"]}).')
    across=math.ceil(math.sqrt(len(answers)));rooms=[];furniture=[];speakers=[];x=y=deepest=0
    for i,answer in enumerate(answers):
        if i and i%across==0:x=0;y+=deepest;deepest=0
        name,kind,count,(outline_,w,d)=described(answer);rid=unique(name,{r['id'] for r in rooms})
        rooms.append({'id':rid,'name':name,'poly':[[x+px,y+py] for px,py in outline_],'label':[x+w/2,y+d*.6]})
        pieces,boxes=fit_out(kind,rid,x,y,w,d,count);furniture+=pieces;speakers+=boxes
        x+=w;deepest=max(deepest,max(p[1] for p in outline_))
    return normalize({'name':'My home','rooms':rooms,'speakers':speakers,'furniture':furniture,'view':{'turn':-24,'tilt':46}})

def inside(x,y,poly):
    hit=False
    for (ax,ay),(bx,by) in zip(poly,poly[1:]+poly[:1]):
        if (ay>y)!=(by>y) and x<(bx-ax)*(y-ay)/(by-ay)+ax:hit=not hit
    return hit

def edit(plan,change):
    """One change to the rooms of a checked blueprint whose walls follow its rooms."""
    plan=json.loads(json.dumps(plan));op=change.get('op')
    if not plan.get('autoWalls'):raise BlueprintError('This blueprint draws its own walls. Edit the file to change its rooms.')
    rooms=plan['rooms'];span=lambda r,i:(min(p[i] for p in r['poly']),max(p[i] for p in r['poly']))
    def things(room=None):
        """Everything standing on the map, with where its middle is."""
        for key in ('furniture','boxes','speakers'):
            for t in plan[key]:
                half=[v/2 for v in t['size']] if key=='boxes' else [0,0];mx,my=t['at'][0]+half[0],t['at'][1]+half[1]
                if room is None or (t['place']==room['id'] if key=='speakers' else inside(mx,my,room['poly'])):yield key,t,half,mx,my
    if op=='add':
        name,kind,count,(outline_,w,d)=described(change);x=max(span(r,0)[1] for r in rooms);y=min(span(r,1)[0] for r in rooms);rid=unique(name,{r['id'] for r in rooms})
        names={r['name'] for r in rooms};first=name;n=2
        while name in names:name=f'{first[:56]} {n}';n+=1
        rooms.append({'id':rid,'name':name,'poly':[[x+px,y+py] for px,py in outline_],'at':[x+w/2,y+d*.6]})
        pieces,boxes=fit_out(kind,rid,x,y,w,d,count);plan['furniture']+=pieces;plan['speakers']+=boxes
        return normalize(plan)
    room=next((r for r in rooms if r['id']==change.get('id')),None)
    if not room:raise BlueprintError('That room is no longer on the map.')
    if op=='remove':
        if len(rooms)==1:raise BlueprintError('Keep at least one room.')
        gone={id(t) for _,t,_,_,_ in things(room)}
        for key in ('furniture','boxes','speakers'):plan[key]=[t for t in plan[key] if id(t) not in gone]
        plan['flats']=[f for f in plan['flats'] if not inside(sum(p[0] for p in f['poly'])/len(f['poly']),sum(p[1] for p in f['poly'])/len(f['poly']),room['poly'])]
        plan['rooms']=[r for r in rooms if r is not room]
    elif op=='resize':
        axis={'width':0,'depth':1}.get(change.get('axis'))
        if axis is None:raise BlueprintError('Choose width or depth.')
        low,high=span(room,axis);size=number(change.get('value'),'Room size',4,200);scale=size/(high-low);push=max(0,size-(high-low))
        # Rooms past the growing edge move out of the way with everything in them. Shrinking leaves a gap.
        moved=[r for r in rooms if r is not room and span(r,axis)[0]>=high-.01] if push else []
        belongs=[(t,half,m,None) for _,t,half,*m in things(room)]+[(t,half,m,r) for r in moved for _,t,half,*m in things(r)]
        rugs=[(f,next((r for r in [room,*moved] if inside(sum(p[0] for p in f['poly'])/len(f['poly']),sum(p[1] for p in f['poly'])/len(f['poly']),r['poly'])),None)) for f in plan['flats']]
        stretch=lambda v:low+(v-low)*scale
        for t,half,m,r in belongs:t['at'][axis]=round((stretch(m[axis]) if r is None else m[axis]+push)-half[axis],3)
        for f,r in rugs:
            if r is not None:
                for p in f['poly']:p[axis]=round(stretch(p[axis]) if r is room else p[axis]+push,3)
        for r in [room,*moved]:
            for p in r['poly']+([r['at']] if 'at' in r else []):p[axis]=round(stretch(p[axis]) if r is room else p[axis]+push,3)
    else:raise BlueprintError('Unknown room change.')
    return normalize(plan)

def automatic(devices):
    """A starter blueprint: one room per Sonos room, side by side, with its speakers on the far wall."""
    rooms=[];speakers=[];furniture=[];x=0;W,D=13,15
    for d in devices:
        rid=unique(d.get('name') or d.get('id'),{r['id'] for r in rooms})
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

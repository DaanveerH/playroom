"""Who this app is: its name, bundle id, version and ports, all from app.json.
A fork changes app.json and nothing here. `python3 identity.py name` prints one value for the shell scripts."""
import json,re,sys
from pathlib import Path

def check(app):
    if not re.fullmatch(r"[\w][\w .'-]{0,39}",app['name']) or app['name'].endswith('.'):raise ValueError('app.json: name must be plain words, up to 40 characters.')
    if not re.fullmatch(r'[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+',app['id']):raise ValueError('app.json: id must look like com.example.myapp.')
    if not re.fullmatch(r'\d+(\.\d+){1,2}',app['version']):raise ValueError('app.json: version must look like 1.2.3.')
    for key in ('control_port','audio_port'):
        if type(app[key]) is not int or not 1024<=app[key]<=65535:raise ValueError(f'app.json: {key} must be a number from 1024 to 65535.')
    if app['control_port']==app['audio_port']:raise ValueError('app.json: the two ports must differ.')
    return app

APP=check(json.loads((Path(__file__).resolve().parent/'app.json').read_text()))
NAME=APP['name'];ID=APP['id'];LABEL=ID+'.media'
CONTROL_PORT=APP['control_port'];AUDIO_PORT=APP['audio_port']
ORIGINAL=ID=='io.github.daanveerh.playroom'   # only the original app replaces its own earlier name, Roomtone

if __name__=='__main__':print({**APP,'label':LABEL,'original':int(ORIGINAL)}[sys.argv[1]])

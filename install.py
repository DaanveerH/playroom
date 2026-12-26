"""Build bundle metadata; install the persistent audio helper only when requested."""
import argparse
import os
import plistlib
import subprocess
from pathlib import Path
from identity import APP, NAME, ID, LABEL, ORIGINAL

def build_number():
    """How many commits this was built from, so a bug report can name a build."""
    try:
        here = Path(__file__).resolve().parent
        return str(int(subprocess.check_output(['git', '-C', str(here), 'rev-list', '--count', 'HEAD'], stderr=subprocess.DEVNULL, timeout=5)))
    except (OSError, ValueError, subprocess.SubprocessError):
        return '1'

def bundle_info():
    return {
        'CFBundleExecutable': 'PlayRoom',
        'CFBundleIdentifier': ID,
        'CFBundleName': NAME,
        'CFBundleDisplayName': NAME,
        'CFBundlePackageType': 'APPL',
        'CFBundleShortVersionString': APP['version'],
        'CFBundleVersion': build_number(),
        'CFBundleIconFile': 'AppIcon.icns',
        'LSMinimumSystemVersion': '13.0',
        'NSHighResolutionCapable': True,
        'NSLocalNetworkUsageDescription': 'Find and control your Sonos speakers on this Wi-Fi network.',
        'NSAppTransportSecurity': {'NSAllowsLocalNetworking': True, 'NSAllowsArbitraryLoads': True},
        'NSHumanReadableCopyright': 'Copyright 2026 ' + APP['author'] + '. MIT License.',
        'ControlPort': APP['control_port'],   # read by App.swift
    }

def write_metadata(app, home, media_agent=False):
    (app / 'Contents/Info.plist').write_bytes(plistlib.dumps(bundle_info()))
    if media_agent:
        write_agent(app, home)

def write_agent(app, home):
    service = app / 'Contents/Resources/service'
    support = home / 'Library/Application Support' / NAME
    old = home / 'Library/Application Support/Roomtone'
    if ORIGINAL and old.is_dir() and not support.exists():
        import sys; sys.path.insert(0, str(service)); import media; media.migrate(old, support)
    support.mkdir(parents=True, exist_ok=True)
    agents = home / 'Library/LaunchAgents'
    agents.mkdir(parents=True, exist_ok=True)
    job = {
        'Label': LABEL,
        'ProgramArguments': ['/usr/bin/python3', str(service / 'media.py')],
        'RunAtLoad': True, 'KeepAlive': True, 'ThrottleInterval': 5,
        'WorkingDirectory': str(service),
        'StandardOutPath': str(support / 'media.log'),
        'StandardErrorPath': str(support / 'media.log'),
        'EnvironmentVariables': {'PATH': '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin', 'PYTHONDONTWRITEBYTECODE': '1'},
    }
    path = agents / (LABEL + '.plist')
    temp = path.with_suffix('.tmp')
    temp.write_bytes(plistlib.dumps(job)); os.replace(temp, path)

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('app', type=Path)
    parser.add_argument('--agent-only', action='store_true', help='register the audio helper for an app that is already built')
    args = parser.parse_args()
    if args.agent_only:
        write_agent(args.app.resolve(), Path.home())
    else:
        write_metadata(args.app.resolve(), Path.home())

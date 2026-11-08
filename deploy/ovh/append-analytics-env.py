#!/usr/bin/python3 -I
"""Append a complete, validated analytics block without reading existing config."""

from datetime import datetime, timezone
import fcntl
import json
import os
import stat
import re
import sys

KEYS = (
    'AGENT_ACTIVITY_REPORTS_ENABLED',
    'ANALYTICS_POSTHOG_ENABLED',
    'ANALYTICS_POSTHOG_ZERO_OVERAGE_VERIFIED',
    'ANALYTICS_POSTHOG_HOST',
    'ANALYTICS_POSTHOG_TOKEN',
    'ANALYTICS_POSTHOG_MANAGEMENT_HOST',
    'ANALYTICS_POSTHOG_MANAGEMENT_PROJECT_ID',
    'ANALYTICS_POSTHOG_MANAGEMENT_TOKEN',
    'ANALYTICS_POSTHOG_PERIOD_START',
    'ANALYTICS_POSTHOG_PERIOD_END',
    'ANALYTICS_NATIVE_PERIOD_START',
    'ANALYTICS_NATIVE_PERIOD_END',
    'ANALYTICS_NATIVE_ZERO_OVERAGE_VERIFIED',
    'ANALYTICS_NATIVE_RAW_REPORTS_ENABLED',
    'ANALYTICS_NATIVE_ATTACHMENT_MONTHLY_BYTES',
)


MAX_BYTES = 16 * 1024
BOOLEAN_KEYS = frozenset((
    'AGENT_ACTIVITY_REPORTS_ENABLED',
    'ANALYTICS_POSTHOG_ENABLED',
    'ANALYTICS_POSTHOG_ZERO_OVERAGE_VERIFIED',
    'ANALYTICS_NATIVE_ZERO_OVERAGE_VERIFIED',
    'ANALYTICS_NATIVE_RAW_REPORTS_ENABLED',
))


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('duplicate key')
        result[key] = value
    return result


def validate_config(payload):
    if not isinstance(payload, bytes) or len(payload) > MAX_BYTES:
        raise ValueError('invalid input size')
    try:
        config = json.loads(payload.decode('utf-8'), object_pairs_hook=unique_object)
    except (ValueError, UnicodeError, RecursionError):
        raise ValueError('invalid JSON') from None
    if not isinstance(config, dict) or set(config) != set(KEYS):
        raise ValueError('expected complete analytics configuration')
    for key, value in config.items():
        if not isinstance(value, str) or not value or any(ord(c) < 32 or ord(c) > 126 for c in value):
            raise ValueError('expected nonempty printable strings')
        if key in BOOLEAN_KEYS and value not in ('true', 'false'):
            raise ValueError('invalid boolean')
    if config['ANALYTICS_POSTHOG_HOST'] != 'https://eu.i.posthog.com' or config['ANALYTICS_POSTHOG_MANAGEMENT_HOST'] != 'https://eu.posthog.com':
        raise ValueError('expected EU hosts')
    for key, prefix in (('ANALYTICS_POSTHOG_TOKEN', 'phc_'), ('ANALYTICS_POSTHOG_MANAGEMENT_TOKEN', 'phx_')):
        if not re.fullmatch(prefix + r'[A-Za-z0-9_-]{1,512}', config[key]):
            raise ValueError('invalid token format')
    if not re.fullmatch(r'[1-9][0-9]{0,19}', config['ANALYTICS_POSTHOG_MANAGEMENT_PROJECT_ID']):
        raise ValueError('invalid project identifier')
    amount = config['ANALYTICS_NATIVE_ATTACHMENT_MONTHLY_BYTES']
    if not re.fullmatch(r'0|[1-9][0-9]{0,9}', amount) or int(amount) > 1000000000:
        raise ValueError('invalid attachment limit')
    now = datetime.now(timezone.utc)
    for provider in ('POSTHOG', 'NATIVE'):
        period = []
        for boundary in ('START', 'END'):
            value = config['ANALYTICS_' + provider + '_PERIOD_' + boundary]
            if not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])', value):
                raise ValueError('invalid RFC3339 period')
            period.append(datetime.fromisoformat(value.replace('Z', '+00:00')))
        if not period[0] <= now < period[1]:
            raise ValueError('period must contain current UTC time')
    return config


def append_config(payload, target='/etc/crystal/api.env', *, owner_uid=0):
    config = validate_config(payload)
    block = ('\n# Crystal analytics configuration (append-only v1)\n' +
             ''.join(key + '=' + config[key] + '\n' for key in KEYS)).encode()
    descriptor = os.open(target, os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        fcntl.flock(descriptor, fcntl.LOCK_EX)
        metadata = os.fstat(descriptor)
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != owner_uid or stat.S_IMODE(metadata.st_mode) != 0o600:
            raise ValueError('unsafe target metadata')
        view = memoryview(block)
        while view:
            written = os.write(descriptor, view)
            if written <= 0:
                raise OSError('append failed')
            view = view[written:]
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def main():
    if sys.argv[1:] == ['--version']:
        print('1')
        return 0
    if sys.argv[1:] or os.geteuid() != 0:
        print('Analytics append refused: invalid invocation.', file=sys.stderr)
        return 1
    try:
        append_config(sys.stdin.buffer.read(MAX_BYTES + 1))
    except (ValueError, OSError):
        # Never echo payloads, values, parser messages or configuration contents.
        print('Analytics append refused: invalid input or unsafe target.', file=sys.stderr)
        return 1
    print('Analytics configuration appended.')
    return 0


if __name__ == '__main__':
    sys.exit(main())

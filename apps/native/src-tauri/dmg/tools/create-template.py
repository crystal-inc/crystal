"""Regenerate the committed DMG template locally after changing the design."""

import sys
from pathlib import Path

import dmgbuild

background, output = map(Path, sys.argv[1:])
dmgbuild.build_dmg(
    str(output),
    "Crystal",
    settings={
        "format": "UDZO",
        "filesystem": "HFS+",
        "files": [],
        "symlinks": {"Applications": "/Applications"},
        "background": str(background),
        "window_rect": ((200, 200), (720, 480)),
        "default_view": "icon-view",
        "show_status_bar": False,
        "show_tab_view": False,
        "show_toolbar": False,
        "show_pathbar": False,
        "show_sidebar": False,
        "icon_size": 112,
        "text_size": 14,
        "label_pos": "bottom",
        "grid_spacing": 96,
        "icon_locations": {"Crystal.app": (220, 228), "Applications": (500, 228)},
    },
)

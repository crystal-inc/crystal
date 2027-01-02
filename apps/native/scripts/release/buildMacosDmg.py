"""Assemble Crystal's signed app and Finder layout into a distribution image."""

import subprocess
import sys
from pathlib import Path

import dmgbuild


def main():
    app, background, output = map(Path, sys.argv[1:])
    phase = "build-image"
    phases = {
        "hdiutil::create": "create-image",
        "hdiutil::attach": "attach",
        "hdiutil::detach": "detach",
        "hdiutil::resize": "resize",
        "hdiutil::convert": "convert-final",
        "file::add": "copy-app",
    }

    def progress(event):
        nonlocal phase
        operation = event.get("command", event.get("operation"))
        if operation in phases:
            phase = phases[operation]
        if event["type"] == "operation::finished" and operation == "file::add":
            phase = "verify-app"
            # dmgbuild's ditto call does not check its exit status.
            subprocess.run(
                ["/usr/bin/codesign", "--verify", "--deep", "--strict", event["file"]],
                check=True,
                capture_output=True,
            )

    try:
        if (
            app.name not in {"Crystal.app", "Crystal Preview.app"}
            or not app.is_dir()
            or not background.is_file()
        ):
            raise ValueError("Invalid installer inputs")
        dmgbuild.build_dmg(
            str(output),
            app.stem,
            settings={
                "format": "UDZO",
                "filesystem": "HFS+",
                "files": [str(app)],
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
                "icon_locations": {app.name: (220, 228), "Applications": (500, 228)},
            },
            detach_retries=3,
            callback=progress,
        )
    except Exception:
        print(f"DMG operation failed: phase={phase}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

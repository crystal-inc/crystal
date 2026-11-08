# Stage and append production analytics configuration

`configure-analytics.yml` is a manual production operation dispatched from
`main`. It checks out trusted `main`, tests the helper and validates a complete
JSON configuration locally. It then stages that JSON through the existing
`deploy` SSH connection at:

```text
/home/deploy/crystal-analytics-pending/<github.run_id>/config.json
```

The workflow prints only the staging location. It uploads no helper, logs no
configuration values and creates no downloadable artifact. Pending directories
have mode 0700 and the JSON file has mode 0600. Directory opens reject symlinks;
the writer rejects existing run directories or files instead of overwriting
anything. A retry needs a fresh workflow dispatch and run ID. The workflow uses
no elevated access and does not append to the service configuration, restart
services, deploy code, migrate data or change provider plans.

## One-time administrator append

An administrator uses their existing connection and existing administrator
privilege. There is no helper installation and no permanent permission change.
Copy the reviewed `deploy/ovh/append-analytics-env.py` into a root-owned private
temporary directory on the server (created with `sudo mktemp -d /root/crystal-analytics.XXXXXXXX`), compare its SHA-256 with the local reviewed file, and execute it
once through `/usr/bin/python3 -I -B` with the **new staged JSON file** on standard
input. The administrator's privileged shell must open the staged JSON because
its mode 0600 intentionally prevents other users from reading it.

For example, after replacing `RUN_ID` with the successful workflow's numeric run
ID and verifying the temporary helper's hash:

```sh
ssh crystal-ovh 'sudo -n /bin/sh -c '\''exec /usr/bin/python3 -I -B /root/crystal-analytics.XXXXXXXX/append.py < /home/deploy/crystal-analytics-pending/RUN_ID/config.json'\'''
```

The helper has no command arguments for paths or owners. Its CLI always appends
to `/etc/crystal/api.env`. It accepts only the 15 analytics keys in `KEYS`, as
strings, with no unknown, duplicate or missing keys. Tokens need their expected
`phc_` / `phx_` prefixes; hosts must be the fixed EU endpoints; both RFC3339
periods must contain the current UTC time; attachment bytes must be an integer
from 0 to 1,000,000,000. Input is limited to 16 KiB. Invalid input fails before
the target is opened. `--version` prints `1` without opening configuration.

The helper opens the existing target with write-only, append and no-follow
flags. It requires a regular root-owned file with mode 0600, takes an exclusive
file lock, checks metadata, appends a leading newline and a complete block, and
syncs the file. **It never reads existing environment-file contents.** Existing
bytes remain unchanged; another successful invocation adds another block. A
write or storage failure can leave a partial appended block and must be handled
before a separate restart; there is no truncation or rollback.

After a successful append, remove the new staged JSON and temporary helper. Use
the separately authorized restart or deployment operation to make the service
consume the appended settings. Verify health through the application; do not
read back the environment file.

## GitHub production settings

Reuse `OVH_SSH_KEY`, `OVH_SSH_KNOWN_HOSTS`, `OVH_SSH_HOST`, and `OVH_SSH_USER`.
The SSH user must be `deploy`. The production environment should restrict
deployment branches to `main`.

Store `ANALYTICS_POSTHOG_MANAGEMENT_TOKEN` as a production **secret**. Store all
remaining keys from the helper's allowlist as production **variables**, except
`ANALYTICS_POSTHOG_HOST` and `ANALYTICS_POSTHOG_MANAGEMENT_HOST`, which the
workflow fixes to EU endpoints. The public capture key uses the variable
`ANALYTICS_POSTHOG_TOKEN`. No additional private key or SSH credential is needed.
Missing configuration fails closed.

Set reporting and provider verification flags only after their operational
requirements are satisfied. Set `ANALYTICS_NATIVE_RAW_REPORTS_ENABLED=true` only
with the user's consent to raw report collection. A conservative initial
attachment limit is `100000000` bytes; the helper does not verify billing plans
or establish consent. Exact periods must come from the verified provider billing
window.

## Isolated verification

```sh
node --test deploy/ovh/__tests__/analytics-env-append.test.mjs
```

Tests create disposable configuration fixtures, never open a real environment
file, and replace SSH at its process boundary. The alternate target and owner
arguments exist only on the imported Python function for fixture testing.

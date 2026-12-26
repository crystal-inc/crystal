/** `--import`ed into a spawned process so a macOS-only path runs on every test host. */
Object.defineProperty(process, 'platform', { value: 'darwin' });

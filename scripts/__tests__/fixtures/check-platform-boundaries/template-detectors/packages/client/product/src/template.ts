const executable = `${isTauri}`;
const nested = `${`${globalThis.__TAURI__}`}`;
const safe = `${'isTauri'} ${`__TAURI_INTERNALS__`}`;

void executable;
void nested;
void safe;

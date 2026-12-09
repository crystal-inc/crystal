function returned() {
  return /isTauri/.test('');
}
function thrown() {
  throw /isTauri/;
}
const type = typeof /isTauri/;
void /isTauri/;
delete /isTauri/.source;
async function waited() {
  await /isTauri/;
}
function* yielded() {
  yield /isTauri/;
}
for (const item of /isTauri/) {
  void item;
}
if ('source' in /isTauri/) {
  void 0;
}
if (value instanceof /isTauri/) {
  void 0;
}
switch (value) {
  case /isTauri/:
    break;
  default:
    break;
}
if (false) {
  void 0;
} else /isTauri/.test('');
do /isTauri/.test('');
while (false);

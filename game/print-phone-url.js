// Prints the address to open on the phone (used by "npm run start:phone").
const os = require('os');
const ips = [];
for (const [name, nets] of Object.entries(os.networkInterfaces())) {
  for (const n of nets || []) {
    if ((n.family === 'IPv4' || n.family === 4) && !n.internal) ips.push({ name, address: n.address });
  }
}
ips.sort((a, b) => (/wi-?fi|wlan|wireless/i.test(b.name) ? 1 : 0) - (/wi-?fi|wlan|wireless/i.test(a.name) ? 1 : 0));
const line = '-'.repeat(64);
console.log('\n' + line);
console.log('  MOON RIDER AR - PHONE MODE (back camera)');
console.log(line);
if (ips.length) {
  console.log('  On your PHONE (same Wi-Fi), open Chrome and go to:\n');
  console.log('      https://' + ips[0].address + ':3000\n');
  if (ips.length > 1) console.log('  (other addresses: ' + ips.slice(1).map(i => 'https://' + i.address + ':3000').join('  ') + ')\n');
  console.log('  Chrome will warn "Your connection is not private":');
  console.log('  tap  Advanced  ->  Proceed to ' + ips[0].address + ' (unsafe).');
  console.log('  This is normal: the game uses its own test certificate.');
} else {
  console.log('  No Wi-Fi address found. Connect the laptop to Wi-Fi (or your phone hotspot).');
}
console.log('\n  Wait until you see "Compiled" below before opening it on the phone.');
console.log(line + '\n');

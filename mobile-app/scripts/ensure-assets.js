const fs = require('fs');
const path = require('path');

const assetsDir = path.join(__dirname, '..', 'assets');
const minimalPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const required = ['icon.png', 'splash.png', 'adaptive-icon.png', 'notification-icon.png'];

fs.mkdirSync(assetsDir, { recursive: true });

let created = 0;
for (const file of required) {
  const target = path.join(assetsDir, file);
  if (!fs.existsSync(target)) {
    fs.writeFileSync(target, minimalPng);
    created += 1;
    console.log(`created assets/${file}`);
  }
}

if (created === 0) {
  console.log('All required assets already exist.');
} else {
  console.log(`Created ${created} placeholder asset(s). Replace with production artwork before store release.`);
}

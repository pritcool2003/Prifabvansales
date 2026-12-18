const fs = require('fs');
const path = require('path');

function cleanTsOutputs(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== '.git') {
        cleanTsOutputs(fullPath);
      }
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      const baseName = fullPath.slice(0, -3); // remove .ts
      for (const ext of ['.js', '.js.map', '.d.ts']) {
        const generatedFile = baseName + ext;
        if (fs.existsSync(generatedFile)) {
          try {
            fs.unlinkSync(generatedFile);
            console.log(`Cleaned compiled artifact: ${generatedFile}`);
          } catch (err) {
            console.error(`Failed to delete ${generatedFile}:`, err);
          }
        }
      }
    }
  }
}

cleanTsOutputs(path.join(__dirname, '..', 'server'));

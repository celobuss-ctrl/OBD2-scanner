// Gera o index.html (app completo em um arquivo) a partir de src/ui.html e src/obd-core.js
// Uso: node src/build.js
const fs = require('fs');
const path = require('path');
const raiz = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(__dirname, 'ui.html'), 'utf8');
const core = fs.readFileSync(path.join(__dirname, 'obd-core.js'), 'utf8')
  .replace(/\nif \(typeof module !== 'undefined'\).*\n?/, '\n');
let html = ui
  .replace('/*__CORE__*/', () => core.trimEnd() + '\n')
  .replace('<title>Scanner OBD2</title>', '<title>Scanner OBD2</title>\n<link rel="manifest" href="manifest.json">\n<link rel="icon" href="icon-192.png">\n<link rel="apple-touch-icon" href="icon-192.png">')
  .replace('</script>\n</body>', "if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});\n</script>\n</body>");
fs.writeFileSync(path.join(raiz, 'index.html'), html);
console.log('index.html gerado (' + html.length + ' bytes)');

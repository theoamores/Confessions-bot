// Point d'entrée de Murmure : lance le dashboard et le bot ensemble.
//   node index.js
import { spawnSync } from 'node:child_process';
import { createRequire, register } from 'node:module';
import { dirname } from 'node:path';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20 || (major === 20 && minor < 12)) {
  console.error(`Murmure demande Node.js 20.12 ou plus récent (version actuelle : ${process.versions.node}).`);
  process.exit(1);
}

// Les chemins comme ./data partent de ce dossier, quel que soit l'endroit d'où on lance la commande.
process.chdir(import.meta.dirname);

// Avant la version 24, Node ne lit pas le TypeScript : src/loader.js s'en charge.
if (major < 24) register('./src/loader.js', import.meta.url);
// Avant la 22.13, Node n'a pas de SQLite intégré.
if (major < 22 || (major === 22 && minor < 13)) prepareSqlite();

/** Télécharge le module SQLite adapté à cette machine s'il manque ou vient d'un autre ordinateur. */
function prepareSqlite() {
  const require = createRequire(import.meta.url);
  // Testé dans un processus à part : un module qui a échoué ne se recharge pas proprement.
  const works = () => spawnSync(process.execPath, ['-e', "new (require('better-sqlite3'))(':memory:').close()"], { stdio: 'ignore' }).status === 0;
  if (works()) return;
  console.log('Préparation de SQLite pour ce serveur…');
  try {
    const folder = dirname(require.resolve('better-sqlite3/package.json'));
    const installer = createRequire(`${folder}/package.json`).resolve('prebuild-install/bin.js');
    spawnSync(process.execPath, [installer], { cwd: folder, stdio: 'inherit', timeout: 120_000 });
  } catch {
    // Paquet absent : le message ci-dessous explique quoi faire.
  }
  if (works()) return;
  console.error('SQLite n’a pas pu être préparé. Supprime le dossier node_modules, puis redémarre pour relancer « npm install ».');
  process.exit(1);
}

try {
  process.loadEnvFile('.env');
} catch (error) {
  // Sans fichier .env, on utilise les variables fournies par l'hébergeur.
  if (error.code !== 'ENOENT') throw error;
}

try {
  await import('./src/web/index.ts');
  await import('./src/bot/index.ts');
} catch (error) {
  console.error('Murmure n’a pas pu démarrer :', error.message);
  process.exit(1);
}

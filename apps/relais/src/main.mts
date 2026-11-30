/**
 * Point d'entrée du relais. Configuration par variables d'environnement (posées par le job builder, tâche builder-relais) :
 *   APERCU_DOMAINE       domaine public des aperçus (obligatoire)
 *   NOMAD_SECRETS_DIR    dossier de secrets de la tâche : api.sock de la Task API
 *   NOMAD_TOKEN          jeton de l'identité de tâche (lecture du catalogue seulement)
 *   RELAIS_NAMESPACE     espace de noms des ateliers (défaut builder)
 *   RELAIS_PORT          port d'écoute (défaut 8080)
 */
import { join } from 'node:path';

import { creerRelais } from './relais.mts';
import { creerResolveur } from './resolution.mts';

const domaine = process.env.APERCU_DOMAINE ?? '';
if (!/^[a-z0-9.-]+$/i.test(domaine)) {
    console.error(JSON.stringify({ tag: '[relais]', evenement: 'echec', message: 'APERCU_DOMAINE absent ou invalide' }));
    process.exit(1);
}

const secrets = process.env.NOMAD_SECRETS_DIR;
const resoudre = creerResolveur({
    socket: secrets ? join(secrets, 'api.sock') : null,
    jeton: process.env.NOMAD_TOKEN ?? '',
    namespace: process.env.RELAIS_NAMESPACE || 'builder',
});
const port = Number(process.env.RELAIS_PORT || 8080);
const serveur = creerRelais({ domaine, resoudre });

serveur.listen(port, '0.0.0.0', () => {
    console.log(JSON.stringify({ tag: '[relais]', evenement: 'ecoute', port }));
});

const arreter = () => serveur.close(() => process.exit(0));
process.on('SIGTERM', arreter);
process.on('SIGINT', arreter);

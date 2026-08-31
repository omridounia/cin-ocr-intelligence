# CIN OCR Intelligence

Application web locale de lecture structurée du recto d’une carte nationale d’identité marocaine. Le projet combine une interface React, un service Node.js et un modèle de vision exécuté localement avec Ollama.

L’utilisateur importe une photo, vérifie ou corrige les quatre coins du document, applique une correction de perspective, puis obtient cinq champs latins dans un JSON validé :

- prénom ;
- nom ;
- date de naissance ;
- numéro de CIN ;
- date de fin de validité.

> [!IMPORTANT]
> Les images présentes dans ce dépôt sont exclusivement des spécimens fictifs créés pour les tests. Aucune pièce d’identité réelle ni donnée personnelle réelle n’est utilisée.

## Points clés

- Import JPEG, PNG ou WebP par glisser-déposer ou sélecteur de fichier.
- Détection automatique du document et de ses quatre coins avec OpenCV.js.
- Remise à l’horizontale d’une carte détectée à 90°.
- Ajustement manuel des coins lorsque la détection doit être corrigée.
- Transformation de perspective effectuée dans le navigateur.
- Extraction locale avec `gemma3:4b` via Ollama, sans service OCR payant.
- Prompt versionné `cin-v7`, température nulle et règle explicite de non-invention.
- Seconde transcription optique indépendante pour chacun des cinq champs.
- Contrôles déterministes avec Sharp : reflets localisés, numéro tronqué et contenu coupé par un bord.
- Rejet des images hors périmètre avec le statut `not-cin`.
- Rejet d’une CIN physiquement coupée : aucun champ n’est publié.
- Résultat partiel pour une CIN complète dont certains champs sont réellement masqués ou illisibles.
- Validation stricte des valeurs, preuves et statuts avec Zod.
- Copie et téléchargement du résultat JSON.
- Aucune persistance serveur des images.

## Architecture

```mermaid
flowchart LR
    A[Image fictive] --> B[React]
    B --> C[OpenCV.js]
    C --> D[Détection et orientation]
    D --> E[Ajustement des 4 coins]
    E --> F[Correction de perspective]
    F --> G[Pré-contrôles locaux]
    G --> H[API Express]
    H --> I[Validation binaire]
    I --> J[Ollama / Gemma 3 4B]
    J --> K[Extraction principale]
    J --> L[Audit optique indépendant]
    I --> M[Audit déterministe Sharp]
    K --> N[Validation champ par champ]
    L --> N
    M --> N
    N --> O[JSON cin-reader.v1]
```

Le navigateur prépare la géométrie du document. Le serveur valide ensuite le fichier réel, appelle le modèle local, compare deux lectures optiques et applique des contrôles déterministes avant de publier une valeur.

### Règles de publication

- Une carte complète avec cinq champs confirmés produit `success`.
- Une carte complète avec un ou plusieurs champs illisibles produit `partial` ; seuls les champs confirmés sont conservés.
- Une carte physiquement coupée produit `unreadable` avec cinq valeurs `null` et une demande de nouvelle photo.
- Un support qui n’est pas une CIN marocaine recto produit `not-cin` avec cinq valeurs `null`.
- Une erreur technique produit `error` sans exposer la réponse brute du modèle.

### Arborescence

```text
client/
  src/
    components/document-scanner/  détection, coins et perspective
    App.tsx                       workflow et résultat structuré
    documentPreparation.ts       rotation et préparation de l’image
    imageQuality.ts              pré-contrôles de capture
server/
  app.ts                         routes HTTP
  cin.analysis.ts                orchestration des contrôles
  cin.prompt.ts                  prompt OCR versionné
  image.integrity.ts             audits déterministes des pixels
  ollama.vision.ts               communication avec Ollama
  upload.validation.ts           contrôle du fichier reçu
  vision.response.ts             validation indépendante des champs
shared/
  cin.contract.ts                contrat TypeScript/Zod partagé
scripts/
  evaluate-specimens.ts          campagne locale reproductible
test-data/
  manifest.json                  vérité terrain et comportements attendus
  *.jpg                          onze spécimens fictifs
test-results/
  summary.json                   synthèse de la dernière campagne
  *.json                         réponse détaillée par spécimen
```

## Prérequis

- Windows 10/11, macOS ou Linux.
- Node.js 22 ou plus récent.
- npm 10 ou plus récent.
- Ollama installé et démarré.
- Environ 3,3 Go disponibles pour `gemma3:4b`, ainsi que la mémoire nécessaire à son exécution.

Ressources officielles :

- [Installation d’Ollama](https://docs.ollama.com/quickstart)
- [Ollama sous Windows](https://docs.ollama.com/windows)
- [Gemma 3 dans Ollama](https://ollama.com/library/gemma3)

Le projet ne nécessite ni Python, ni clé cloud, ni service OCR payant.

## Installation

### 1. Cloner le dépôt

```powershell
git clone https://github.com/omridounia/cin-ocr-intelligence.git
cd cin-ocr-intelligence
```

Toutes les commandes suivantes doivent être exécutées à la racine, dans le dossier contenant `package.json`.

### 2. Installer les dépendances verrouillées

```powershell
npm ci
```

`npm ci` utilise `package-lock.json` et reproduit les versions testées. `npm install` n’est nécessaire que pour modifier volontairement les dépendances.

### 3. Installer le modèle

Démarrez Ollama, puis exécutez :

```powershell
ollama pull gemma3:4b
ollama list
```

`ollama list` doit contenir `gemma3:4b`. Si votre installation ne démarre pas automatiquement le service :

```powershell
ollama serve
```

Gardez ce terminal ouvert.

## Démarrage en développement

### Terminal 1 — API

```powershell
npm run dev:server
```

Sortie attendue :

```text
API CIN OCR disponible sur http://127.0.0.1:3001
```

### Terminal 2 — interface React

```powershell
npm run dev
```

Ouvrez l’adresse affichée par Vite, normalement [http://localhost:5173](http://localhost:5173). Si ce port est déjà occupé, Vite indique automatiquement un autre port.

### Vérification rapide

PowerShell :

```powershell
Invoke-RestMethod http://127.0.0.1:3001/api/health
Invoke-RestMethod http://127.0.0.1:3001/api/engine-status
```

macOS ou Linux :

```bash
curl http://127.0.0.1:3001/api/health
curl http://127.0.0.1:3001/api/engine-status
```

Réponses attendues :

```json
{ "status": "ok" }
```

```json
{ "status": "ready", "model": "gemma3:4b" }
```

## Utilisation

1. Déposer une image fictive ou cliquer sur **Choisir une image**.
2. Laisser l’application détecter le document et corriger automatiquement une rotation à 90°.
3. Vérifier le contour turquoise.
4. Déplacer les poignées sur les quatre coins physiques si nécessaire.
5. Cliquer sur **Redresser le document**.
6. Vérifier l’image préparée et les pré-contrôles.
7. Cliquer sur **Lancer l’analyse**.
8. Consulter les champs puis copier ou télécharger le JSON.

L’ajustement manuel reste volontairement possible : le serveur réalise ensuite le contrôle final de complétude. Si un bord physique ou du contenu imprimé est coupé, aucun champ n’est publié et l’interface demande une nouvelle photo.

Sur ordinateur, le bouton ouvre un sélecteur de fichiers. Sur un mobile compatible, le système peut également proposer l’appareil photo. Aucune webcam n’est forcée sur ordinateur.

La première analyse peut être plus lente pendant le chargement du modèle en mémoire.

## Contrat JSON

Le contrat public est `cin-reader.v1`.

Chaque champ possède :

- `value` : texte normalisé ou `null` ;
- `status: "verified"` lorsque la valeur est confirmée ;
- `status: "uncertain"` lorsque la valeur n’est pas publiable.

Statuts d’analyse :

- `success` : cinq champs confirmés ;
- `partial` : au moins un champ confirmé et au moins un champ incertain ;
- `not-cin` : support hors périmètre ;
- `unreadable` : carte coupée ou aucune donnée publiable ;
- `error` : fichier rejeté, moteur indisponible ou erreur interne sûre.

Exemple de résultat partiel :

```json
{
  "schemaVersion": "cin-reader.v1",
  "engineVersion": "ocr-v1",
  "document": {
    "type": "cin_marocaine",
    "side": "recto",
    "script": "latin"
  },
  "warnings": [
    "Le champ numeroCIN n'a pas pu être confirmé par une transcription visible complète."
  ],
  "status": "partial",
  "fields": {
    "prénom": { "value": "SALMA", "status": "verified" },
    "nom": { "value": "OUAZZANI", "status": "verified" },
    "dateNaissance": { "value": "1997-12-25", "status": "verified" },
    "numeroCIN": { "value": null, "status": "uncertain" },
    "dateFinValidite": { "value": "2035-05-07", "status": "verified" }
  }
}
```

### Codes HTTP sûrs

| Situation | HTTP | Code public |
|---|---:|---|
| Fichier invalide, trop volumineux ou non autorisé | 400 | `FILE_REJECTED` |
| Ollama inaccessible | 503 | `OCR_UNAVAILABLE` |
| Réponse inexploitable ou erreur interne neutralisée | 500 | `INTERNAL_ERROR` |

Les réponses d’erreur conservent les cinq champs à `null` et n’exposent ni pile technique ni sortie brute du modèle.

## Configuration

Toutes les variables sont facultatives.

| Variable | Valeur par défaut | Rôle |
|---|---|---|
| `CIN_VISION_MODEL` | `gemma3:4b` | Modèle multimodal Ollama |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434/api/chat` | Point d’entrée Ollama |
| `PORT` | `3001` | Port de l’API Express |
| `CIN_API_PROXY_TARGET` | `http://127.0.0.1:3001` | Cible du proxy Vite |
| `CIN_API_BASE_URL` | `http://127.0.0.1:3001` | Base utilisée par la campagne d’évaluation |

Exemple PowerShell :

```powershell
$env:CIN_VISION_MODEL = "gemma3:4b"
$env:PORT = "3100"
npm run dev:server
```

Dans un second terminal :

```powershell
$env:CIN_API_PROXY_TARGET = "http://127.0.0.1:3100"
npm run dev
```

Le fonctionnement local par défaut ne nécessite aucun fichier `.env`. Les fichiers `.env*` sont ignorés, à l’exception d’un éventuel `.env.example` sans secret.

## Tests et build

### Tests automatisés

```powershell
npm test
```

État vérifié le 31 août 2026 : **70 tests réussis sur 70**.

La suite couvre notamment :

- contrat JSON et statuts métier ;
- prompt versionné et paramètres Ollama ;
- validation indépendante des cinq champs ;
- dates plausibles et format du numéro CIN ;
- reflets, masques et contenu coupé aux bords ;
- extensions, MIME, signatures binaires et tailles ;
- scanner, rotation, perspective et contrôles de capture ;
- réponses HTTP sûres et thème de l’interface.

### Build de production

```powershell
npm run build
```

Le build exécute le contrôle TypeScript puis génère l’interface dans `dist/`.

Pour vérifier ce build localement :

```powershell
# Terminal 1
npm run start:server

# Terminal 2
npm run preview
```

Ouvrez [http://localhost:4173](http://localhost:4173).

## Jeu d’essai reproductible

`test-data/` contient onze images fictives et un manifeste de vérité terrain. Les scénarios couvrent :

1. CIN complète frontale ;
2. CIN complète inclinée ;
3. numéro masqué ;
4. date de naissance masquée par un reflet ;
5. CIN coupée ;
6. support qui n’est pas une CIN ;
7. faible luminosité ;
8. rotation à 90° ;
9. ombre et obstruction ;
10. surexposition ;
11. nouvelle capture lisible.

### Relancer la campagne

Avec Ollama et l’API déjà démarrés :

```powershell
npm run evaluate:specimens
```

Le script vérifie les services, analyse chaque image séquentiellement, écrit un JSON par image puis régénère `test-results/summary.json`.

> [!NOTE]
> La campagne appelle directement l’API. Lorsqu’un scénario exige une préparation déterministe pour reproduire le navigateur, celle-ci est déclarée dans `manifest.json`. Le scénario 8 applique ainsi le recadrage et la rotation attendus avant l’analyse.

### Dernière campagne

- Date : 31 août 2026.
- Node.js : 22.14.0.
- npm : 10.9.2.
- Ollama : 0.33.0.
- Modèle : `gemma3:4b`.
- Prompt : `cin-v7`.
- Température : `0`.

| # | Scénario | Statut API | Résultat essentiel |
|---:|---|---|---|
| 01 | complète frontale | `success` | 5/5 champs |
| 02 | complète inclinée, image brute | `partial` | 4/5 champs ; numéro non confirmé sur cette exécution |
| 03 | numéro masqué | `partial` | numéro `null`, 4 champs conservés |
| 04 | reflet sur la naissance | `partial` | naissance `null`, 4 champs conservés |
| 05 | carte coupée | `unreadable` | 5 champs `null`, nouvelle photo demandée |
| 06 | support non-CIN | `not-cin` | 5 champs `null` |
| 07 | faible lumière | `success` | 5/5 champs |
| 08 | rotation 90°, image préparée | `success` | rotation et recadrage appliqués avant l’API |
| 09 | ombre et obstruction | `partial` | seul le champ confirmé est conservé |
| 10 | surexposition lisible | `success` | 5/5 champs |
| 11 | nouvelle capture | `success` | 5/5 champs |

Le modèle étant génératif, une nouvelle campagne peut varier. Le dépôt conserve l’instantané exact de la dernière exécution ; onze images ne suffisent pas à annoncer un taux de précision généralisable.

## Dépannage

### Le moteur local est indisponible

1. Ouvrir Ollama.
2. Vérifier `ollama list`.
3. Installer le modèle avec `ollama pull gemma3:4b` si nécessaire.
4. Vérifier [http://127.0.0.1:3001/api/engine-status](http://127.0.0.1:3001/api/engine-status).
5. Actualiser l’état du moteur dans l’interface.

### `OLLAMA_INVALID_RESPONSE`

Ollama a répondu, mais la réponse reçue n’était pas exploitable. Les causes possibles sont un chargement interrompu, une mémoire insuffisante, un redémarrage pendant l’inférence, une sortie tronquée ou une installation incomplète du modèle.

Redémarrez Ollama, vérifiez `ollama list`, puis recommencez sur une image lisible. Le serveur transforme ce cas en erreur sûre et ne publie aucune donnée non validée.

### Le port 3001 est occupé

Configurez `PORT` et `CIN_API_PROXY_TARGET` avec la même nouvelle adresse, comme expliqué dans [Configuration](#configuration).

### L’analyse reste désactivée

Vérifiez que :

- le document a été redressé ;
- l’état du moteur est **Prêt** ;
- le fichier est une image JPEG, PNG ou WebP de 7 Mo maximum.

## Sécurité, confidentialité et limites

Mesures présentes :

- modèle et traitement exécutés localement ;
- aucune persistance d’image dans l’API ;
- corps JSON limité à 10 Mo et image limitée à 7 Mo ;
- liste blanche d’extensions et de types MIME ;
- vérification de la signature binaire ;
- schémas Zod stricts ;
- température nulle et preuves visuelles obligatoires ;
- double lecture optique indépendante ;
- audits déterministes des pixels ;
- réponse brute du modèle jamais transmise au client ;
- erreurs techniques neutralisées.

Limites :

- prototype de démonstration, non certifié pour une décision administrative ;
- contrôles déterministes calibrés sur les spécimens et à valider sur un corpus plus large ;
- qualité dépendante du cadrage, de l’éclairage et de la netteté ;
- modèle local pouvant produire des variations malgré une température nulle ;
- absence d’authentification, de stockage, d’OCR arabe et de traitement du verso.

Pour un usage réel, il faudrait ajouter un corpus représentatif, des métriques par champ, une revue humaine, du chiffrement, une politique de conservation, une journalisation sans données sensibles et des tests d’attaque documentaire.

## Résultats JSON des spécimens

Les enveloppes complètes, les avertissements et les codes HTTP sont disponibles dans [`test-results/summary.json`](test-results/summary.json). Chaque bloc ci-dessous reprend le résultat métier observé lors de la campagne du 31 août 2026.

<details>
<summary><strong>01 — CIN complète frontale</strong></summary>

![Spécimen 01](test-data/01-cin-complete-frontale.jpg)

[`test-results/01-cin-complete-frontale.json`](test-results/01-cin-complete-frontale.json)

```json
{
  "status": "success",
  "fields": {
    "prénom": { "value": "YASMINE", "status": "verified" },
    "nom": { "value": "EL MANSOURI", "status": "verified" },
    "dateNaissance": { "value": "1994-04-17", "status": "verified" },
    "numeroCIN": { "value": "D112387", "status": "verified" },
    "dateFinValidite": { "value": "2034-11-30", "status": "verified" }
  }
}
```

</details>

<details>
<summary><strong>02 — CIN complète inclinée, image brute</strong></summary>

![Spécimen 02](test-data/02-cin-complete-inclinee.jpg)

[`test-results/02-cin-complete-inclinee.json`](test-results/02-cin-complete-inclinee.json)

```json
{
  "status": "partial",
  "fields": {
    "prénom": { "value": "AMINE", "status": "verified" },
    "nom": { "value": "BERRADA", "status": "verified" },
    "dateNaissance": { "value": "1988-09-02", "status": "verified" },
    "numeroCIN": { "value": null, "status": "uncertain" },
    "dateFinValidite": { "value": "2033-06-14", "status": "verified" }
  }
}
```

</details>

<details>
<summary><strong>03 — Numéro CIN masqué</strong></summary>

![Spécimen 03](test-data/03-cin-numero-masque.jpg)

[`test-results/03-cin-numero-masque.json`](test-results/03-cin-numero-masque.json)

```json
{
  "status": "partial",
  "fields": {
    "prénom": { "value": "SALMA", "status": "verified" },
    "nom": { "value": "OUAZZANI", "status": "verified" },
    "dateNaissance": { "value": "1997-12-25", "status": "verified" },
    "numeroCIN": { "value": null, "status": "uncertain" },
    "dateFinValidite": { "value": "2035-05-07", "status": "verified" }
  }
}
```

</details>

<details>
<summary><strong>04 — Reflet sur la date de naissance</strong></summary>

![Spécimen 04](test-data/04-cin-date-partielle.jpg)

[`test-results/04-cin-date-partielle.json`](test-results/04-cin-date-partielle.json)

```json
{
  "status": "partial",
  "fields": {
    "prénom": { "value": "NABIL", "status": "verified" },
    "nom": { "value": "BENNANI", "status": "verified" },
    "dateNaissance": { "value": null, "status": "uncertain" },
    "numeroCIN": { "value": "W174893", "status": "verified" },
    "dateFinValidite": { "value": "2031-02-09", "status": "verified" }
  }
}
```

</details>

<details>
<summary><strong>05 — CIN coupée</strong></summary>

![Spécimen 05](test-data/05-cin-coupee.jpg)

[`test-results/05-cin-coupee.json`](test-results/05-cin-coupee.json)

```json
{
  "status": "unreadable",
  "warnings": [
    "CIN incomplète : aucun champ n'est publié. Importez une nouvelle photo montrant la carte entière."
  ],
  "fields": {
    "prénom": { "value": null, "status": "uncertain" },
    "nom": { "value": null, "status": "uncertain" },
    "dateNaissance": { "value": null, "status": "uncertain" },
    "numeroCIN": { "value": null, "status": "uncertain" },
    "dateFinValidite": { "value": null, "status": "uncertain" }
  }
}
```

</details>

<details>
<summary><strong>06 — Support non-CIN</strong></summary>

![Spécimen 06](test-data/06-non-cin.jpg)

[`test-results/06-non-cin.json`](test-results/06-non-cin.json)

```json
{
  "status": "not-cin",
  "fields": {
    "prénom": { "value": null, "status": "uncertain" },
    "nom": { "value": null, "status": "uncertain" },
    "dateNaissance": { "value": null, "status": "uncertain" },
    "numeroCIN": { "value": null, "status": "uncertain" },
    "dateFinValidite": { "value": null, "status": "uncertain" }
  }
}
```

</details>

<details>
<summary><strong>07 — Faible luminosité</strong></summary>

![Spécimen 07](test-data/07-cin-faible-lumiere.jpg)

[`test-results/07-cin-faible-lumiere.json`](test-results/07-cin-faible-lumiere.json)

```json
{
  "status": "success",
  "fields": {
    "prénom": { "value": "YASMINE", "status": "verified" },
    "nom": { "value": "EL MANSOURI", "status": "verified" },
    "dateNaissance": { "value": "1994-04-17", "status": "verified" },
    "numeroCIN": { "value": "D112387", "status": "verified" },
    "dateFinValidite": { "value": "2034-11-30", "status": "verified" }
  }
}
```

</details>

<details>
<summary><strong>08 — Rotation à 90°, image préparée</strong></summary>

![Spécimen 08](test-data/08-cin-rotation-90.jpg)

[`test-results/08-cin-rotation-90.json`](test-results/08-cin-rotation-90.json)

```json
{
  "status": "success",
  "fields": {
    "prénom": { "value": "AMINE", "status": "verified" },
    "nom": { "value": "BERRADA", "status": "verified" },
    "dateNaissance": { "value": "1988-09-02", "status": "verified" },
    "numeroCIN": { "value": "W223758", "status": "verified" },
    "dateFinValidite": { "value": "2033-06-14", "status": "verified" }
  }
}
```

La préparation déclarée dans le manifeste reproduit la remise à l’horizontale effectuée dans le navigateur.

</details>

<details>
<summary><strong>09 — Ombre et obstruction</strong></summary>

![Spécimen 09](test-data/09-cin-ombre-main.jpg)

[`test-results/09-cin-ombre-main.json`](test-results/09-cin-ombre-main.json)

```json
{
  "status": "partial",
  "fields": {
    "prénom": { "value": null, "status": "uncertain" },
    "nom": { "value": null, "status": "uncertain" },
    "dateNaissance": { "value": null, "status": "uncertain" },
    "numeroCIN": { "value": null, "status": "uncertain" },
    "dateFinValidite": { "value": "2032-08-18", "status": "verified" }
  }
}
```

</details>

<details>
<summary><strong>10 — Surexposition lisible</strong></summary>

![Spécimen 10](test-data/10-cin-surexposee.jpg)

[`test-results/10-cin-surexposee.json`](test-results/10-cin-surexposee.json)

```json
{
  "status": "success",
  "fields": {
    "prénom": { "value": "NABIL", "status": "verified" },
    "nom": { "value": "BENNANI", "status": "verified" },
    "dateNaissance": { "value": "1972-03-08", "status": "verified" },
    "numeroCIN": { "value": "W174893", "status": "verified" },
    "dateFinValidite": { "value": "2031-02-09", "status": "verified" }
  }
}
```

</details>

<details>
<summary><strong>11 — Nouvelle capture lisible</strong></summary>

![Spécimen 11](test-data/11-cin-lina-bien-prise.jpg)

[`test-results/11-cin-lina-bien-prise.json`](test-results/11-cin-lina-bien-prise.json)

```json
{
  "status": "success",
  "fields": {
    "prénom": { "value": "LINA", "status": "verified" },
    "nom": { "value": "IDRISSI", "status": "verified" },
    "dateNaissance": { "value": "1995-07-29", "status": "verified" },
    "numeroCIN": { "value": "A749204", "status": "verified" },
    "dateFinValidite": { "value": "2032-08-18", "status": "verified" }
  }
}
```

</details>

export const CIN_VISION_PROMPT_VERSION = "cin-v7" as const;

export const DEFAULT_CIN_VISION_MODEL = "gemma3:4b" as const;

const configuredVisionModel = process.env.CIN_VISION_MODEL?.trim();

/**
 * Gemma 3 4B est utilisé par défaut. La variable d'environnement permet de
 * comparer un autre modèle local sans modifier ni recompiler le code.
 */
export const CIN_VISION_MODEL = configuredVisionModel || DEFAULT_CIN_VISION_MODEL;

/**
 * Instruction métier envoyée au modèle de vision local.
 * La réponse est un contrat interne enrichi d'une preuve textuelle. Le serveur
 * transforme ensuite ce contrat en sortie publique cin-reader.v1.
 */
export function buildCinExtractionPrompt(): string {
  return `
[RÔLE]
Tu es un moteur de transcription documentaire prudent. Tu lis uniquement les caractères réellement visibles dans l'image fournie. Tu n'invente aucune information et tu ne complètes jamais une valeur tronquée avec une valeur probable.

[MISSION]
Détermine si l'image montre le recto d'une CIN marocaine fictive. Pour une CIN reconnue, traite uniquement cinq champs en caractères latins : nom, prénom, date de naissance, numéro de CIN et date de fin de validité.

[NOM ET PRÉNOM]
- "nom" désigne le nom de famille ou patronyme. Sur les spécimens de ce projet, il se trouve généralement sur la deuxième ligne latine de l'identité.
- "prénom" désigne le prénom de la personne. Sur les spécimens de ce projet, il se trouve généralement sur la première ligne latine de l'identité.
- Ne permute jamais ces deux valeurs pour reproduire simplement l'ordre des lignes : respecte leur sens, puis conserve leur transcription exacte.

[PÉRIMÈTRE]
- Ignore totalement l'arabe.
- Ignore le verso, la photographie, les logos, les signatures et les textes décoratifs.
- N'utilise aucune connaissance externe, aucun exemple connu et aucune valeur mémorisée.
- Ne déduis jamais une valeur depuis la photographie, le contexte ou une position supposée.

[RÈGLE ABSOLUE DE NON-INVENTION]
Pour chaque champ, commence par recopier dans "evidence" la séquence exacte de caractères latins ou de chiffres que tu vois dans l'image.

- "evidence" doit être une transcription exacte de la valeur visible, sans le libellé du champ.
- Un reflet blanc, une surexposition, une ombre, un flou ou un bord de cadrage qui masque ne serait-ce qu'un caractère rend le champ entier incertain.
- Ne lis jamais à travers un reflet et ne reconstruis jamais les caractères masqués à partir des caractères voisins.
- Si la valeur est coupée, floue, ambiguë ou partielle, utilise le statut "uncertain" et retourne la valeur null.
- Une preuve partielle peut être conservée dans "evidence", mais elle ne permet jamais de produire une valeur.
- Utilise le statut "verified" seulement si la valeur entière et sa preuve exacte sont clairement visibles.
- Si tu ne peux pas recopier une preuve exacte, retourne la valeur null et "evidence": null.

[DATES]
Une date n'est vérifiée que si le jour, le mois et l'année à quatre chiffres sont tous clairement visibles dans la même zone.

Avant de vérifier une date, compte visuellement ses huit chiffres. Si tu ne peux pas désigner les huit chiffres non masqués dans l'image, la valeur doit être null. Les préfixes probables "19" et "20" ne doivent jamais être déduits.

Exemples obligatoires :
- si l'image montre seulement "05/12", retourne la valeur null ; n'ajoute jamais une année ;
- si l'image montre "05/12/" puis une zone blanche brillante à la place de l'année, retourne "value": null, "status": "uncertain", "evidence": "05/12" ;
- si l'image montre seulement "Valable jusqu'au" sans date complète, retourne la valeur null ;
- transforme "05/12/1995" en "1995-12-05" uniquement lorsque les huit chiffres sont visibles ; conserve alors "05/12/1995" comme preuve.

[AUTRES CHAMPS]
- Pour le nom et le prénom, la valeur doit reproduire la preuve, à la casse près et après réduction des espaces multiples. Ne fusionne pas deux lignes ambiguës et applique la distinction patronyme/prénom définie plus haut.
- Pour le numéro CIN, tous les caractères doivent être visibles. La valeur peut seulement être mise en majuscules et débarrassée des espaces ou tirets clairement présents dans la preuve.
- Lorsqu'un libellé ou l'association entre un libellé et une valeur n'est pas suffisamment clair, retourne la valeur null.

[CLASSIFICATION]
- Avant de lire les champs, cherche les marqueurs officiels du recto : « ROYAUME DU MAROC » et « CARTE NATIONALE D'IDENTITE », associés à la mise en page d'une carte nationale.
- "cin" : utilise cette classe uniquement si ces marqueurs permettent de reconnaître clairement le recto d'une CIN marocaine fictive, même si certains champs sont incertains ;
- Une carte de bibliothèque, carte d'adhérent, badge, permis ou autre carte avec portrait n'est jamais une CIN.
- "not-cin" : le document ne correspond pas au périmètre ;
- "unreadable" : le document semble correspondre, mais aucun des cinq champs ne peut être vérifié.

[CONTRAT JSON INTERNE]
Réponds avec exactement cet objet JSON, sans clé supplémentaire :

{
  "classification": "cin | not-cin | unreadable",
  "fields": {
    "prénom": {
      "value": "string ou null",
      "status": "verified ou uncertain",
      "evidence": "transcription exacte ou null"
    },
    "nom": {
      "value": "string ou null",
      "status": "verified ou uncertain",
      "evidence": "transcription exacte ou null"
    },
    "dateNaissance": {
      "value": "YYYY-MM-DD ou null",
      "status": "verified ou uncertain",
      "evidence": "date complète visible ou transcription partielle ou null"
    },
    "numeroCIN": {
      "value": "string ou null",
      "status": "verified ou uncertain",
      "evidence": "transcription exacte ou null"
    },
    "dateFinValidite": {
      "value": "YYYY-MM-DD ou null",
      "status": "verified ou uncertain",
      "evidence": "date complète visible ou transcription partielle ou null"
    }
  }
}

[COHÉRENCE OBLIGATOIRE]
- Un champ "verified" doit avoir une valeur non nulle et une preuve non nulle qui correspondent exactement.
- Un champ "uncertain" doit toujours avoir une valeur null.
- Pour "not-cin" ou "unreadable", les cinq valeurs doivent être null et les cinq statuts "uncertain".

[INTERDICTIONS DE SORTIE]
Retourne uniquement l'objet JSON final. N'ajoute aucun texte, aucun Markdown, aucun commentaire et aucune clé supplémentaire. Ne révèle pas ton raisonnement.
`.trim();
}

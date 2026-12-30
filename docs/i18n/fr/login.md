# Serveur de connexion commun

Ce serveur centralise la connexion Google pour éviter de configurer Google sur chaque instance d’Anthill. Il transmet le nom, l’adresse e-mail et l’URL de la photo vérifiés à l’instance qui a lancé la connexion. Il ne conserve aucune de ces données et ne requiert aucune dépendance.

L’adresse par défaut est `https://anthill-login.vercel.app`. Ne suivez ces étapes que si project820 vous a autorisé à exploiter votre propre serveur et à effectuer les modifications de fichiers indiquées à l’étape 1.

## Héberger votre propre serveur

1. Si vous hébergez le service ailleurs que sur Vercel, remplacez le nom de l’hébergeur dans l’avis de confidentialité. Supprimez `public/google….html`, le fichier de validation auprès de Google de la propriété de l’adresse par défaut.
2. Dans Google Cloud, créez un client OAuth de type **Application Web**. Ajoutez `https://<votre adresse>/google/callback` aux URI de redirection autorisés. Utilisez uniquement les portées `openid`, `email` et `profile`.
3. Sur Vercel, créez un projet à partir de ce dépôt et choisissez `login` comme répertoire racine (**Root Directory**). `vercel.json` définit le reste de la configuration.
4. Renseignez les quatre variables dans l’environnement **Production**, puis déployez. Indiquez dans `LOGIN_CONTACT` l’adresse e-mail de contact affichée dans l’avis de confidentialité. Si vous la laissez vide, la page renvoie au profil GitHub de project820.

| Nom | Valeur |
|---|---|
| `GOOGLE_CLIENT_ID` | ID client se terminant par `….apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | Secret client |
| `LOGIN_SEAL_KEY` | 32 octets aléatoires encodés en base64url |
| `LOGIN_ORIGIN` | `https://<votre adresse>`, sans `/` final |

Générez `LOGIN_SEAL_KEY` avec la commande suivante.

```sh
node -e "console.log(crypto.randomBytes(32).toString('base64url'))"
```

5. Lancez Anthill avec `AFLOW_LOGIN_URL=https://<votre adresse>`.

Si l’un des quatre paramètres obligatoires du tableau manque ou présente une erreur de format, le serveur refuse la connexion. Dans ce cas, le journal indique uniquement le nom des paramètres concernés. Si vous changez `LOGIN_SEAL_KEY`, recommencez les connexions en cours et confirmez à nouveau les adresses déjà validées.

## Tester sur cet ordinateur

Node 22.18 ou ultérieur est nécessaire. Saisissez les quatre valeurs dans `.env` et définissez `LOGIN_ORIGIN` sur `http://localhost:4860`. Le fichier `.env` reste hors des commits.

```sh
cd login
node --env-file=.env start.ts
npm test
```

Il arrive que Safari n’enregistre pas les cookies de ce serveur sur `http://localhost`. Dans ce cas, faites l’essai dans un autre navigateur. Vous pouvez aussi lancer `start.ts` tel quel sur un autre hébergeur que Vercel. Il écoute uniquement sur `127.0.0.1`. Placez un proxy HTTPS devant le serveur.

Les tests simulent Google et n’envoient aucune requête sur Internet.

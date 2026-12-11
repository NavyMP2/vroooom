# VROOOOM

Jeu de conduite 3D (vue cockpit) dans le navigateur. Flèches ← → uniquement ; la vitesse monte toute seule (max 250 km/h).

- Jouer : ouvrir `index.html` (ou la version GitHub Pages).
- Modifier `src/game.js`, puis `npm install && npm run build` pour régénérer `game.js`.

## Classement avec comptes sur invitation (Supabase)
1. Supabase > SQL Editor : coller `supabase/schema.sql` (après avoir remplacé `REMPLACE_PAR_TON_EMAIL`) et exécuter.
2. Authentication > Providers > Email : désactiver « Confirm email ».
3. Dans le jeu : « Compte / Classement » > créer un compte avec l'email admin (sans code). Puis « Invitations » > « Créer un code » pour chaque ami.

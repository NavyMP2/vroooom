// Comptes (sur invitation), classement et codes d'invitation. Sans bibliothèque : fetch direct vers Supabase.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const $ = (id) => document.getElementById(id);
let sess = JSON.parse(localStorage.getItem('vroom_sess') || 'null'), admin = false, open = false;
const save = (s) => { sess = s; s ? localStorage.setItem('vroom_sess', JSON.stringify(s)) : localStorage.removeItem('vroom_sess'); };
const toSess = (j) => ({ at: j.access_token, rt: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000, name: (j.user && j.user.user_metadata && j.user.user_metadata.username) || '' });

async function call(path, body, headers = {}) {
  const r = await fetch(SUPABASE_URL + path, { method: 'POST', headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && (j.msg || j.message || j.error_description || j.error)) || 'Erreur ' + r.status);
  return j;
}
async function token() {
  if (!sess) return null;
  if (sess.exp - 60000 < Date.now()) {
    try { const n = toSess(await call('/auth/v1/token?grant_type=refresh_token', { refresh_token: sess.rt })); save({ ...n, name: n.name || sess.name }); } catch { save(null); return null; }
  }
  return sess.at;
}
const rpc = async (name, args = {}) => { const t = await token(); return call('/rest/v1/rpc/' + name, args, t ? { Authorization: 'Bearer ' + t } : {}); };

// ---- panneau ----
const panel = $('panel');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function show(html) { panel.innerHTML = `<div class="card">${html}</div>`; panel.classList.remove('hide'); open = true; }
export const isModalOpen = () => open;
function close() { panel.classList.add('hide'); open = false; if (document.activeElement) document.activeElement.blur(); }
const note = (m, ok) => { const n = panel.querySelector('.note'); if (n) { n.textContent = m; n.className = 'note ' + (ok ? 'ok' : 'err'); } };

function viewAuth(mode = 'login') {
  const signup = mode === 'signup';
  show(`<h2>${signup ? 'Créer un compte' : 'Connexion'}</h2>
    <form data-f="${mode}" autocomplete="on">
      ${signup ? '<input name="username" placeholder="Pseudo (3-16 lettres/chiffres)" maxlength="16" required>' : ''}
      <input name="email" type="email" placeholder="Email" required>
      <input name="password" type="password" placeholder="Mot de passe (8 caractères min.)" minlength="8" required>
      ${signup ? '<input name="code" placeholder="Code d\'invitation (vide pour l\'admin)">' : ''}
      <button type="submit">${signup ? 'Créer mon compte' : 'Se connecter'}</button>
    </form>
    <div class="note"></div>
    <a data-a="${signup ? 'login' : 'signup'}">${signup ? 'J\'ai déjà un compte' : 'Créer un compte avec un code d\'invitation'}</a>
    <a data-a="close">Fermer</a>`);
}

async function lbHtml(limit = 20) {
  const rows = await rpc('leaderboard');
  return `<table>${rows.slice(0, limit + 1).map((r) => `<tr class="${r.me ? 'me' : ''}"><td>${r.rank}</td><td>${esc(r.username)}</td><td>${r.score}</td></tr>`).join('') || '<tr><td>Aucun score pour l\'instant</td></tr>'}</table>`;
}
async function viewHome() {
  show(`<h2>Classement</h2><div id="lbt">Chargement…</div>
    <div class="row"><b>${esc(sess.name)}</b>${admin ? '<a data-a="invites">Invitations</a>' : ''}<a data-a="logout">Déconnexion</a><a data-a="close">Fermer</a></div>`);
  try { $('lbt').innerHTML = await lbHtml(); } catch (e) { $('lbt').textContent = e.message; }
}
async function viewInvites() {
  show(`<h2>Invitations</h2><button data-a="newcode">Créer un code</button><div class="note"></div><div id="inv">Chargement…</div>
    <div class="row"><a data-a="home">Retour</a><a data-a="close">Fermer</a></div>`);
  await refreshInvites();
}
async function refreshInvites() {
  try {
    const rows = await rpc('list_invites');
    $('inv').innerHTML = `<table>${rows.map((r) => `<tr><td><code>${esc(r.code)}</code></td><td>${r.used_by_name ? 'utilisé par ' + esc(r.used_by_name) : `libre <a data-a="del" data-c="${esc(r.code)}">supprimer</a>`}</td></tr>`).join('') || '<tr><td>Aucun code</td></tr>'}</table>`;
  } catch (e) { $('inv').textContent = e.message; }
}

const actions = {
  close, login: () => viewAuth('login'), signup: () => viewAuth('signup'), home: viewHome, invites: viewInvites,
  logout: () => { save(null); admin = false; refreshMenu(); viewAuth('login'); },
  async newcode() {
    try { const c = await rpc('create_invite'); note('Nouveau code : ' + c + '  (donne-le à un ami)', true); await refreshInvites(); } catch (e) { note(e.message); }
  },
  async del(el) { try { await rpc('delete_invite', { p_code: el.dataset.c }); await refreshInvites(); } catch (e) { note(e.message); } },
};
panel.addEventListener('click', (e) => { const a = e.target.dataset && e.target.dataset.a; if (a && actions[a]) actions[a](e.target); });
panel.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target)), mode = e.target.dataset.f, btn = e.target.querySelector('button');
  btn.disabled = true; note('…', true);
  try {
    let j;
    if (mode === 'signup') {
      const err = await call('/rest/v1/rpc/check_signup', { p_username: f.username, p_code: f.code, p_email: f.email });
      if (err) throw new Error(err);
      j = await call('/auth/v1/signup', { email: f.email, password: f.password, data: { username: f.username.trim(), invite_code: f.code.trim() } });
      if (!j.access_token) throw new Error('Compte créé : confirme ton email (ou demande à l\'admin de désactiver « Confirm email »), puis connecte-toi.');
    } else {
      j = await call('/auth/v1/token?grant_type=password', { email: f.email, password: f.password });
    }
    save(toSess(j)); await refreshAdmin(); refreshMenu(); viewHome();
  } catch (x) { btn.disabled = false; note(x.message === 'Invalid login credentials' ? 'Email ou mot de passe incorrect' : x.message); }
});

async function refreshAdmin() { try { admin = sess ? (await rpc('is_admin')) === true : false; } catch { admin = false; } }
function refreshMenu() { const b = $('b-acc'); if (b) b.textContent = sess ? `${sess.name} · Classement` : 'Compte / Classement'; }

export function initOnline() {
  $('b-acc').addEventListener('click', () => (sess ? viewHome() : viewAuth('login')));
  refreshMenu(); refreshAdmin();
}

// fin de partie : enregistre le meilleur score et affiche le top dans l'écran de crash
export async function afterGame(score) {
  const el = $('lb'); if (!el) return;
  if (!sess) { el.textContent = 'Connecte-toi pour enregistrer ton score'; return; }
  el.textContent = '…';
  try { await rpc('submit_score', { p_score: score }); el.innerHTML = await lbHtml(5); } catch (e) { el.textContent = e.message; }
}

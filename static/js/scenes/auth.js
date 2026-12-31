// Acceso y registro.
import { app, go, register } from '../core/app.js';
import { stopMusic } from '../core/audio.js';
import { language } from '../core/i18n.js';
import { loadAccount } from '../core/settings.js';
import * as api from '../net/api.js';
import { server } from '../net/site.js';
import { $, closeDialog, h, icon, openDialog, toast } from '../ui/dom.js';
import { chooseLanguage } from '../ui/settings.js';

let creating = false;

function setMode(value) {
  creating = value;
  $('tab-login').setAttribute('aria-selected', String(!value));
  $('tab-register').setAttribute('aria-selected', String(value));
  $('auth-title').textContent = value ? 'Funda tu imperio' : 'Vuelve a tu imperio';
  $('email-field').hidden = !value;
  $('auth-hint').hidden = !value;
  $('forgot').hidden = value;
  $('username-label').textContent = value ? 'Usuario' : 'Usuario o correo';
  $('password').autocomplete = value ? 'new-password' : 'current-password';
  $('auth-submit').textContent = value ? 'Crear cuenta y jugar' : 'Entrar';
  $('auth-error').textContent = '';
}

function problem({ username, email, password }) {
  if (!username) return ['username', 'Escribe tu usuario.'];
  if (creating && !/^[a-z0-9_]{3,32}$/i.test(username)) return ['username', 'El usuario debe tener de 3 a 32 letras, números o guiones bajos.'];
  if (creating && !/^\S+@\S+\.\S+$/.test(email)) return ['email', 'Escribe un correo electrónico válido.'];
  if (password.length < 10) return ['password', 'La contraseña debe tener al menos 10 caracteres.'];
  return null;
}

async function submit(event) {
  event.preventDefault();
  const fields = { username: $('username').value.trim(), password: $('password').value, email: $('email').value.trim() };
  const wrong = problem(fields);
  $('auth-error').textContent = wrong?.[1] || '';
  if (wrong) { $(wrong[0]).focus(); return; }
  $('auth-submit').disabled = true;
  try {
    const session = await (creating ? api.register : api.login)(fields);
    startSession(session);
    $('password').value = '';
    if (session.admin) { $('admin-link').hidden = false; return; }
    await go('home', {}, { text: 'Entrando en tu imperio…' });
  } catch (error) {
    if (document.body.dataset.view !== 'auth') document.body.dataset.view = 'auth';
    if (error.code === 'csrf') api.setSession(await api.session().catch(() => ({})));
    $('auth-error').textContent = error.code === 'csrf' ? 'La página llevaba mucho tiempo abierta. Pulsa otra vez.' : error.message;
  } finally {
    $('auth-submit').disabled = false;
  }
}

export function startSession(session) {
  app.session = session;
  api.setSession(session);
  loadAccount(session.preferences);
}

function ask(title, text, label, input, action, send) {
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { class: 'btn', type: 'submit' }, action);
  openDialog(title, [h('p', {}, text), h('form', { novalidate: true, onsubmit: async event => {
    event.preventDefault();
    button.disabled = true;
    try { await send(input.value); } catch (problem) { error.textContent = problem.message; } finally { button.disabled = false; }
  } }, h('label', {}, h('span', {}, label), input), error, button)]);
  input.focus();
}

function forgot() {
  const typed = $('username').value.trim();
  ask('Recuperar contraseña', 'Te enviaremos un enlace para elegir una contraseña nueva.', 'Correo electrónico de tu cuenta',
    h('input', { type: 'email', id: 'recover-email', autocomplete: 'email', maxLength: 254, value: typed.includes('@') ? typed : '' }), 'Enviar enlace', async email => {
      await api.recover({ email });
      openDialog('Revisa tu correo', [h('p', {}, 'Si ese correo tiene una cuenta, el enlace llegará en unos minutos. Mira también en correo no deseado. Caduca en una hora.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: closeDialog }, 'Entendido'))]);
    });
}

export function resetPassword(token) {
  ask('Elige una contraseña nueva', 'Al guardarla se cerrarán las sesiones abiertas en otros dispositivos.', 'Contraseña nueva',
    h('input', { type: 'password', id: 'new-password', autocomplete: 'new-password', maxLength: 128 }), 'Guardar contraseña', async password => {
      const { username } = await api.resetPassword({ token, password });
      closeDialog();
      $('username').value = username;
      $('password').focus();
      toast('Contraseña guardada. Ya puedes entrar.', 'good');
    });
}

export function setupAuth() {
  $('admin-link').href = server('/admin');
  const other = language === 'es' ? 'en' : 'es';
  $('forgot').addEventListener('click', forgot);
  $('auth-language').textContent = other === 'en' ? 'English' : 'Español';
  $('auth-language').addEventListener('click', () => chooseLanguage(other));
  $('tab-login').onclick = () => setMode(false);
  $('tab-register').onclick = () => setMode(true);
  $('auth-form').addEventListener('submit', submit);
  $('reveal').addEventListener('click', () => {
    const show = $('password').type === 'password';
    $('password').type = show ? 'text' : 'password';
    $('reveal').setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
    $('reveal').replaceChildren(icon(show ? 'eye-off' : 'eye'));
  });
}

register('auth', {
  enter({ admin = false, message = '' }) {
    app.engine.bind({});
    app.engine.hide();
    stopMusic();
    setMode(false);
    $('admin-link').hidden = !admin;
    $('auth-error').textContent = message;
  },
  ready() { if (window.matchMedia('(hover: hover)').matches) $('username').focus(); },
});

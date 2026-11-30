import { labels } from './format.js';

export const el = id => document.getElementById(id);
export const text = (tag, value) => Object.assign(document.createElement(tag), { textContent: value });

export function notice(message = '', error = false) {
  el('message').hidden = !message;
  el('message').textContent = message;
  el('message').className = error ? 'error' : '';
}

export function popup(message = '', error = false) {
  if (!message) return;
  const node = document.createElement('div');
  node.className = 'popup ' + (error ? 'popup-error' : 'popup-success');
  node.setAttribute('role', 'status');
  node.setAttribute('aria-live', 'polite');
  const icon = document.createElement('div');
  icon.className = 'popup-icon';
  icon.textContent = error ? '!' : '✓';
  const body = document.createElement('div');
  body.className = 'popup-body';
  const textNode = document.createElement('p');
  textNode.textContent = message;
  body.append(textNode);
  node.append(icon, body);
  if (error) {
    const actions = document.createElement('div');
    actions.className = 'popup-actions';
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'primary';
    ok.textContent = 'Đóng';
    ok.addEventListener('click', () => close());
    actions.append(ok);
    node.append(actions);
  }
  document.body.append(node);
  requestAnimationFrame(() => node.classList.add('show'));
  const close = () => {
    node.classList.remove('show');
    setTimeout(() => node.remove(), 200);
  };
  if (!error) setTimeout(close, 2200);
  return close;
}

export function action(fn) {
  return async event => {
    event?.preventDefault();
    const control = event?.submitter || event?.currentTarget;
    if (control?.dataset.busy) return;
    if (control) control.dataset.busy = '1';
    try {
      await fn();
    } catch (error) {
      if (error?.status === 403) {
        document.dispatchEvent(new CustomEvent('app:error', { detail: { status: 403, message: error.message } }));
      } else if (error?.status === 404) {
        document.dispatchEvent(new CustomEvent('app:error', { detail: { status: 404, message: error.message } }));
      } else if (error?.status >= 500) {
        document.dispatchEvent(new CustomEvent('app:error', { detail: { status: error.status, message: error.message } }));
      } else {
        notice(error.message, true);
      }
    } finally {
      if (control) delete control.dataset.busy;
    }
  };
}

export function on(id, event, fn) {
  el(id).addEventListener(event, action(fn));
}

export function button(label, fn) {
  const control = text('button', label);
  control.type = 'button';
  control.addEventListener('click', action(fn));
  return control;
}

export function badge(key) {
  const node = text('span', labels[key]);
  node.className = 'badge ' + key;
  return node;
}

import { el } from './dom.js';

let unauthorized = () => {};

export function setUnauthorizedHandler(handler) {
  unauthorized = handler;
}

export async function api(path, method = 'GET', body) {
  const response = await fetch('/api' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401) {
      const dialog = el('confirm');
      if (dialog?.open) dialog.close();
      unauthorized();
    }
    const error = new Error(data.message || 'Yêu cầu thất bại.');
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

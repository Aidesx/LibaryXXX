import { text } from '../core/dom.js';

export function card(title, body, actions = []) {
  const article = document.createElement('article');
  article.className = 'ui-card';
  const head = document.createElement('header');
  head.append(text('h2', title));
  const content = document.createElement('div');
  content.className = 'ui-card-body';
  content.append(...(Array.isArray(body) ? body : [body]));
  article.append(head, content);
  if (actions.length) {
    const footer = document.createElement('footer');
    footer.className = 'ui-card-actions';
    footer.append(...actions);
    article.append(footer);
  }
  return article;
}

export function table(headers, rows) {
  const table = document.createElement('table');
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const header of headers) {
    const th = text('th', header);
    headRow.append(th);
  }
  head.append(headRow);
  const body = document.createElement('tbody');
  for (const row of rows) body.append(row);
  table.append(head, body);
  return table;
}

export function emptyState(message) {
  const node = text('p', message);
  node.className = 'empty-state';
  return node;
}
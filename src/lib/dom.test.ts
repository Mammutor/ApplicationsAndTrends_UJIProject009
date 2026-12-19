import { describe, expect, it } from 'vitest';
import { escapeHtml, html, normalizeForSearch, raw, safeUrl, telHref, toElement } from './dom';

describe('html template', () => {
  it('escapes interpolated values', () => {
    const evil = '<img src=x onerror="alert(1)">';
    expect(html`<p>${evil}</p>`.value).toBe('<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>');
  });
  it('escapes attribute breakouts', () => {
    expect(html`<a title="${`" onclick="x`}">`.value).toBe('<a title="&quot; onclick=&quot;x">');
  });
  it('keeps nested html and joins arrays, drops null/false', () => {
    const items = ['a', '<b>'];
    expect(html`<ul>${items.map((i) => html`<li>${i}</li>`)}</ul>${null}${false}${undefined}`.value).toBe(
      '<ul><li>a</li><li>&lt;b&gt;</li></ul>',
    );
  });
  it('passes raw through', () => {
    expect(html`${raw('<br>')}`.value).toBe('<br>');
    expect(escapeHtml(0)).toBe('0');
  });
  it('toElement builds an element', () => {
    expect(toElement(html`<div class="x">${'<y>'}</div>`).textContent).toBe('<y>');
  });
});

describe('safeUrl', () => {
  it('allows http(s), mailto, tel and upgrades bare domains', () => {
    expect(safeUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeUrl('example.com')).toBe('https://example.com/');
    expect(safeUrl('mailto:a@b.c')).toBe('mailto:a@b.c');
    expect(safeUrl('tel:+9647700000000')).toBe('tel:+9647700000000');
  });
  it('blocks dangerous schemes and junk', () => {
    for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc', '/relative', '', null, 42]) {
      expect(safeUrl(bad as unknown)).toBeNull();
    }
  });
  it('allows image data urls only when asked', () => {
    const d = 'data:image/jpeg;base64,/9j/4AAQ';
    expect(safeUrl(d)).toBeNull();
    expect(safeUrl(d, { allowData: 'image' })).toBe(d);
  });
});

describe('misc', () => {
  it('telHref', () => {
    expect(telHref('+964 770 123 4567; +964 780 000 0000')).toBe('tel:+9647701234567');
    expect(telHref('n/a')).toBeNull();
  });
  it('normalizeForSearch unifies arabic letter forms and latin accents', () => {
    expect(normalizeForSearch('Café')).toBe('cafe');
    expect(normalizeForSearch('أحمد')).toBe(normalizeForSearch('احمد'));
  });
});

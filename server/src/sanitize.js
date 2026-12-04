import sanitizeHtml from 'sanitize-html';

const color = [/^#[0-9a-f]{3,8}$/i, /^rgba?\([\d\s.,%/]+\)$/i, /^[a-z]+$/i];

// Everything the post editor can produce, and nothing that can run code.
const options = {
  allowedTags: [
    'p', 'div', 'br', 'span', 'font', 'b', 'strong', 'i', 'em', 'u', 's', 'strike',
    'ul', 'ol', 'li', 'a', 'blockquote', 'pre', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  ],
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    font: ['face', 'size', 'color'],
    '*': ['style'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedStyles: {
    '*': {
      color,
      'background-color': color,
      'text-align': [/^(left|right|center|justify|start|end)$/],
      'font-family': [/^[\w\s,"'-]+$/],
      'font-size': [/^[\d.]+(px|em|rem|%)$/, /^(x{0,3}-small|small|medium|large|x{1,3}-large)$/],
      'font-weight': [/^(bold|normal|[1-9]00)$/],
      'font-style': [/^(italic|normal)$/],
      'text-decoration': [/^[a-z\s-]+$/],
      'text-decoration-line': [/^[a-z\s-]+$/],
    },
  },
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer' }),
  },
};

export const cleanBody = (html) => sanitizeHtml(html || '', options).trim();

export const hasText = (html) =>
  sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} }).replace(/&nbsp;/g, ' ').trim().length > 0;

export const plainText = (html) =>
  sanitizeHtml(html || '', { allowedTags: [], allowedAttributes: {} }).replace(/&nbsp;/g, ' ');

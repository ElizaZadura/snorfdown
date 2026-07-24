// ==UserScript==
// @name         snorfdown
// @namespace    https://github.com/
// @version      1.0.0
// @description  Export the current ChatGPT conversation as Markdown.
// @match        https://chatgpt.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  const BUTTON_ID = 'snorfdown-export-markdown';
  const USER_HEADING = 'Eliza';
  const ASSISTANT_HEADING = '∴7';
  const FALLBACK_TITLE = 'ChatGPT conversation';

  const EXCLUDED_SELECTOR = [
    'button',
    'svg',
    'img',
    'picture',
    'canvas',
    'script',
    'style',
    'template',
    'noscript',
    'input',
    'select',
    'textarea',
    '[hidden]',
    '[inert]',
    '[aria-hidden="true"]',
    '[role="button"]',
    '[role="toolbar"]',
    '[role="tooltip"]',
    '[role="status"]',
    '[data-testid*="copy" i]',
    '[data-testid*="control" i]',
    '[data-testid*="toolbar" i]',
  ].join(',');

  function isExcluded(element) {
    return (
      element.matches(EXCLUDED_SELECTOR) ||
      element.classList.contains('sr-only') ||
      element.classList.contains('visually-hidden')
    );
  }

  function wrapBlock(content) {
    const value = content.trim();
    return value ? `\n\n${value}\n\n` : '';
  }

  function wrapInline(content, marker) {
    const leading = content.match(/^\s*/)?.[0] ?? '';
    const trailing = content.match(/\s*$/)?.[0] ?? '';
    const end = trailing.length ? -trailing.length : undefined;
    const value = content.slice(leading.length, end);
    return value ? `${leading}${marker}${value}${marker}${trailing}` : content;
  }

  function longestBacktickRun(value) {
    return Math.max(0, ...Array.from(value.matchAll(/`+/g), (match) => match[0].length));
  }

  function renderInlineCode(value) {
    const fence = '`'.repeat(Math.max(1, longestBacktickRun(value) + 1));
    const padding = /^\s|`/.test(value) || /\s$|`$/.test(value) ? ' ' : '';
    return `${fence}${padding}${value}${padding}${fence}`;
  }

  function renderCodeBlock(element) {
    const codeElement = element.querySelector('code');
    const source = (codeElement ?? element).textContent
      .replace(/\r\n?/g, '\n')
      .replace(/\n$/, '');
    const languageSource = codeElement ?? element;
    const language =
      languageSource.getAttribute('data-language') ||
      (languageSource.getAttribute('class') || '')
        .split(/\s+/)
        .find((name) => name.startsWith('language-'))
        ?.slice('language-'.length) ||
      '';
    const fence = '`'.repeat(Math.max(3, longestBacktickRun(source) + 1));
    return `\n\n${fence}${language}\n${source}\n${fence}\n\n`;
  }

  function formatLinkDestination(href) {
    if (!href) return '';

    let destination = href;
    try {
      destination = new URL(href, location.href).href;
    } catch {
      // Keep nonstandard but valid Markdown link targets unchanged.
    }

    if (/^(?:javascript|data):/i.test(destination)) return '';
    return /[\s()<>]/.test(destination)
      ? `<${destination.replace(/>/g, '%3E')}>`
      : destination;
  }

  function renderList(element, context) {
    const ordered = element.tagName === 'OL';
    const start = Number.parseInt(element.getAttribute('start') || '1', 10);
    const items = Array.from(element.children).filter((child) => child.tagName === 'LI');

    return items.map((item, index) => {
      const nestedLists = [];
      const ownParts = [];

      for (const child of item.childNodes) {
        if (
          child.nodeType === Node.ELEMENT_NODE &&
          (child.tagName === 'UL' || child.tagName === 'OL')
        ) {
          nestedLists.push(child);
        } else {
          ownParts.push(convertNodeToMarkdown(child, context));
        }
      }

      const marker = ordered ? `${start + index}. ` : '- ';
      const indent = ' '.repeat(marker.length);
      const body = cleanMarkdown(ownParts.join('')).trim();
      const bodyLines = body ? body.split('\n') : [''];
      const lines = [
        `${marker}${bodyLines[0]}`,
        ...bodyLines.slice(1).map((line) => (line ? `${indent}${line}` : '')),
      ];

      for (const nestedList of nestedLists) {
        const nested = renderList(nestedList, context).trim();
        if (nested) {
          lines.push(...nested.split('\n').map((line) => `${indent}${line}`));
        }
      }

      return lines.join('\n');
    }).join('\n');
  }

  function getTableRows(table) {
    const rows = [];

    for (const child of table.children) {
      if (child.tagName === 'TR') {
        rows.push(child);
      } else if (['THEAD', 'TBODY', 'TFOOT'].includes(child.tagName)) {
        rows.push(...Array.from(child.children).filter((row) => row.tagName === 'TR'));
      }
    }

    return rows;
  }

  function renderTable(table, context) {
    const rows = getTableRows(table)
      .map((row) => Array.from(row.children)
        .filter((cell) => cell.tagName === 'TH' || cell.tagName === 'TD')
        .map((cell) => cleanMarkdown(
          Array.from(cell.childNodes, (child) => convertNodeToMarkdown(child, context)).join(''),
        )
          .replace(/\n+/g, '<br>')
          .replace(/\|/g, '\\|')
          .trim()))
      .filter((row) => row.length);

    if (!rows.length) return '';

    const columnCount = Math.max(...rows.map((row) => row.length));
    const normalizedRows = rows.map((row) => [
      ...row,
      ...Array(columnCount - row.length).fill(''),
    ]);
    const renderRow = (row) => `| ${row.join(' | ')} |`;
    const separator = `| ${Array(columnCount).fill('---').join(' | ')} |`;

    return wrapBlock([
      renderRow(normalizedRows[0]),
      separator,
      ...normalizedRows.slice(1).map(renderRow),
    ].join('\n'));
  }

  function renderBlockquote(element, context) {
    const content = cleanMarkdown(
      Array.from(element.childNodes, (child) => convertNodeToMarkdown(child, context)).join(''),
    );
    if (!content) return '';

    return wrapBlock(
      content
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n'),
    );
  }

  function convertNodeToMarkdown(node, context = {}) {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.nodeValue.replace(/\u00a0/g, ' ');
      return context.preserveWhitespace
        ? value.replace(/\r\n?/g, '\n')
        : value.replace(/\s+/g, ' ');
    }

    if (node.nodeType !== Node.ELEMENT_NODE || isExcluded(node)) return '';

    const tag = node.tagName.toLowerCase();
    const childContext = {
      ...context,
      preserveWhitespace:
        context.preserveWhitespace ||
        node.classList.contains('whitespace-pre-wrap'),
    };
    const children = () => Array.from(
      node.childNodes,
      (child) => convertNodeToMarkdown(child, childContext),
    ).join('');

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      return wrapBlock(`${'#'.repeat(level)} ${children().trim()}`);
    }

    switch (tag) {
      case 'p':
      case 'div':
      case 'section':
      case 'article':
      case 'header':
      case 'footer':
      case 'main':
      case 'aside':
      case 'figure':
      case 'figcaption':
      case 'details':
      case 'summary':
        return wrapBlock(children());
      case 'br':
        return '\n';
      case 'strong':
      case 'b':
        return wrapInline(children(), '**');
      case 'em':
      case 'i':
        return wrapInline(children(), '*');
      case 'del':
      case 's':
      case 'strike':
        return wrapInline(children(), '~~');
      case 'code':
        return node.parentElement?.tagName === 'PRE'
          ? node.textContent
          : renderInlineCode(node.textContent);
      case 'pre':
        return renderCodeBlock(node);
      case 'blockquote':
        return renderBlockquote(node, childContext);
      case 'ul':
      case 'ol':
        return wrapBlock(renderList(node, childContext));
      case 'a': {
        const label = children().trim();
        const destination = formatLinkDestination(node.getAttribute('href'));
        if (!destination) return label;
        const title = node.getAttribute('title');
        const titlePart = title ? ` "${title.replace(/"/g, '\\"')}"` : '';
        return `[${label || destination}](${destination}${titlePart})`;
      }
      case 'table':
        return renderTable(node, childContext);
      case 'hr':
        return '\n\n---\n\n';
      case 'kbd':
        return renderInlineCode(node.textContent);
      default:
        return children();
    }
  }

  function cleanMarkdown(markdown) {
    const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
    const output = [];
    let fenceLength = 0;
    let blankCount = 0;

    for (const originalLine of lines) {
      const fenceMatch = originalLine.match(/^\s*(`{3,})(?:[^`]*)$/);

      if (fenceLength) {
        output.push(originalLine);
        if (
          fenceMatch &&
          fenceMatch[1].length >= fenceLength &&
          new RegExp(`^\\s*\`{${fenceLength},}\\s*$`).test(originalLine)
        ) {
          fenceLength = 0;
        }
        continue;
      }

      if (fenceMatch) {
        fenceLength = fenceMatch[1].length;
        blankCount = 0;
        output.push(originalLine.trimEnd());
        continue;
      }

      const line = originalLine.trimEnd();
      if (!line) {
        blankCount += 1;
        if (blankCount <= 1) output.push('');
      } else {
        blankCount = 0;
        output.push(line);
      }
    }

    while (output[0] === '') output.shift();
    while (output.at(-1) === '') output.pop();
    return output.join('\n');
  }

  function normalizeTitle(value) {
    return value.replace(/\s+/g, ' ').trim();
  }

  function getConversationTitle() {
    const documentTitle = normalizeTitle(document.title);
    const pageTitle = /^ChatGPT$/i.test(documentTitle)
      ? ''
      : documentTitle.replace(/\s+[-|·]\s*ChatGPT\s*$/i, '').trim();
    if (pageTitle) return pageTitle;

    const currentPath = location.pathname.replace(/\/$/, '');
    for (const link of document.querySelectorAll('nav a[href], aside a[href]')) {
      try {
        const linkPath = new URL(link.href, location.href).pathname.replace(/\/$/, '');
        if (linkPath !== currentPath) continue;

        const linkTitle = normalizeTitle(
          link.getAttribute('title') || link.textContent || '',
        );
        if (linkTitle) return linkTitle;
      } catch {
        // Ignore malformed navigation links.
      }
    }

    return FALLBACK_TITLE;
  }

  function findMessageRoot(turn, role) {
    const roleSelector = `[data-message-author-role="${role}"]`;
    const roleRoot = turn.matches(roleSelector)
      ? turn
      : turn.querySelector(roleSelector);
    if (!roleRoot) return null;

    if (role === 'assistant') {
      return roleRoot.querySelector('.markdown') || turn.querySelector('.markdown') || roleRoot;
    }

    return (
      roleRoot.querySelector('.whitespace-pre-wrap') ||
      turn.querySelector('.whitespace-pre-wrap') ||
      roleRoot
    );
  }

  function collectConversation() {
    const title = getConversationTitle();
    const turns = document.querySelectorAll(
      '[data-turn="user"], [data-turn="assistant"]',
    );
    const messages = [];

    for (const turn of turns) {
      const role = turn.getAttribute('data-turn');
      const root = findMessageRoot(turn, role);
      if (!root) continue;

      const content = cleanMarkdown(convertNodeToMarkdown(root));
      if (!content) continue;

      messages.push({
        heading: role === 'user' ? USER_HEADING : ASSISTANT_HEADING,
        content,
      });
    }

    const sections = messages.flatMap(({ heading, content }) => [
      `## ${heading}`,
      '',
      content,
      '',
      '---',
      '',
    ]);
    const markdown = [
      `# ${title}`,
      '',
      `Exported: ${new Date().toISOString()}`,
      `Current URL: ${location.href}`,
      '',
      '---',
      '',
      ...sections,
    ].join('\n').trimEnd() + '\n';

    return { title, markdown, messageCount: messages.length };
  }

  function sanitizeFilename(title) {
    let filename = normalizeTitle(title)
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
      .replace(/[. ]+$/g, '')
      .slice(0, 120)
      .replace(/[. ]+$/g, '');

    if (!filename) filename = FALLBACK_TITLE;
    if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(filename)) {
      filename += '_';
    }

    return filename;
  }

  function downloadMarkdown(markdown, title) {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${sanitizeFilename(title)}.md`;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  function handleExport(button) {
    const originalLabel = button.textContent;
    button.disabled = true;
    button.textContent = 'Exporting…';

    try {
      const conversation = collectConversation();
      if (!conversation.messageCount) {
        window.alert('No conversation messages were found on this page.');
        return;
      }
      downloadMarkdown(conversation.markdown, conversation.title);
    } catch (error) {
      console.error('snorfdown could not export this conversation.', error);
      window.alert('The conversation could not be exported.');
    } finally {
      button.disabled = false;
      button.textContent = originalLabel;
    }
  }

  function injectButton() {
    if (
      document.getElementById(BUTTON_ID) ||
      !document.body ||
      !document.querySelector('main, [data-turn]')
    ) {
      return;
    }

    const button = document.createElement('button');
    button.id = BUTTON_ID;
    button.type = 'button';
    button.textContent = 'Export Markdown';
    button.setAttribute('aria-label', 'Export conversation as Markdown');
    Object.assign(button.style, {
      position: 'fixed',
      right: '16px',
      bottom: '16px',
      zIndex: '2147483647',
      padding: '8px 12px',
      border: '1px solid rgba(127, 127, 127, 0.35)',
      borderRadius: '8px',
      background: '#10a37f',
      color: '#fff',
      font: '600 13px/1.25 system-ui, sans-serif',
      boxShadow: '0 2px 10px rgba(0, 0, 0, 0.18)',
      cursor: 'pointer',
    });
    button.addEventListener('click', () => handleExport(button));
    document.body.append(button);
  }

  function start() {
    let injectionFrame = 0;
    const scheduleInjection = () => {
      if (injectionFrame) return;
      injectionFrame = requestAnimationFrame(() => {
        injectionFrame = 0;
        injectButton();
      });
    };

    injectButton();
    new MutationObserver(scheduleInjection).observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    window.addEventListener('popstate', scheduleInjection);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();

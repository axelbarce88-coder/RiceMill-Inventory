'use strict';

/**
 * Server-side search / sort / pagination helpers for list pages. Sort columns are whitelisted
 * (never interpolated from user input) and LIMIT/OFFSET are validated integers.
 */
const PAGE_SIZES = [10, 25, 50, 100];

function parseList(query, { sorts, defaultSort, defaultDir = 'desc' }) {
  const page = Math.max(1, Math.min(100000, parseInt(query.page, 10) || 1));
  const size = PAGE_SIZES.includes(parseInt(query.size, 10)) ? parseInt(query.size, 10) : 25;
  const sortKey = Object.prototype.hasOwnProperty.call(sorts, query.sort) ? query.sort : defaultSort;
  const dir = query.dir === 'asc' ? 'asc' : query.dir === 'desc' ? 'desc' : defaultDir;
  const q = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '';
  return {
    page, size, sortKey, dir, q,
    orderBy: `${sorts[sortKey]} ${dir.toUpperCase()}`,
    limitSql: `LIMIT ${size} OFFSET ${(page - 1) * size}`,
  };
}

/** Escapes LIKE wildcards so user search text is matched literally. */
function likeParam(q) {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

function pageInfo(list, total) {
  const pages = Math.max(1, Math.ceil(total / list.size));
  return { page: Math.min(list.page, pages), size: list.size, total, pages, sort: list.sortKey, dir: list.dir, q: list.q };
}

module.exports = { parseList, likeParam, pageInfo, PAGE_SIZES };

const v = require('./common');
const { BUCKET_SCOPES, BUCKET_CATEGORIES } = require('../config/constants');

const isMonth = (p) => /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
const isYear = (p) => /^\d{4}$/.test(p) && Number(p) >= 1900 && Number(p) <= 2999;

/** A period must fit its list: a month list needs "YYYY-MM", a year list "YYYY", a lifetime list has none. */
function period(scope, p, today) {
  if (scope === 'lifetime') return null;
  const given = typeof p === 'string' && p.trim() ? p.trim() : '';
  if (!given) return scope === 'month' ? today.slice(0, 7) : today.slice(0, 4);
  if (scope === 'month' && !isMonth(given)) throw v.bad('Month must look like 2026-11.');
  if (scope === 'year' && !isYear(given)) throw v.bad('Year must look like 2026.');
  return given;
}

exports.parseItem = (b = {}, today) => {
  const scope = v.oneOf(b.scope, BUCKET_SCOPES, 'List');
  return {
    title: v.str(b.title, 'Goal', { required: true, max: 140 }),
    notes: v.str(b.notes, 'Notes', { max: 1000 }),
    scope,
    period: period(scope, b.period, today),
    category: v.oneOf(b.category, BUCKET_CATEGORIES, 'Category', { required: false, def: 'other' }),
  };
};

exports.parseList = (q = {}, today) => {
  const s = (x) => (typeof x === 'string' ? x : undefined);
  const scope = v.oneOf(s(q.scope), BUCKET_SCOPES, 'List', { required: false, def: 'month' });
  return {
    scope,
    period: period(scope, s(q.period), today),
    status: v.oneOf(s(q.status), ['all', 'pending', 'completed'], 'Status', { required: false, def: 'all' }),
    category: v.oneOf(s(q.category), ['all', ...BUCKET_CATEGORIES], 'Category', { required: false, def: 'all' }),
  };
};

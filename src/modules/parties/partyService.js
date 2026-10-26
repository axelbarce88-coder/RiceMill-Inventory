'use strict';

/** Shared create/read/update/archive logic for suppliers and customers (master records are archived, never deleted). */
const db = require('../../database/pool');
const audit = require('../../services/auditService');
const { NotFoundError } = require('../../utils/errors');
const v = require('../../utils/validation');
const { parseList, likeParam, pageInfo } = require('../../utils/listing');

const code = () =>
  v.z.preprocess((x) => (typeof x === 'string' ? x.trim().toUpperCase() : x), v.z.string({ error: 'Code is required.' }).regex(/^[A-Z0-9-]{2,20}$/, 'Code: 2-20 letters, digits or dashes.'));

const common = {
  code: code(),
  name: v.str('Name', 150),
  contact_person: v.optStr(100),
  phone: v.z.preprocess((x) => (typeof x === 'string' && x.trim() === '' ? undefined : x), v.z.string().regex(/^[0-9+()\-\s]{5,30}$/, 'Enter a valid phone number.').optional()),
  email: v.email(),
  address: v.optStr(255),
  tin: v.z.preprocess((x) => (typeof x === 'string' && x.trim() === '' ? undefined : x), v.z.string().regex(/^[0-9-]{9,20}$/, 'TIN: digits and dashes, e.g. 123-456-789-000.').optional()),
  payment_terms_days: v.int('Payment terms', { min: 0, max: 365 }),
  status: v.enumOf(['ACTIVE', 'INACTIVE', 'BLOCKED'], 'Status'),
  notes: v.optStr(500),
};

function factory({ table, entity, typeColumn, typeValues, extraSchema = {}, extraColumns = [] }) {
  const schema = v.z.object({ ...common, [typeColumn]: v.enumOf(typeValues, 'Type'), ...extraSchema });
  const columns = ['code', 'name', typeColumn, 'contact_person', 'phone', 'email', 'address', 'tin', 'payment_terms_days', 'status', 'notes', ...extraColumns];

  async function list(query, balanceSql) {
    const l = parseList(query, { sorts: { code: 'p.code', name: 'p.name', balance: 'balance' }, defaultSort: 'name', defaultDir: 'asc' });
    const where = [query.archived === '1' ? 'p.archived_at IS NOT NULL' : 'p.archived_at IS NULL'];
    const params = [];
    if (l.q) {
      where.push('(p.code LIKE ? OR p.name LIKE ? OR p.contact_person LIKE ? OR p.phone LIKE ?)');
      params.push(likeParam(l.q), likeParam(l.q), likeParam(l.q), likeParam(l.q));
    }
    if (typeValues.includes(query.type)) {
      where.push(`p.${typeColumn} = ?`);
      params.push(query.type);
    }
    const w = `WHERE ${where.join(' AND ')}`;
    const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM ${table} p ${w}`, params);
    const rows = await db.query(`SELECT p.*, (${balanceSql}) AS balance FROM ${table} p ${w} ORDER BY ${l.orderBy} ${l.limitSql}`, params);
    return { rows, pg: pageInfo(l, Number(c)) };
  }

  async function get(id) {
    const row = await db.queryOne(`SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (!row) throw new NotFoundError(entity);
    return row;
  }

  const toValues = (data) => columns.map((c) => (data[c] === undefined ? null : data[c]));

  async function create(ctx, body) {
    const data = v.parse(schema, body);
    return db.withTransaction(async (tx) => {
      const r = await tx.query(`INSERT INTO ${table} (${columns.join(', ')}, created_by) VALUES (${db.placeholders(columns.length + 1)})`, [...toValues(data), ctx.userId]);
      await audit.log(tx, ctx, { action: `${entity.toLowerCase()}.created`, entityType: entity.toLowerCase(), entityId: r.insertId, after: data });
      return r.insertId;
    });
  }

  async function update(ctx, id, body) {
    const data = v.parse(schema, body);
    return db.withTransaction(async (tx) => {
      const before = await tx.queryOne(`SELECT * FROM ${table} WHERE id = ? FOR UPDATE`, [id]);
      if (!before) throw new NotFoundError(entity);
      await tx.query(`UPDATE ${table} SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...toValues(data), id]);
      await audit.log(tx, ctx, { action: `${entity.toLowerCase()}.updated`, entityType: entity.toLowerCase(), entityId: id, before, after: data });
    });
  }

  async function setArchived(ctx, id, archived) {
    await get(id);
    await db.withTransaction(async (tx) => {
      await tx.query(`UPDATE ${table} SET archived_at = ${archived ? 'UTC_TIMESTAMP()' : 'NULL'} WHERE id = ?`, [id]);
      await audit.log(tx, ctx, { action: `${entity.toLowerCase()}.${archived ? 'archived' : 'restored'}`, entityType: entity.toLowerCase(), entityId: id });
    });
  }

  async function options() {
    return db.query(`SELECT id, code, name, payment_terms_days FROM ${table} WHERE archived_at IS NULL AND status = 'ACTIVE' ORDER BY name`);
  }

  return { list, get, create, update, setArchived, options, schema };
}

module.exports = { factory };

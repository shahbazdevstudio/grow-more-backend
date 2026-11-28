const svc = require('../services/bucketService');
const V = require('../validators/bucket.validator');
const D = require('../utils/dates');
const { objectId } = require('../validators/common');

const id = (req) => objectId(req.params.id, 'id'); const u = (req) => req.user.id; const tz = (req) => req.user.settings.timezone;
const today = (req) => D.todayIn(tz(req));
exports.list = async (req, res) => res.json(await svc.list(u(req), tz(req), V.parseList(req.query, today(req))));
exports.create = async (req, res) => res.status(201).json({ item: await svc.create(u(req), V.parseItem(req.body, today(req))) });
exports.update = async (req, res) => res.json({ item: await svc.update(u(req), id(req), V.parseItem(req.body, today(req))) });
exports.complete = async (req, res) => res.json({ item: await svc.setCompleted(u(req), id(req), !!(req.body && req.body.completed === true)) });
exports.remove = async (req, res) => res.json({ item: await svc.remove(u(req), id(req)) });
exports.restore = async (req, res) => res.json({ item: await svc.restore(u(req), id(req)) });

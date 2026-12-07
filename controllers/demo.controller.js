const svc = require('../services/demoService');
const market = require('../services/marketService');
const authService = require('../services/authService');
const V = require('../validators/demo.validator');
const { parsePin } = require('../validators/settings.validator');
const { objectId } = require('../validators/common');
const ApiError = require('../utils/ApiError');

const u = (req) => req.user.id;

// live prices: the top-100 list, plus the price of anything you hold that is no longer in the top 100
exports.market = async (req, res) => res.json(await market.snapshot({ refresh: req.query.refresh === 'true', extraIds: await svc.openCoinIds(u(req)) }));
exports.portfolio = async (req, res) => res.json(await svc.portfolio(u(req)));
exports.listTrades = async (req, res) => res.json(await svc.listTrades(u(req), V.parseTradeList(req.query)));
exports.buy = async (req, res) => res.status(201).json(await svc.buy(u(req), V.parseBuy(req.body)));
exports.sell = async (req, res) => res.json(await svc.sell(u(req), objectId(req.params.id, 'id'), V.parseSell(req.body)));

// adding balance and resetting need the app PIN (a wrong PIN counts toward the normal lockout)
exports.deposit = async (req, res) => {
  const { amount } = V.parseDeposit(req.body);
  const pin = parsePin((req.body || {}).pin, 'PIN');
  res.json({ wallet: await authService.confirmPin(u(req), pin, () => svc.deposit(u(req), amount)) });
};
exports.reset = async (req, res) => {
  const pin = parsePin((req.body || {}).pin, 'PIN');
  if ((req.body || {}).confirm !== 'RESET DEMO') throw new ApiError(400, 'Confirmation is missing.', 'VALIDATION');
  res.json({ reset: true, ...(await authService.confirmPin(u(req), pin, () => svc.reset(u(req)))) });
};

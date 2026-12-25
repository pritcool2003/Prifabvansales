/**
 * Salesmen do not see what the company pays for a product (2026-12-25). Purchase cost travelled inside every nested product (orders,
 * van stock, phone sync), so it is cleared in one place for that role. 0 rather than missing: the phone stores a number.
 */
function clear(v, depth) {
  if (!v || typeof v !== 'object' || depth > 12) return;
  if (Array.isArray(v)) { for (const x of v) clear(x, depth + 1); return; }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return; // dates, decimals
  if ('cost' in v && ('itemCode' in v || 'item_code' in v || 'sku' in v)) v.cost = 0;
  for (const k in v) if (v[k] && typeof v[k] === 'object') clear(v[k], depth + 1);
}
module.exports = function hideCostFrom(req, res) {
  if (req.user?.role !== 'SALESMAN' || res.locals.costHidden) return;
  res.locals.costHidden = true;
  const json = res.json.bind(res);
  res.json = (body) => { clear(body, 0); return json(body); };
};

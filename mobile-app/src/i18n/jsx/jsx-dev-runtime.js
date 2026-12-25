const React = require('react/jsx-dev-runtime');
const { localize } = require('./shared');

exports.Fragment = React.Fragment;
exports.jsxDEV = (type, props, ...rest) => React.jsxDEV(type, localize(type, props), ...rest);

const React = require('react/jsx-runtime');
const { localize } = require('./shared');

exports.Fragment = React.Fragment;
exports.jsx = (type, props, key) => React.jsx(type, localize(type, props), key);
exports.jsxs = (type, props, key) => React.jsxs(type, localize(type, props), key);

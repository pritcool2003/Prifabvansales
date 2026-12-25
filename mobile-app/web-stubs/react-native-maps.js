// Browser preview only: the phone app uses the native map. Replaces react-native-web-maps (unmaintained, known vulnerabilities).
const React = require('react');
const { View } = require('react-native');
const Map = (props) => React.createElement(View, { style: props.style }, props.children);
module.exports = Map; module.exports.default = Map;
for (const k of ['Marker', 'Polyline', 'Circle', 'Callout', 'Polygon']) module.exports[k] = () => null;
module.exports.PROVIDER_GOOGLE = 'google';

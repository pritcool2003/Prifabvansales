/**
 * Called for every element our own screens create (babel.config.js sets the JSX import source).
 * With Arabic chosen, English texts are looked up in ar.texts.json as they are drawn, and back / forward arrows turn round.
 * What the user typed (`value`) and data that is not in the list are never touched. In English the values pass through as they are.
 */
const { I18nManager, TextInput } = require('react-native');
const { isArabic, translate } = require('../translate');
const { tone } = require('../../theme');

const ATTRS = ['placeholder', 'title', 'label', 'accessibilityLabel', 'accessibilityHint'];
const KEEP = new Set(['English']); // the language switch names each language in that language
const ARROW = /^(chevron|arrow|caret)-(back|forward)(?=-|$)/;

exports.localize = function localize(type, props) {
  // typed text and hints follow the theme unless the screen says otherwise
  if (props && TextInput && type === TextInput) props = { placeholderTextColor: tone.textFaint, ...props, style: [{ color: tone.text }, props.style] };
  if (!props || !isArabic()) return props;
  let next = null;
  const c = props.children;
  if (typeof c === 'string' && !KEEP.has(c)) {
    const t = translate(c);
    if (t !== c) next = { ...props, children: t };
  } else if (Array.isArray(c) && c.some((x) => typeof x === 'string')) {
    const t = c.map((x) => (typeof x === 'string' ? translate(x) : x));
    if (t.some((x, i) => x !== c[i])) next = { ...props, children: t };
  }
  for (const a of ATTRS) if (typeof props[a] === 'string') { const t = translate(props[a]); if (t !== props[a]) { next = next || { ...props }; next[a] = t; } }
  if (I18nManager.isRTL && typeof props.name === 'string' && ARROW.test(props.name)) {
    next = next || { ...props };
    next.name = props.name.replace(ARROW, (_, kind, way) => `${kind}-${way === 'back' ? 'forward' : 'back'}`);
  }
  return next || props;
};

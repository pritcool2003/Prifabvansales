/** Called for every element the app creates (tsconfig "jsxImportSource"). Without Arabic it returns the values untouched. */
import { isArabic, translate } from '../translate';

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
const SKIP = new Set(['style', 'script', 'textarea', 'code', 'pre']);

export function localize(type: any, props: any) {
  if (!isArabic() || !props || SKIP.has(type) || props.translate === 'no') return props;
  let next: any = null;
  const c = props.children;
  if (typeof c === 'string') {
    const t = translate(c);
    // an <option> without a value sends its text: keep sending the English one
    if (t !== c) next = { ...props, children: t, ...(type === 'option' && props.value === undefined ? { value: c } : {}) };
  } else if (Array.isArray(c) && c.some((x) => typeof x === 'string')) {
    const t = c.map((x) => (typeof x === 'string' ? translate(x) : x));
    if (t.some((x, i) => x !== c[i])) next = { ...props, children: t };
  }
  for (const a of ATTRS) if (typeof props[a] === 'string') { const t = translate(props[a]); if (t !== props[a]) { next = next || { ...props }; next[a] = t; } }
  return next || props;
}

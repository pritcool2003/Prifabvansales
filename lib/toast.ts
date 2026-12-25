/** sonner's toast with its texts in the chosen language. Import toast from here, not from 'sonner'. */
import { toast as base } from 'sonner';
import { translate } from './i18n/translate';

const text = (m: any) => (typeof m === 'string' ? translate(m) : m);
const opts = (o: any) => (o && typeof o === 'object' ? { ...o, ...(o.description ? { description: text(o.description) } : {}) } : o);
const wrap = (fn: any) => (m: any, o?: any) => fn(text(m), opts(o));
export const toast: typeof base = Object.assign(wrap(base), base, {
  success: wrap(base.success), error: wrap(base.error), info: wrap(base.info), warning: wrap(base.warning), message: wrap(base.message), loading: wrap(base.loading),
}) as any;

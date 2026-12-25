import * as React from 'react/jsx-runtime';
import { localize } from './shared';

export const Fragment = React.Fragment;
export const jsx = (type: any, props: any, key?: any) => (React as any).jsx(type, localize(type, props), key);
export const jsxs = (type: any, props: any, key?: any) => (React as any).jsxs(type, localize(type, props), key);
export type { JSX } from 'react/jsx-runtime';

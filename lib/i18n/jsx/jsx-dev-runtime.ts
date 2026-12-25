import * as React from 'react/jsx-dev-runtime';
import { localize } from './shared';

export const Fragment = React.Fragment;
export const jsxDEV = (type: any, props: any, ...rest: any[]) => (React as any).jsxDEV(type, localize(type, props), ...rest);
export type { JSX } from 'react/jsx-dev-runtime';

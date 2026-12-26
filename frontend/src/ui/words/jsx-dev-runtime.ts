// As jsx-runtime.ts, for `next dev`.
import type { ElementType } from 'react';

import * as runtime from 'react/jsx-dev-runtime';

import { spoken } from './say';

export type { JSX } from 'react/jsx-runtime';
type Make = (type: ElementType, props: unknown, ...rest: unknown[]) => unknown;
const make = (runtime as unknown as { jsxDEV: Make }).jsxDEV;
export const { Fragment } = runtime as unknown as { Fragment: symbol };
export const jsxDEV: Make = (type, props, ...rest) => make(type, spoken(type, props), ...rest);

// Every element of the page is made here, which is where its texts get their language. See
// `jsxImportSource` in tsconfig.json.
import type { Key, ElementType } from 'react';

import * as runtime from 'react/jsx-runtime';

import { spoken } from './say';

export type { JSX } from 'react/jsx-runtime';
export const { Fragment } = runtime;
export const jsx = (type: ElementType, props: unknown, key?: Key) =>
  runtime.jsx(type, spoken(type, props), key);
export const jsxs = (type: ElementType, props: unknown, key?: Key) =>
  runtime.jsxs(type, spoken(type, props), key);

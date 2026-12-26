// The app's bundler adds file extensions. Do the same for tests that load several modules.
import { register } from 'node:module';
register(
  'data:text/javascript,' +
    encodeURIComponent(
      "export const resolve=(s,c,n)=>n(s.startsWith('.')&&!/[.](ts|mjs|js|json)$/.test(s)?s+'.ts':s,c)"
    )
);
